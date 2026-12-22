import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { check, commandJSON, fresh, hash, isolated, readJSON, writeJSON } from './platform.mjs'
import { verifyPack } from './mount.mjs'

export const CARD = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const MAX_BYTES = 256 * 1024
const LICENSE = 'Apache-2.0'

export function normalizeCard(bytes) {
  check(bytes.length <= MAX_BYTES, 'A card exceeds the 256 KiB Knolo Box limit')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n')
  check(/^# [^\n]*\S[^\n]*\n/.test(text) && text.slice(text.indexOf('\n')).trim().length > 0,
    'Every card needs a title and a body')
  check(!text.includes('\0'), 'A card contains a NUL character')
  return text.trimEnd() + '\n'
}

// Stage only named regular files under a stable directory, never a whole checkout.
async function prepare(source, stage) {
  const root = await lstat(source)
  check(!root.isSymbolicLink() && root.isDirectory(), 'Use a real card directory')
  const names = (await readdir(source)).sort()
  check(names.length > 0, 'No source cards')
  await mkdir(stage)
  const files = []
  for (const name of names) {
    check(CARD.test(name) && name !== 'memory.md', 'Expected a flat directory of public kebab-case .md cards')
    const original = path.join(source, name)
    const stat = await lstat(original)
    check(stat.isFile() && !stat.isSymbolicLink() && stat.size <= MAX_BYTES, 'Expected a regular card within the Box size limit')
    const text = normalizeCard(await readFile(original))
    check(Buffer.byteLength(text) <= MAX_BYTES, 'Normalized card exceeds the Knolo Box limit')
    await writeFile(path.join(stage, name), text, { flag: 'wx' })
    files.push({ file: 'content/' + name, sha256: hash(text) })
  }
  return files
}

async function produce(home, source) {
  const stage = path.join(home, 'content')
  const files = await prepare(source, stage)
  const config = path.join(home, 'box.json')
  const output = path.join(home, 'built')
  const copy = path.join(home, 'exported')
  await writeJSON(config, {
    output, grokHome: path.join(home, 'empty'),
    agentId: 'trialatlas', agents: ['trialatlas'], autoRebuild: false,
    scopes: {
      files: { roots: [stage] }, skills: { roots: [] },
      memory: { roots: [] }, transcripts: { roots: [] }
    }
  })
  const status = await commandJSON(home, 'box', ['build', '--config', config])
  check(status.length === 1 && status[0].id === 'files' && status[0].pinMatches === true &&
    status[0].stale === false, 'The build must produce exactly one fresh files image')
  const details = await readJSON(path.join(output, 'pins.json'))
  check(details.skipped.length === 0, 'Knolo Box skipped source material')
  const report = await commandJSON(home, 'box', [
    'export', '--config', config, '--scope', 'files', '--out', copy, '--license', LICENSE
  ])
  check(report.ok === true && report.overrides.length === 0 && report.findings.length === 0 &&
    report.images.length === 1, 'The public export did not pass Knolo preflight')
  const [{ scope, bytes, chunks, sha256, stateRoot }] = report.images
  const image = await readFile(path.join(copy, 'files.v5'))
  const policy = await readFile(path.join(output, 'policy.json'))
  check(scope === 'files' && bytes === image.length && sha256 === hash(image) &&
    stateRoot === status[0].stateRoot && chunks >= files.length, 'Export and build disagree')
  const pin = {
    format: 'trialatlas-image-v1', license: LICENSE,
    scope, sha256, stateRoot, bytes, chunks, files
  }
  return { pin, image, policy }
}

export async function build(source, out) {
  return isolated(async home => {
    const { pin, image, policy } = await produce(home, source)
    await fresh(out)
    await writeFile(path.join(out, 'files.v5'), image, { flag: 'wx' })
    await writeFile(path.join(out, 'policy.json'), policy, { flag: 'wx' })
    await writeJSON(path.join(out, 'pin.json'), pin)
    await verifyPack(home, out)
    return pin
  })
}

export async function compareSource(source, pack) {
  return isolated(async home => {
    const expected = await produce(home, source)
    const actual = await verifyPack(home, pack)
    check(isDeepStrictEqual(expected.pin, actual.pin) &&
      expected.policy.equals(await readFile(actual.policy)) &&
      expected.image.equals(await readFile(actual.image)), 'Rebuild and pack differ')
    return { byteIdentical: true, cards: expected.pin.files.length }
  })
}
