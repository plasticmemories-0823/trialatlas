// Compare a real dependency upgrade on the fixed public TrialAtlas archive.
// The standard claim host keeps its original, strict replay contract.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual as equal } from 'node:util'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { KnoloOpenClawService as Prior } from '@knolo/tools'
import { KnoloOpenClawService as Current } from 'knolo-tools-025'
import { ID, mounted } from './mount.mjs'
import { check, hash, readJSON, writeJSON, fresh } from './platform.mjs'
import { checkBundle, exportOne } from './receipts.mjs'
import { measurements } from './public-evidence.mjs'
import { confirmHit, differences, judgment, protectLiterals, sameReplay, summarize } from './reader-bridge.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const pack = path.join(root, 'pack')
const output = path.join(root, 'migration')
const caller = { agentId: 'reviewer' }
const folders = { proof: 'proof', evaluation: 'evaluation/evidence' }
const fixed = {
  'pack/pin.json': 'bf83a7051956e161e59e458a245aa113033b5460d3ba8b4bbea97271ad43649a',
  'pack/policy.json': '5193117425ca38a311831e83f98671c260bea6b1746d52b5fc6aa2d8b658ffd9',
  'proof/manifest.json': 'f13ceea7003c7c42a899908387e7cbd3f1b588258a4b5da92074bf8963a12b4d',
  'evaluation/evidence/manifest.json': '0b915fdfa7459c0e72af913bd3d49d45ea16cc7c013507ef969dd6ee18874afd',
  'experiments/expectations.json': '0f00b398e5714f68de9a54b4402bdcb8525720403f4a20074481627f0046c629'
}
async function locked(relative) {
  const input = await readFile(path.join(root, relative))
  check(hash(input) === fixed[relative], 'Expected the original public archive')
  return JSON.parse(input)
}
async function runtime() {
  const expected = { '@knolo/tools': '0.2.2', 'knolo-tools-025': '0.2.5', '@knolo/core': '6.2.4' }
  for (const [key, version] of Object.entries(expected)) {
    const file = path.join(root, 'node_modules', key, 'package.json')
    const info = await readJSON(file)
    check(info.name === (key === 'knolo-tools-025' ? '@knolo/tools' : key) && info.version === version,
      'Use the complete pinned development install')
  }
  return { before: expected['@knolo/tools'], after: expected['knolo-tools-025'], core: expected['@knolo/core'] }
}
function artifact(panel, id) {
  check(Object.hasOwn(folders, panel) && /^[a-z0-9-]{1,64}$/u.test(id), 'Unknown archive key')
  const key = 'receipts/' + panel + '-' + id
  return { bundle: key + '.receipt.json', verification: key + '.verify.json', citation: key + '.cite.json' }
}
async function verifiedBundle(session, dir, item) {
  const checked = await checkBundle(session, path.join(dir, item.bundle))
  check(equal(checked.verification, await readJSON(path.join(dir, item.verification))) &&
    equal(checked.citation, await readJSON(path.join(dir, item.citation))), 'Saved verifier output differs')
  return checked.receipt
}
async function library(session, api, dir) {
  const { image, pin } = session
  const reader = await api.create({
    mounts: [{ id: ID, sha256: pin.sha256, stateRoot: pin.stateRoot, path: image,
      agents: [caller.agentId], principal: 'box:reader', policyPath: path.join(pack, 'policy.json') }],
    auditDir: dir, maxHits: 5, maxExcerptBytes: 1600
  })
  const verified = await reader.verify(ID, caller)
  check(verified.length === 1 && verified[0].valid && verified[0].stateRoot === pin.stateRoot,
    'Unverified reader image')
  return { reader, dir, pin }
}

async function query({ reader, dir, pin }, question, limit, cards) {
  const { receipts, hits } = await reader.search({ query: question, imageIds: [ID], limit }, caller)
  check(receipts.length === 1 && /^qr_[a-f0-9]{24}$/u.test(receipts[0].receiptId), 'Missing reader receipt')
  const head = receipts[0]
  await reader.verifyReceipt(head.receiptId)
  const record = await readJSON(path.join(dir, head.receiptId + '.json'))
  const auth = record.authorization
  check(record.version === 'openclaw-knolo-query-v1' && record.receiptId === head.receiptId &&
    record.query === question && record.queryResult.plan.limit === limit && record.hitCount === hits.length &&
    record.returned.length === hits.length && hits.length <= limit && record.imageId === ID &&
    record.byteSha256 === pin.sha256 && record.stateRoot === pin.stateRoot &&
    record.queryResult.planRoot === head.planRoot && record.queryResult.resultRoot === head.resultRoot &&
    record.match === head.match && auth.decision === 'allow' && auth.principal === 'box:reader' &&
    auth.action === 'query' && auth.stateRoot === pin.stateRoot && head.imageId === ID &&
    head.stateRoot === pin.stateRoot, 'Reader scope or plan changed unexpectedly')
  const ids = []
  for (const [i, hit] of hits.entries()) {
    const { objectId, start, end, imageId, stateRoot } = hit
    const card = cards.get(objectId)
    check(card && hit.receiptId === head.receiptId && hit.planRoot === head.planRoot &&
      hit.resultRoot === head.resultRoot && equal(record.returned[i], { objectId, start, end }),
    'Unexpected object or returned position')
    const live = await reader.get({ imageId, stateRoot, objectId, start, end }, caller)
    confirmHit(hit, live, card, pin)
    ids.push(card.slug)
  }
  return { ids, record }
}

function summarizeCases(cards, expected, rows) {
  const counts = { claims: 0, before: 0, upgraded: 0, portable: 0 }
  for (const item of rows) {
    const tasks = item.panel === 'proof' && expected[item.id]
    if (!tasks) continue
    item.checks = tasks.checks.map(([field, value, wanted]) => {
      const verdict = { field, value, wanted }
      counts.claims++
      for (const [key, source] of [['before', 'archived'], ['upgraded', 'after'], ['portable', 'portable']]) {
        verdict[key] = judgment(cards, item[source], field, value)
        counts[key] += Number(verdict[key] === wanted)
      }
      return verdict
    })
  }
  check(counts.before === counts.claims && counts.portable === counts.claims, 'Changed measurement decisions')
  return counts
}

async function run(session, options) {
  const versions = await runtime()
  const { pin, home, audit } = session
  const database = await measurements(home, pin)
  const experiments = new Map(database.map(x => [x.id, x]))
  const cards = new Map()
  const catalog = []
  const uniqueReceipts = new Set()
  for (const [panel, relative] of Object.entries(folders)) {
    const list = await locked(relative + '/manifest.json')
    check(list.sha256 === pin.sha256 && list.stateRoot === pin.stateRoot, 'Archive image mismatch')
    for (const entry of list.queries) {
      check(entry.limit === 5 && !uniqueReceipts.has(entry.receiptId), 'Unexpected archived query')
      uniqueReceipts.add(entry.receiptId)
      catalog.push({ panel, relative, entry })
      for (const hit of entry.hits) {
        const id = hit.file.slice('content/'.length, -3)
        const source = experiments.get(id)
        check(source && hit.file === 'content/' + id + '.md' && source.markdown.trimEnd() === hit.snippet &&
          hit.locator === 'lines 1-' + source.markdown.split('\n').length, 'Experiment and excerpt differ')
        const card = { slug: id, title: source.title, file: hit.file, objectId: hit.objectId, start: hit.start,
          end: hit.end, excerpt: 'source: ' + hit.file + '\nlocator: ' + hit.locator + '\n\n' + hit.snippet }
        check(!cards.has(hit.objectId) || equal(card, cards.get(hit.objectId)), 'Inconsistent archived locator')
        cards.set(hit.objectId, card)
      }
    }
  }
  check(cards.size === 24 && new Set([...cards.values()].map(x => x.slug)).size === 24, 'Wrong card count')
  const chosen = catalog.filter(({ panel, entry }) => !options.key || panel + ':' + entry.id === options.key)
  check(chosen.length === (options.key ? 1 : 152), 'No matching archive question')
  const legacyDir = path.join(home, 'baseline')
  await mkdir(legacyDir)
  const before = await library(session, Prior, legacyDir)
  const after = await library(session, Current, audit)
  const location = options.exportDir ?? output
  if (options.exportDir) {
    await fresh(location)
    await mkdir(path.join(location, 'receipts'))
  }
  const rows = []
  const proofs = []
  const receipts = new Set(uniqueReceipts)
  for (const { panel, relative, entry } of chosen) {
    const old = await verifiedBundle(session, path.join(root, relative), entry)
    const { id, query: original, limit } = entry
    const initial = await query(before, original, limit, cards)
    check(old.receiptId === entry.receiptId && old.query === original && sameReplay(old, initial.record) &&
      equal(old.returned, entry.hits.map(({ objectId, start, end }) => ({ objectId, start, end }))) &&
      entry.hits.every((t, i) => t.rank === i + 1), 'The pinned reader failed to recover the archive')
    const literal = protectLiterals(original, old.queryResult.plan.textQuery)
    const changed = literal !== original
    const current = await query(after, original, limit, cards)
    const left = changed ? await query(before, literal, limit, cards) : initial
    const right = changed ? await query(after, literal, limit, cards) : current
    const terms = record => record.queryResult.plan.textQuery.terms.map(t => t.text)
    check(sameReplay(left.record, right.record) && equal(terms(old), terms(right.record)) &&
      equal(old.returned, right.record.returned) && equal(initial.ids, right.ids),
    'New query failed to restore the ordered byte ranges on both readers')
    let newReceipt = null
    let compatBundle = null
    if (changed) {
      const files = artifact(panel, id)
      proofs.push(...Object.values(files).map(x => path.basename(x)))
      if (options.exportDir) await exportOne(session, location, files, right.record)
      const replay = options.exportDir ? right.record : await verifiedBundle(session, location, files)
      check(replay.query === literal && sameReplay(replay, right.record) && !receipts.has(replay.receiptId),
        'Restated receipt is invalid or duplicated')
      receipts.add(replay.receiptId)
      newReceipt = replay.receiptId
      compatBundle = 'migration/' + files.bundle
    }
    rows.push({ panel, id, original, literal, limit, archived: initial.ids, after: current.ids,
      portable: right.ids, oldTerms: terms(old), newTerms: terms(current.record),
      changed, replay: sameReplay(old, current.record), diff: differences(old.returned, current.record.returned),
      oldReceipt: old.receiptId, newReceipt, bundle: relative + '/' + entry.bundle, compatBundle })
    if (rows.length % 10 === 0) console.error('Replayed ' + rows.length + ' of ' + chosen.length)
  }
  const verdicts = summarizeCases(experiments, await locked('experiments/expectations.json'), rows)
  const report = { schema: 'trialatlas-reader-audit-v1',
    image: { sha256: pin.sha256, stateRoot: pin.stateRoot }, versions,
    cards: Object.fromEntries([...cards.values()].map(({ slug, ...card }) => [slug, card])),
    rows, summary: { ...summarize(rows), verdicts } }
  if (!options.key) {
    check(equal((await readdir(path.join(location, 'receipts'))).sort(), proofs.sort()), 'Unexpected exports')
    check(verdicts.claims === 59, 'Wrong number of judgments')
  }
  if (options.exportDir) await writeJSON(path.join(location, 'report.json'), report)
  else {
    const expected = await readJSON(path.join(location, 'report.json'))
    if (options.key) {
      const saved = expected.rows.filter(x => x.panel + ':' + x.id === options.key)
      check(equal(saved, rows) && equal(expected.cards, report.cards) && equal(expected.versions, versions) &&
        equal(expected.image, report.image), 'This result differs from the published audit')
    } else check(equal(expected, report), 'The audit differs from the published report')
  }
  return options.key ? rows[0] : report.summary
}

export async function auditReaders({ key, exportDir } = {}) {
  check(key === undefined || (typeof key === 'string' && /^(proof|evaluation):[a-z0-9-]{1,64}$/u.test(key)),
    'Expected a public panel and ID')
  await locked('pack/policy.json')
  await locked('pack/pin.json')
  return mounted(pack, session => run(session, { key, exportDir }))
}

async function main(args) {
  const options = {}
  if (args.length === 2 && args[0] === '--query') options.key = args[1]
  else if (args.length === 2 && args[0] === '--export' && args[1]) options.exportDir = path.resolve(args[1])
  else check(args.length === 0, 'Use --query proof:retry or --export FRESH_FOLDER, or no arguments for the complete replay')
  console.log(JSON.stringify(await auditReaders(options), null, 2))
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch(err => {
    console.error(err.message)
    process.exitCode = 1
  })
}
