#!/usr/bin/env node
// Suggest a second query. The manifest keeps the original query and the probe
// separate so that a receipt never silently attests to a different request.
import { lstat, readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { CARD, normalizeCard } from './image.mjs'
import { hash, check } from './platform.mjs'
import { parseQuery } from './receipts.mjs'

const stop = new Set(('the then that who why what when how does did this very both much which there they them '
  + 'could should would could between after before one all are can for from than was were are only more '
  + 'did not but using with into same too any have has show our been someone would where two many and every '
  + 'use being here agent agents may will get each still any another use work make without might request').split(/\s+/u))

function surface(text) {
  return (text.normalize('NFKC').toLowerCase().match(/[a-z][a-z0-9]+/g) ?? [])
    .filter(s => s.length >= 3 && !stop.has(s))
}

function stem(s) {
  if (s.length < 5) return s
  const t = s.replace(/ies$/, 'y').replace(/(?:ing|ed|ly|s)$/, '')
  return t.length >= 4 ? t.replace(/([b-df-hj-np-tv-z])\1$/, '$1').replace(/e$/, '') : s
}

function tokens(s) {
  return [...new Set(surface(s).map(stem))]
}

function countOnce(terms, map) {
  for (const term of new Set(terms)) map.set(term, 1 + (map.get(term) ?? 0))
}

export async function loadRouter({ root = path.resolve('content'), pack = path.resolve('pack'),
  guide = path.resolve('evaluation/concepts.json') } = {}) {
  const pin = JSON.parse(await readFile(path.join(pack, 'pin.json'), 'utf8'))
  const keywords = JSON.parse(await readFile(guide, 'utf8'))
  const cards = [], docs = new Map(), surfaceDocs = new Map()
  check(pin.files.length === Object.keys(keywords).length, 'Expected one entry for each card')
  for (const item of pin.files) {
    const name = path.basename(item.file)
    check(item.file === 'content/' + name && CARD.test(name), 'Unexpected card path')
    const slug = name.slice(0, -3)
    check(Object.hasOwn(keywords, slug) && typeof keywords[slug] === 'string', 'Unknown card')
    const file = path.join(root, name)
    const info = await lstat(file)
    check(info.isFile() && !info.isSymbolicLink() && info.size <= 262144, 'Expected a small regular file')
    const text = normalizeCard(await readFile(file))
    check(hash(text) === item.sha256, 'Card changed after the pack was built')
    const lex = new Map()
    for (const [source, weight] of [[text, .55], [text.split('\n')[0], 1.05], [keywords[slug], 1.7], [slug, 2.2]]) {
      for (const t of tokens(source)) lex.set(t, Math.max(lex.get(t) ?? 0, weight))
    }
    const words = surface(text)
    countOnce(lex.keys(), docs)
    countOnce(words, surfaceDocs)
    cards.push({ slug, lex, words })
  }
  const idf = term => Math.log(1 + cards.length / docs.get(term))
  for (const card of cards) {
    // Only words actually present in the pinned source can enter the probe.
    const count = new Map()
    for (const s of card.words) count.set(s, (count.get(s) ?? 0) + 1)
    const quality = s => (1 + Math.log(count.get(s))) * (1 + card.lex.get(stem(s))) / surfaceDocs.get(s)
    card.anchors = [...count.keys()].filter(s => s.length > 3)
      .sort((a,b) => quality(b) - quality(a) || (a < b ? -1 : a > b ? 1 : 0)).slice(0,2)
  }
  return query => {
    const keys = tokens(query)
    const scored = cards.map(({ slug, lex, anchors }) => {
      const evidence = keys.filter(t => lex.has(t))
      const total = evidence.reduce((v,t) => v + idf(t) * lex.get(t), 0)
      return { slug, evidence, total, anchors }
    }).sort((a,b) => b.total - a.total || (a.slug < b.slug ? -1 : 1))
    const a = scored[0], margin = a.total - scored[1].total
    // Do not turn a weak word overlap into a seemingly authoritative citation.
    if (a.total < 3.0 || margin < .65 || a.anchors.length !== 2) return null
    return { candidate: a.slug, probe: a.anchors.join(' '), matchingStems: a.evidence }
  }
}

export function plan(row, router) {
  const primary = parseQuery(row)
  const route = router(primary.query)
  if (!route || route.probe === primary.query) return { primary, extra: null, route: null }
  const extra = parseQuery({ id: 'probe-' + primary.id, query: route.probe, limit: primary.limit })
  return { primary, extra, route }
}

async function main() {
  const router = await loadRouter()
  const mode = process.argv[2] ?? 'plan'
  check(['plan','batch'].includes(mode), 'Expected plan or batch')
  const seen = new Set()
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue
    const entry = plan(JSON.parse(line), router)
    const requests = [entry.primary, entry.extra].filter(Boolean)
    for (const request of requests) {
      check(!seen.has(request.id), 'Repeated or reserved query ID')
      seen.add(request.id)
    }
    for (const value of mode === 'plan' ? [entry] : requests) console.log(JSON.stringify(value))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
