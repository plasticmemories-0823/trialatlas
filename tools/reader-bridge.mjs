import { isDeepStrictEqual as equal } from 'node:util'
import { check } from './platform.mjs'

// The archive contains ordinary English questions, with no existing quoted
// expressions. Reissue only literals retained by the old verified plan.
// This function receives no hits, expected answers, ranks or query IDs.
export function protectLiterals(query, plan) {
  check(typeof query === 'string' && query.length && query === query.normalize('NFKC').trim().replace(/\s+/gu, ' ') &&
    !/["\\\u0000-\u001f\u007f]/u.test(query) && Buffer.byteLength(query) <= 4096, 'Unsupported source question')
  const words = query.split(' ')
  const original = new Set(words.map(t => t.toLowerCase()))
  check(Array.isArray(plan?.terms) && plan.terms.every(t => t?.phrase === false &&
    typeof t.text === 'string' && original.has(t.text)), 'Expected unquoted terms from this question')
  const keep = new Set(plan.terms.map(t => t.text))
  const result = words.map(word => keep.has(word.toLowerCase()) && /[.,?]$/u.test(word) ? '"' + word + '"' : word).join(' ')
  check(Buffer.byteLength(result) <= 4096, 'Restatement exceeds the query budget')
  return result
}

export function sameReplay(a, b) {
  return ['query', 'imageId', 'byteSha256', 'stateRoot', 'authorization', 'queryResult', 'returned', 'match', 'hitCount']
    .every(name => Object.hasOwn(a, name) && Object.hasOwn(b, name) && equal(a[name], b[name]))
}

export function confirmHit(hit, get, card, pin) {
  for (const field of ['objectId', 'imageId', 'stateRoot', 'start', 'end']) {
    check(get[field] === hit[field], 'Different object or byte interval')
  }
  check(hit.imageId === 'trialatlas' && hit.stateRoot === pin.stateRoot &&
    hit.objectId === card.objectId && hit.start === card.start && hit.end === card.end &&
    hit.excerpt === get.content && hit.excerpt === card.excerpt &&
    Buffer.byteLength(hit.excerpt, 'utf8') === hit.end - hit.start, 'Passage did not match the pinned card')
}

export function differences(archived, current) {
  const key = item => JSON.stringify([item.objectId, item.start, item.end])
  const a = archived.map(key)
  const b = current.map(key)
  check(new Set(a).size === a.length && new Set(b).size === b.length, 'Duplicate intervals')
  const lost = a.filter(x => !b.includes(x)).length
  const gained = b.filter(x => !a.includes(x)).length
  const first = a[0] === b[0]
  return { ordered: equal(a, b), first, lost, gained, gap: !first || lost > 0 }
}

export function describe(rows) {
  const n = predicate => rows.filter(predicate).length
  const sum = key => rows.reduce((a, row) => a + row.diff[key], 0)
  return {
    records: rows.length,
    nonempty: n(r => r.archived.length),
    empty: n(r => !r.archived.length),
    passages: rows.reduce((a, r) => a + r.archived.length, 0),
    sameReplay: n(r => r.replay),
    ordered: n(r => r.diff.ordered),
    missing: n(r => r.diff.lost > 0),
    sameFirstButMissing: n(r => r.diff.lost > 0 && r.diff.first),
    changedFirst: n(r => !r.diff.first),
    changedFirstWithAllOld: n(r => !r.diff.first && r.diff.lost === 0),
    affected: n(r => r.diff.gap),
    lost: sum('lost'),
    gained: sum('gained'),
    reissued: n(r => r.changed),
    portableOrder: n(r => equal(r.archived, r.portable))
  }
}

export function summarize(rows) {
  const seen = new Map()
  for (const r of rows) {
    const key = JSON.stringify([r.original, r.limit])
    if (seen.has(key)) {
      const prev = seen.get(key)
      for (const name of ['archived', 'after', 'portable', 'oldTerms', 'newTerms', 'diff', 'literal', 'replay']) {
        check(equal(prev[name], r[name]), 'Conflicting observations for one question')
      }
    } else seen.set(key, r)
  }
  return { all: describe(rows), unique: describe([...seen.values()]),
    proof: describe(rows.filter(r => r.panel === 'proof')), evaluation: describe(rows.filter(r => r.panel === 'evaluation')) }
}

// The benchmark fixes both the field and the proposed integer. Search controls
// whether a measurement is available, never which integer the simulation produces.
export function judgment(cards, ids, field, proposed) {
  const [name, metric] = field.split('.')
  if (!ids.includes(name)) return 'abstain'
  const row = cards.get(name)
  check(row && row.markdown.includes(row.quote), 'Missing measurement text')
  if (!Object.hasOwn(row.numbers, metric)) return 'abstain'
  return row.numbers[metric] === proposed ? 'supported' : 'contradicted'
}
