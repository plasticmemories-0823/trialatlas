import { mkdir, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import { CARD } from './image.mjs'
import { ID, mounted } from './mount.mjs'
import { check, commandJSON, fresh, hash, readJSON, writeJSON } from './platform.mjs'

const evidenceFormat = 'trialatlas-evidence-v1'
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/

export function parseQuery(row) {
  check(row && typeof row === 'object' && !Array.isArray(row), 'Expected one JSON object per query')
  const { id, query, limit = 5 } = row
  check(typeof id === 'string' && idPattern.test(id), 'Expected a short, unique query ID')
  check(typeof query === 'string', 'Expected a query string')
  const normalized = query.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  check(normalized.length && Buffer.byteLength(normalized) <= 4096, 'Expected 1 to 4096 UTF-8 bytes per normalized query')
  check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 8, 'Expected an integer limit from 1 to 8')
  return { id, query: normalized, limit }
}

function paths(seq) {
  const name = 'proofs/q' + String(seq).padStart(4, '0')
  return { bundle: name + '.receipt.json', verification: name + '.verify.json', citation: name + '.cite.json' }
}

function sameSearch(actual, expected) {
  check(actual.receiptId === expected.receiptId && actual.imageId === ID &&
    expected.imageId === ID && actual.stateRoot === expected.stateRoot &&
    actual.planRoot === expected.queryResult.planRoot &&
    actual.resultRoot === expected.queryResult.resultRoot && actual.match === expected.match,
  'Search result and receipt differ')
}

function note(content) {
  const match = /^source: content\/([^\n]+)\nlocator: (lines \d+-\d+)\n\n([\s\S]*)$/u.exec(content)
  check(match && CARD.test(match[1]), 'Expected a public card with a source and locator')
  return { file: 'content/' + match[1], locator: match[2], snippet: match[3] }
}

async function lookup({ call, audit, pin }, input) {
  const { hits, receipts } = await call('knolo_search', { imageIds: [ID], query: input.query, limit: input.limit })
  check(receipts.length === 1 && /^qr_[a-f0-9]{24}$/u.test(receipts[0].receiptId),
    'Expected one local query receipt')
  const { receiptId } = receipts[0]
  const receipt = await readJSON(path.join(audit, receiptId + '.json'))
  sameSearch(receipts[0], receipt)
  check(receipt.version === 'openclaw-knolo-query-v1' && receipt.query === input.query &&
    receipt.queryResult.plan.limit === input.limit && receipt.byteSha256 === pin.sha256 &&
    receipt.stateRoot === pin.stateRoot && receipt.authorization.decision === 'allow' &&
    receipt.authorization.principal === 'box:reader' && receipt.authorization.action === 'query' &&
    receipt.hitCount === hits.length && receipt.returned.length === hits.length &&
    hits.length <= input.limit && ((hits.length === 0) === (receipt.match === 'none')),
  'Unexpected query authorization, scope or result count')

  const ranked = []
  for (const [index, hit] of hits.entries()) {
    sameSearch(hit, receipt)
    const { objectId, imageId, stateRoot, start, end, excerpt } = hit
    check(equal(receipt.returned[index], { objectId, start, end }), 'Recorded result position differs')
    const live = await call('knolo_get', { objectId, imageId, stateRoot, start, end })
    check(live.objectId === objectId && live.imageId === imageId && live.stateRoot === stateRoot &&
      live.content === excerpt && live.start === start && live.end === end, 'Retrieved excerpt differs')
    const parts = note(excerpt)
    check(pin.files.some(card => card.file === parts.file), 'The pin does not list the retrieved source')
    ranked.push({ rank: index + 1, ...parts, objectId, start, end })
  }
  return { receipt, hits: ranked, match: receipt.match, receiptId }
}

export async function checkBundle({ home, image, pin }, file) {
  const bundle = await readJSON(file)
  check(bundle.type === 'openclaw-knolo-query-v1' && bundle.redacted?.caller === true &&
    !Object.hasOwn(bundle.receipt, 'caller') && !Object.hasOwn(bundle.receipt, 'recordDigest'),
  'Expected a caller-redacted public query bundle')
  const run = action => commandJSON(home, 'cli', ['receipt', action, file, '--pack', image])
  const verification = await run('verify')
  check(verification.ok && verification.decision === 'allow' &&
    verification.principal === 'box:reader' && verification.redactedCaller &&
    verification.receiptId === bundle.receipt.receiptId && verification.stateRoot === pin.stateRoot &&
    verification.byteSha256 === pin.sha256 && verification.integrity === 'record-and-replay',
  'Expected an authorized Knolo replay')
  const citation = await run('cite')
  check(citation.version === 'knolo-verified-answer-v1' &&
    citation.bundleSha256 === 'sha256-' + hash(await readFile(file)) &&
    citation.pack.byteSha256 === pin.sha256 && citation.pack.stateRoot === pin.stateRoot,
  'Citation does not identify this export')
  return { verification, citation, receipt: bundle.receipt }
}

export async function exportOne(session, folder, key, record) {
  const destination = path.join(folder, key.bundle)
  const result = await commandJSON(session.home, 'cli', [
    'receipt', 'export', record.receiptId, '--config', session.config, '--out', destination, '--redact'
  ])
  check(result.ok && result.redactedCaller, 'Knolo did not export a caller-redacted bundle')
  const { verification, citation, receipt } = await checkBundle(session, destination)
  const publicFields = { ...record }
  delete publicFields.caller
  delete publicFields.recordDigest
  check(equal(receipt, publicFields), 'The exported query record differs')
  await writeJSON(path.join(folder, key.verification), verification)
  await writeJSON(path.join(folder, key.citation), citation)
}

export async function batch(pack, folder, queries, onResult = () => {}) {
  return mounted(pack, async session => {
    await fresh(folder)
    await mkdir(path.join(folder, 'proofs'))
    const seen = new Set()
    const rows = []
    for await (const row of queries) {
      const input = parseQuery(row)
      check(!seen.has(input.id), 'Duplicate query ID')
      seen.add(input.id)
      const { receipt, ...answer } = await lookup(session, input)
      const names = paths(seen.size)
      await exportOne(session, folder, names, receipt)
      const evidence = { ...input, ...answer, ...names }
      rows.push(evidence)
      // Raw records leave this process only through the caller's output stream.
      // Keep the public proof directory free of session identifiers.
      await onResult({ ...evidence, receipt })
    }
    check(rows.length > 0, 'At least one query is required')
    const manifest = { format: evidenceFormat, sha256: session.pin.sha256,
      stateRoot: session.pin.stateRoot, mcp: session.server, queries: rows }
    await writeJSON(path.join(folder, 'manifest.json'), manifest)
    return manifest
  })
}

export async function verifyEvidence(session, folder) {
  const manifest = await readJSON(path.join(folder, 'manifest.json'))
  check(manifest.format === evidenceFormat && manifest.sha256 === session.pin.sha256 &&
    manifest.stateRoot === session.pin.stateRoot && equal(manifest.mcp, session.server) &&
    Array.isArray(manifest.queries) && manifest.queries.length > 0, 'Evidence manifest does not identify this runtime and image')
  const seen = new Set()
  const expected = []
  for (const row of manifest.queries) {
    const input = parseQuery(row)
    check(!seen.has(input.id), 'Duplicate query ID in the manifest')
    seen.add(input.id)
    const keys = paths(seen.size)
    expected.push(...Object.values(keys).map(name => path.basename(name)))
    const result = await checkBundle(session, path.join(folder, keys.bundle))
    const { receipt, verification, citation } = result
    check(equal(verification, await readJSON(path.join(folder, keys.verification))) &&
      equal(citation, await readJSON(path.join(folder, keys.citation))), 'Saved verify or cite output differs')

    // Independently rerun the read-only search to check display fields and
    // rank against the mounted object. Timestamps and runtime IDs can differ.
    const current = await lookup(session, input)
    const rebuilt = { ...input, hits: current.hits, match: current.match, receiptId: receipt.receiptId, ...keys }
    check(equal(rebuilt, row) && receipt.query === input.query &&
      equal(current.receipt.queryResult, receipt.queryResult) &&
      equal(current.receipt.authorization, receipt.authorization) &&
      equal(current.receipt.returned, receipt.returned), 'Display rows or search replay differ from the exported evidence')
  }
  check(equal(expected.sort(), (await readdir(path.join(folder, 'proofs'))).sort()), 'Incomplete or unexpected proof files')
  return { verified: seen.size, replayed: seen.size }
}
