#!/usr/bin/env node
import { lstat, open, readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import './retry-ledger.js'

const { analyze, limits, reference } = globalThis.TrialAtlasLedger
const exits = { clear: 0, duplicate: 1, unknown: 3, conflict: 4 }
const usage = 'node tools/check-retries.mjs [--verify-receipt] <local-file.jsonl|->'
const failure = (code, message) => ({ ok: false, version: 1, error: { code, line: 0, message } })
const tooLarge = () => failure('size', 'Keep the input within 1 MiB of UTF-8 text.')

async function readLedger(stream) {
  const parts = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > limits.maxBytes) return tooLarge()
    parts.push(chunk)
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts))
  } catch {
    return failure('encoding', 'Use valid UTF-8 text.')
  }
  return analyze(text)
}

export async function readInput(name) {
  if (name === '-') return readLedger(process.stdin)
  const unsupported = failure('file', 'Choose a local regular file or use - to read stdin.')
  if (/^[\\/]{2}|^[a-z][\w+.-]*:\/\//iu.test(name)) return unsupported
  const info = await lstat(name)
  if (!info.isFile()) return unsupported
  if (info.size > limits.maxBytes) return tooLarge()
  const handle = await open(name, 'r')
  try {
    const current = await handle.stat()
    if (!current.isFile() || current.ino !== info.ino || current.dev !== info.dev) return unsupported
    return await readLedger(handle.createReadStream({ autoClose: false }))
  } finally {
    await handle.close()
  }
}

// The verifier can see the public experiment, never the user's events. It uses
// the same isolated mount and the published Knolo CLI as the existing pack.
async function verifyReference() {
  const { normalizeCard } = await import('./image.mjs')
  const { ID, mounted } = await import('./mount.mjs')
  const { checkBundle } = await import('./receipts.mjs')
  const { hash, check } = await import('./platform.mjs')
  const fromRoot = path => fileURLToPath(new URL('../' + path, import.meta.url))
  const card = normalizeCard(await readFile(fromRoot(reference.card)))
  return mounted(fromRoot('pack'), async session => {
    const { pin, call } = session
    check(pin.files.find(item => item.file === reference.card)?.sha256 === hash(card),
      'The source must match the pinned card')
    const { receipt, citation, verification } = await checkBundle(session, fromRoot(reference.bundle))
    check(receipt.imageId === ID && receipt.query === 'Does retrying a timed-out booking cause duplicate effects?',
      'Unexpected receipt for the retry experiment')
    const { objectId, start, end } = receipt.returned[0]
    const hit = await call('knolo_get', { objectId, start, end, imageId: ID, stateRoot: pin.stateRoot })
    const locator = 'lines 1-' + card.split('\n').length
    const expected = 'source: ' + reference.card + '\nlocator: ' + locator + '\n\n' + card.trimEnd()
    check(hit.imageId === ID && hit.stateRoot === pin.stateRoot && hit.objectId === objectId &&
      hit.start === start && hit.end === end && hit.content === expected,
      'The first returned passage must match the experiment')
    check(/^qr_[a-f0-9]{24}$/u.test(verification.receiptId), 'Unexpected receipt identifier')
    return {
      ...reference, scope: 'public-card-only', verified: true, locator,
      receiptId: verification.receiptId, bundleSha256: citation.bundleSha256,
      imageSha256: pin.sha256, stateRoot: pin.stateRoot
    }
  })
}

async function run(args) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.log([usage, 'Provide redacted JSON Lines. The default check needs only Node.',
      'Exit 0 clear, 1 duplicate, 2 invalid input, 3 unknown, 4 conflict, 5 receipt error.',
      'A receipt covers the public experiment only. See docs/RETRIES.md.'].join('\n'))
    return
  }
  const verify = args[0] === '--verify-receipt'
  if (verify) args.shift()
  if (args.length !== 1 || !args[0] || (args[0] !== '-' && args[0].startsWith('-'))) {
    return emit(failure('usage', usage), 2)
  }
  let result
  try { result = await readInput(args[0]) } catch {
    return emit(failure('read', 'Cannot read this input. Check the file or stream.'), 2)
  }
  if (!result.ok) return emit(result, 2)
  result.reference = { ...reference, scope: 'public-card-only', verified: false }
  if (verify) {
    try { result.reference = await verifyReference() } catch {
      return emit(failure('receipt', 'Cannot verify the public card. Check the pack and installed Knolo tools.'), 5)
    }
  }
  emit(result, exits[result.verdict])
}

function emit(value, code) {
  process.exitCode = code
  process.stdout.write(JSON.stringify(value) + '\n')
}

// Older supported Node releases lack import.meta.main. The command line may
// point through a symlink even when the module URL names the resolved file.
export function isMain(meta, entry = process.argv[1]) {
  if (typeof meta.main === 'boolean') return meta.main
  if (!entry) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(meta.url))
  } catch {
    return false
  }
}

if (isMain(import.meta)) {
  await run(process.argv.slice(2))
}
