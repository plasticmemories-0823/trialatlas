// The public experiment pack and its recorded queries are the only inputs
// available to the host. Never pass a proposed number or user text to Knolo.
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual as equal, promisify } from 'node:util'
import { normalizeCard } from './image.mjs'
import { ID, mounted } from './mount.mjs'
import { check, cleanEnv, hash, isolated, readJSON } from './platform.mjs'
import { checkBundle } from './receipts.mjs'
import { protectLiterals, sameReplay } from './reader-bridge.mjs'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const pack = path.join(root, 'pack')
const proof = path.join(root, 'proof')
const invalid = Symbol('invalid input')

// The pin binds the file names to their source digests. The manifest also
// binds each public query ID to a particular ordered result and receipt.
const frozen = {
  pin: 'bf83a7051956e161e59e458a245aa113033b5460d3ba8b4bbea97271ad43649a',
  policy: '5193117425ca38a311831e83f98671c260bea6b1746d52b5fc6aa2d8b658ffd9',
  manifest: 'f13ceea7003c7c42a899908387e7cbd3f1b588258a4b5da92074bf8963a12b4d'
}

async function fixed(file, sha256) {
  const raw = await readFile(file)
  check(hash(raw) === sha256, 'Different public release')
  return JSON.parse(raw)
}

async function index() {
  const pin = await fixed(path.join(pack, 'pin.json'), frozen.pin)
  await fixed(path.join(pack, 'policy.json'), frozen.policy)
  const manifest = await fixed(path.join(proof, 'manifest.json'), frozen.manifest)
  check(pin.sha256 === manifest.sha256 && pin.stateRoot === manifest.stateRoot &&
    pin.files.length === 24 && manifest.queries.length === 56 &&
    hash(await readFile(path.join(pack, 'files.v5'))) === pin.sha256, 'Wrong public pack')
  return { pin, manifest }
}

async function guarded(fn) {
  try {
    return await fn()
  } catch (cause) {
    const input = cause === invalid
    const failure = new Error(input ? 'Use a public query, experiment field, integer and scope.'
      : 'Could not verify the published evidence.')
    failure.code = input ? 'invalid_input' : 'verification_failed'
    // Neither the cause nor machine-specific stack frames are host output.
    delete failure.stack
    throw failure
  }
}

async function python() {
  if (process.env.PYTHON) {
    check(path.isAbsolute(process.env.PYTHON), 'Use an absolute Python executable')
    return process.env.PYTHON
  }
  const name = process.platform === 'win32' ? 'python.exe' : 'python3'
  for (const entry of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(entry)) continue
    const file = path.join(entry, name)
    try {
      await access(file, constants.X_OK)
      if ((await stat(file)).isFile()) return file
    } catch { /* No interpreter in this directory. */ }
  }
  throw new Error('Python unavailable')
}

export async function measurements(home, pin, selected) {
  const script = path.join(root, 'tools', 'public_measurements.py')
  const args = ['-I', '-B', '-S', script]
  if (selected) args.push(selected)
  const { stdout } = await run(await python(), args, {
    cwd: home, env: cleanEnv(home), windowsHide: true, timeout: 15000, maxBuffer: 128 * 1024
  })
  const cases = JSON.parse(stdout)
  check(cases.length === (selected ? 1 : pin.files.length) &&
    new Set(cases.map(c => c.id)).size === cases.length, 'Incomplete experiment replay')
  for (const c of cases) {
    const source = pin.files.find(item => item.file === 'content/' + c.id + '.md')
    check(source && (!selected || selected === c.id), 'Unknown experiment')
    const body = normalizeCard(await readFile(path.join(root, source.file)))
    const parts = body.trimEnd().split('\n\n')
    check(hash(body) === source.sha256 && body === c.markdown && parts.length === 4 &&
      parts[0] === '# ' + c.title && parts[2] === c.quote && parts[3] === c.boundary &&
      Object.keys(c.numbers).length && Object.values(c.numbers).every(Number.isSafeInteger),
    'Experiment, source and pin differ')
  }
  return cases
}

export async function catalog() {
  return guarded(async () => {
    const { pin, manifest } = await index()
    const cases = await isolated(home => measurements(home, pin))
    const experiments = cases.map(({ id, title, numbers, markdown }) => {
      const found = manifest.queries.find(row => row.hits[0]?.file === 'content/' + id + '.md')
      check(found && found.hits[0].rank === 1 && found.hits[0].snippet === markdown.trimEnd(),
        'No primary result for this experiment')
      return { id, title, fields: Object.keys(numbers).sort().map(name => id + '.' + name), query_id: found.id }
    })
    return { experiments, queries: manifest.queries.map(({ id, query }) => ({ id, query })) }
  })
}

function parse(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Reflect.ownKeys(input).length !== 4 ||
    !['query_id', 'field', 'equals', 'scope'].every(key => Object.hasOwn(input, key))) throw invalid
  const { query_id, field, equals, scope } = input
  if (typeof query_id !== 'string' || !/^[a-z0-9-]{1,96}$/u.test(query_id) ||
    typeof field !== 'string' || field.length > 128 || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z][a-z0-9_]*$/u.test(field) ||
    !Number.isSafeInteger(equals) || !['simulation', 'production'].includes(scope)) throw invalid
  return { query_id, field, proposed: equals, scope }
}

async function verifyExport(session, folder, files) {
  const bundle = await checkBundle(session, path.join(folder, files.bundle))
  check(equal(bundle.verification, await readJSON(path.join(folder, files.verification))) &&
    equal(bundle.citation, await readJSON(path.join(folder, files.citation))), 'Different verifier or citation record')
  return bundle
}

async function replayQuery(session, row, restate) {
  const { call, pin, audit } = session
  const original = await verifyExport(session, proof, row)
  const { receipt } = original
  check(receipt.receiptId === row.receiptId && receipt.query === row.query &&
    receipt.queryResult.plan.limit === row.limit && receipt.match === row.match &&
    receipt.hitCount === row.hits.length && receipt.imageId === ID &&
    receipt.byteSha256 === pin.sha256 && receipt.stateRoot === pin.stateRoot &&
    equal(receipt.returned, row.hits.map(({ objectId, start, end }) => ({ objectId, start, end }))),
  'Unexpected receipt for this query')

  let evidence = original
  const query = restate ? protectLiterals(row.query, receipt.queryResult.plan.textQuery) : row.query
  if (query !== row.query) {
    const name = 'proof-' + row.id
    evidence = await verifyExport(session, path.join(root, 'migration', 'receipts'), {
      bundle: name + '.receipt.json', verification: name + '.verify.json', citation: name + '.cite.json'
    })
    const next = evidence.receipt
    check(next.receiptId !== receipt.receiptId && next.imageId === ID && next.stateRoot === pin.stateRoot &&
      next.byteSha256 === pin.sha256 && next.query === query && next.queryResult.plan.limit === row.limit &&
      equal(next.returned, receipt.returned) && next.hitCount === row.hits.length &&
      equal(next.queryResult.plan.textQuery.terms.map(x => x.text), receipt.queryResult.plan.textQuery.terms.map(x => x.text)),
    'Different search terms, image or passage sequence')
  }
  const { receipts, hits } = await call('knolo_search', { imageIds: [ID], query, limit: row.limit })
  check(receipts.length === 1 && /^qr_[a-f0-9]{24}$/u.test(receipts[0].receiptId) &&
    hits.length === row.hits.length, 'Missing live search')
  const live = await readJSON(path.join(audit, receipts[0].receiptId + '.json'))
  check(live.query === query && live.receiptId === receipts[0].receiptId &&
    sameReplay(live, evidence.receipt), 'Search changed')
  for (const [i, hit] of hits.entries()) {
    const expected = row.hits[i]
    check(hit.imageId === ID && hit.stateRoot === pin.stateRoot && hit.receiptId === live.receiptId &&
      hit.objectId === expected.objectId && hit.start === expected.start && hit.end === expected.end &&
      expected.rank === i + 1 && hit.excerpt === excerpt(expected), 'Unexpected passage or rank')
  }
  return {
    verified: true, scope: 'public-query-only', receiptId: evidence.receipt.receiptId,
    bundleSha256: evidence.citation.bundleSha256, imageSha256: pin.sha256, stateRoot: pin.stateRoot,
    ...(restate ? { originalReceiptId: row.receiptId, originalQuery: row.query,
      replayedQuery: query, restated: query !== row.query } : {})
  }
}

function excerpt(hit) {
  return 'source: ' + hit.file + '\nlocator: ' + hit.locator + '\n\n' + hit.snippet
}

export async function verifyClaim(input) {
  return inspectClaim(input, false)
}

// A separate method keeps strict archived replay as the default. A new
// question always needs its own receipt, citation and matching live search.
export async function restateClaim(input) {
  return inspectClaim(input, true)
}

async function inspectClaim(input, restate) {
  return guarded(async () => {
    const claim = parse(input)
    const { pin, manifest } = await index()
    const [slug, metric] = claim.field.split('.')
    const card = 'content/' + slug + '.md'
    const row = manifest.queries.find(q => q.id === claim.query_id)
    if (!row || !pin.files.some(c => c.file === card)) throw invalid
    return mounted(pack, async session => {
      check(equal(session.pin, pin) && equal(session.server, manifest.mcp), 'Wrong mount')
      const reference = await replayQuery(session, row, restate)
      const result = { ...claim, verdict: 'abstain', reference }
      const hit = row.hits.find(h => h.file === card)
      if (!hit) return { ...result, reason: 'no_hit_for_card' }
      const { objectId, start, end, rank, locator } = hit
      const fetched = await session.call('knolo_get', { objectId, start, end, imageId: ID, stateRoot: pin.stateRoot })
      check(fetched.objectId === objectId && fetched.start === start && fetched.end === end &&
        fetched.imageId === ID && fetched.stateRoot === pin.stateRoot && fetched.content === excerpt(hit),
      'Retrieved passage changed')

      const [actual] = await measurements(session.home, pin, slug)
      check(hit.snippet === actual.markdown.trimEnd() &&
        locator === 'lines 1-' + actual.markdown.split('\n').length, 'Different passage or location')
      Object.assign(reference, { card, objectId, rank, locator })
      if (!Object.hasOwn(actual.numbers, metric)) return { ...result, reason: 'unmeasured_field' }
      const measured = actual.numbers[metric]
      const evidence = { ...result, measured, measured_scope: 'simulation', quote: actual.quote, boundary: actual.boundary }
      if (claim.scope === 'production') return { ...evidence, reason: 'outside_simulation' }
      return measured === claim.proposed
        ? { ...evidence, verdict: 'supported', reason: 'matches_simulation' }
        : { ...evidence, verdict: 'contradicted', reason: 'differs_from_simulation' }
    })
  })
}
