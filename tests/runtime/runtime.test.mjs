import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { CARD, build, compareSource, normalizeCard } from '../../tools/image.mjs'
import { cleanEnv, isolated, readJSON } from '../../tools/platform.mjs'
import { parseQuery } from '../../tools/receipts.mjs'

const project = fileURLToPath(new URL('../../', import.meta.url))
const app = path.join(project, 'tools/atlas.mjs')
const source = path.join(project, 'samples/content')
const fixture = path.join(project, 'samples/questions.jsonl')

async function execute(home, args, stdin = '', ok = true) {
  const child = spawn(process.execPath, [app, ...args], {
    cwd: home, env: cleanEnv(home), stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true, timeout: 90000
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', data => { stdout += data })
  child.stderr.setEncoding('utf8').on('data', data => { stderr += data })
  const exit = once(child, 'close')
  child.stdin.end(stdin)
  const [code] = await exit
  assert.equal(code, ok ? 0 : 1, stderr)
  if (!ok) return stderr
  assert.equal(stderr, '')
  return stdout.trim().split('\n').map(line => JSON.parse(line))
}

test('canonical UTF-8 cards match across checkouts and line endings', () => {
  const expected = '# Header\n\nA first paragraph.\n'
  assert.equal(normalizeCard(Buffer.from('\uFEFF# Header\r\n\r\nA first paragraph.\r\n\r\n')), expected)
  assert.equal(normalizeCard(Buffer.from(expected.trim())), expected)
  for (const body of ['', '# Header', '# Header\n', '# Header\n\n', 'Text\n# Title\n', '# T\n\n\0']) {
    assert.throws(() => normalizeCard(Buffer.from(body)))
  }
  assert.throws(() => normalizeCard(Buffer.from([0xfe, 0xff])))
  assert.throws(() => normalizeCard(Buffer.alloc(256 * 1024 + 1)))
  assert(CARD.test('matching-pairs-4.md'))
  for (const name of ['bad.md.txt', 'extra.md/', '.md', '.env', 'two/paths.md']) {
    assert(!CARD.test(name))
  }
})

test('query contract uses the MCP normalization and its eight-hit bound', () => {
  assert.deepEqual(parseQuery({ id: 'p1', query: '  ａ \n\t b   ' }), { id: 'p1', query: 'a b', limit: 5 })
  for (const limit of [0, -1, 1.5, 9, null, '1']) {
    assert.throws(() => parseQuery({ id: 'bad', query: 'x', limit }))
  }
  for (const query of ['', 1, null, '   ', '字'.repeat(1366)]) {
    assert.throws(() => parseQuery({ id: 'bad', query }))
  }
  assert.throws(() => parseQuery({ id: '', query: 'x' }))
  assert.throws(() => parseQuery({ id: '../record', query: 'x' }))
})

test('a build consumes exactly the selected public card directory', async () => isolated(async home => {
  const cards = path.join(home, 'cards')
  const pack = path.join(home, 'invalid')
  await mkdir(cards)
  await assert.rejects(build(cards, pack), /No source cards/)
  await writeFile(path.join(cards, 'note.md'), '# First\n\nBody\n')
  await writeFile(path.join(cards, 'not-a-card.txt'), 'This is an excluded synthetic file.')
  await assert.rejects(build(cards, pack), /flat directory/)
  assert.deepEqual(await readdir(home), ['cards'])
}))

test('end-to-end published tools work across publisher and receiver directories', { timeout: 180000 }, async () =>
  isolated(async home => {
    const original = path.join(home, 'publisher')
    const pack = path.join(home, 'receiver 文件夹', 'pack')
    const evidence = path.join(home, 'proofs')
    const [pin] = await execute(home, ['build', '--source', source, '--out', original])
    assert.equal(pin.scope, 'files')
    assert.equal(pin.files.length, 3)
    assert.equal(pin.chunks, 3)
    assert.equal(pin.bytes, 4615)
    assert.equal(pin.sha256, '0d75a32a38db9d9efbb8f47f54817764ce5267c90b6381439f678ba58f4670c6')
    assert.equal(pin.stateRoot, 'sha256-1dd3813f898ec46be0589e421e4e45294e08df93af488e6ebd0e0609b4ec26dd')
    assert.deepEqual((await readdir(original)).sort(), ['files.v5','pin.json','policy.json'])
    await cp(original, pack, { recursive: true })
    const host = path.join(home, 'review host')
    const [ready] = await execute(home, ['mount', '--pack', pack, '--out', host])
    assert.equal(ready.ok, true)
    assert.deepEqual(ready.mcp.tools, ['knolo_get','knolo_search','knolo_status','knolo_verify'])
    const cfg = await readJSON(path.join(host, ready.config))
    assert.equal(cfg.mounts.length, 1)
    assert.equal(cfg.mounts[0].path, path.join(pack, 'files.v5'))
    assert.equal(cfg.mounts[0].policyPath, path.join(pack, 'policy.json'))
    assert.equal(cfg.mounts[0].stateRoot, pin.stateRoot)
    assert.equal(cfg.mounts[0].sha256, pin.sha256)
    assert.equal(cfg.mounts[0].principal, 'box:reader')
    assert.deepEqual(cfg.mounts[0].agents, ['reviewer'])
    assert.equal(cfg.auditDir, path.join(host, 'audit'))
    assert.equal(cfg.autoRebuild, undefined)

    const input = await readFile(fixture, 'utf8')
    const args = ['batch', '--pack', pack, '--out', evidence]
    const rows = await execute(home, args, input)
    assert.deepEqual(rows.map(x => x.match), ['all','any','partial','none'])
    assert.equal(rows[0].hits[0].file, 'content/paired-route.md')
    assert.match(rows[0].hits[0].snippet, /the same six requests/)
    assert.equal(rows[0].hits[0].rank, 1)
    assert.equal(rows[1].hits.length, 2)
    assert.equal(rows[3].hits.length, 0)
    assert.equal(rows[3].receipt.authorization.decision, 'allow')
    assert.equal(rows[3].receipt.hitCount, 0)
    assert.equal(new Set(rows.map(r => r.receiptId)).size, 4)
    for (const row of rows) {
      assert.equal(row.receipt.receiptId, row.receiptId)
      assert.equal(row.receipt.query, row.query)
      assert.equal(row.receipt.stateRoot, pin.stateRoot)
      assert.equal(row.receipt.hitCount, row.hits.length)
      assert.deepEqual(row.receipt.returned.map(h => h.objectId), row.hits.map(h => h.objectId))
      assert.deepEqual(row.receipt.caller, { agentId:'reviewer', sessionId:'trialatlas-reader' })
      const bundle = await readJSON(path.join(evidence, row.bundle))
      const verified = await readJSON(path.join(evidence, row.verification))
      const citation = await readJSON(path.join(evidence, row.citation))
      assert.equal(bundle.redacted.caller, true)
      assert(!('caller' in bundle.receipt) && !('recordDigest' in bundle.receipt))
      assert.equal(bundle.receipt.query, row.query)
      assert.equal(verified.integrity, 'record-and-replay')
      assert.equal(verified.receiptId, row.receiptId)
      assert.equal(citation.pack.stateRoot, pin.stateRoot)
      assert.equal(citation.pack.byteSha256, pin.sha256)
    }

    const [review] = await execute(home, ['verify','--pack',pack,'--source',source,
      '--evidence',evidence,'--bundle',path.join(evidence, rows[0].bundle)])
    assert.equal(review.source.byteIdentical, true)
    assert.deepEqual(review.evidence, {verified:4, replayed:4})
    assert.equal(review.bundle.verification.receiptId, rows[0].receiptId)
    const manifest = await readJSON(path.join(evidence, 'manifest.json'))
    assert.equal(manifest.queries.length, 4)
    assert(!JSON.stringify(manifest).includes('trialatlas-reader'))
    assert(!JSON.stringify(manifest).includes('receiver 文件夹'))
    for (const name of await readdir(path.join(evidence,'proofs'))) {
      const content = await readFile(path.join(evidence,'proofs',name), 'utf8')
      assert(!content.includes('trialatlas-reader'))
      assert(!content.includes('receiver 文件夹'))
    }
    assert.match(await execute(home, args, input, false), /EEXIST/)
    assert.deepEqual(manifest, await readJSON(path.join(evidence, 'manifest.json')))
  }))

test('a second source tree with the same text rebuilds the same image', async () => isolated(async home => {
  const pack = path.join(home, 'pack')
  const copy = path.join(home, 'text')
  await build(source, pack)
  await mkdir(copy)
  for (const name of (await readdir(source)).reverse()) {
    const body = await readFile(path.join(source,name), 'utf8')
    await writeFile(path.join(copy,name), body.replace(/\r?\n/g, '\r\n'))
  }
  assert.equal((await compareSource(copy, pack)).byteIdentical, true)
  await writeFile(path.join(copy,'new-card.md'), '# New\n\nA fourth example.\n')
  await assert.rejects(compareSource(copy, pack), /Rebuild and pack differ/)
}))

test('one query, multi-chunk source and a blank result', async () => isolated(async home => {
  const dir = path.join(home,'material')
  const out = path.join(home,'pack')
  await mkdir(dir)
  await writeFile(path.join(dir,'split-card.md'), '# Two rooms\n\nMagnolia. \n\n## West\n\nAlbatross.\n')
  const pin = await build(dir, out)
  assert.equal(pin.files.length, 1)
  assert.equal(pin.chunks, 2)
  const [line] = await execute(home, ['search','--pack',out,'--out',path.join(home,'answer'),
    '--query','albatross','--id','q-bird','--limit','1'])
  assert.equal(line.match, 'all')
  assert.equal(line.hits[0].file,'content/split-card.md')
  assert.equal(line.hits[0].rank,1)
  assert.match(line.hits[0].locator,/^lines 5-/)
  const [blank] = await execute(home, ['search','--pack',out,'--out',path.join(home,'empty'),
    '--query','the and is for'])
  assert.equal(blank.match,'none')
  assert.deepEqual(blank.hits,[])
  assert.equal(blank.receipt.authorization.decision,'allow')
}))

test('a failed batch never gets a completion manifest', async () => isolated(async home => {
  const pack = path.join(home,'image')
  await build(source,pack)
  const batch = async (folder,data) => {
    const result = await execute(home, ['batch','--pack',pack,'--out',path.join(home,folder)], data, false)
    assert(!(await readdir(path.join(home,folder))).includes('manifest.json'))
    return result
  }
  assert.match(await batch('empty',''),/At least one query/)
  assert.match(await batch('malformed','{'),/Invalid JSON on line 1/)
  const first = JSON.stringify({id:'once',query:'requests'})
  assert.match(await batch('repeated',first + '\n' + first),/Duplicate query ID/)
}))
