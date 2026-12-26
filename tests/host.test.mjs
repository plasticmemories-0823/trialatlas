import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, rmdir, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { body, runHost } from '../tools/host-client.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapshot } from '../tools/host.mjs'
import { isMain } from '../tools/check-retries.mjs'

const entry = fileURLToPath(new URL('../tools/host.mjs', import.meta.url))
const root = fileURLToPath(new URL('../', import.meta.url))
const sample = name => join(root, 'samples', 'retries', name + '.jsonl')
const receipt = JSON.parse(await readFile(join(root, 'proof/proofs/q0001.verify.json'), 'utf8'))

test('fallback for older Node resolves the entry through a linked directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'trialatlas-link-'))
  const folder = join(dir, 'original')
  const alias = join(dir, 'alias')
  const original = join(folder, 'entry.mjs')
  const meta = { url: pathToFileURL(original).href }
  await mkdir(folder)
  await writeFile(original, '', { flag: 'wx' })
  try {
    await symlink(folder, alias, process.platform === 'win32' ? 'junction' : 'dir')
    try {
      assert.equal(isMain(meta, join(alias, 'entry.mjs')), true)
      assert.equal(isMain({ ...meta, main: false }, original), false)
      assert.equal(isMain(meta, entry), false)
      assert.equal(isMain(meta, ''), false)
      assert.equal(isMain(meta, join(alias, 'missing.mjs')), false)
    } finally { await unlink(alias) }
  } finally {
    await unlink(original)
    await rmdir(folder)
    await rmdir(dir)
  }
})

const claim = { field: 'booking-retry.separate_duplicates', query_id: 'retry', equals: 4, scope: 'simulation' }
test('an MCP client can reproduce an integer, reject a wrong one, and decline a real-world claim', { timeout: 280000 }, async () => {
  await runHost([], async ({ tools, call }) => {
    assert.deepEqual(tools.map(t => t.name).sort(), ['trialatlas_catalog', 'trialatlas_check_claim'])
    const index = body(await call('trialatlas_catalog'))
    assert.equal(index.experiments.length, 24)
    assert.equal(index.queries.length, 56)
    assert.ok(index.experiments.find(r => r.id === 'booking-retry').fields.includes(claim.field))
    const out = body(await call('trialatlas_check_claim', claim))
    assert.equal(out.verdict, 'supported')
    assert.equal(out.measured, 4)
    assert.equal(out.reference.verified, true)
    assert.equal(out.reference.receiptId, receipt.receiptId)
    assert.equal(out.reference.imageSha256, receipt.byteSha256)
    assert.equal(out.reference.stateRoot, receipt.stateRoot)
    assert.equal(out.reference.card, 'content/booking-retry.md')
    assert.ok(out.quote.includes('4 produced duplicate reservations'))
    const wrong = body(await call('trialatlas_check_claim', { ...claim, equals: 6 }))
    assert.equal(wrong.verdict, 'contradicted')
    assert.equal(wrong.reference.receiptId, out.reference.receiptId)
    const impossible = body(await call('trialatlas_check_claim', { ...claim, scope: 'production' }))
    assert.equal(impossible.verdict, 'abstain')
    assert.equal(impossible.reason, 'outside_simulation')
    const miss = body(await call('trialatlas_check_claim', { ...claim, query_id: 'astronomy' }))
    assert.equal(miss.verdict, 'abstain')
    assert.equal(miss.reason, 'no_hit_for_card')
    assert.equal(miss.reference.verified, true)
    assert.notEqual(miss.reference.receiptId, out.reference.receiptId)
    assert.ok(!JSON.stringify([index, out, miss, wrong, impossible]).includes(root))
  })
})

test('wrong arguments fail and leave the host usable', { timeout: 110000 }, async () => {
  await runHost([], async ({ call, request }) => {
    for (const spec of [{ ...claim, scope: undefined }, { ...claim, equals: '4' },
      { ...claim, equals: 4.5 }, { ...claim, field: '../data' },
      { ...claim, query_id: 'not-an-archived-id' }, { ...claim, path: 'events' }]) {
      const result = await call('trialatlas_check_claim', spec)
      assert.ok(result.error || result.result.isError)
    }
    const hidden = await call('trialatlas_retry_summary')
    assert.ok(hidden.error || hidden.result.isError)
    assert.ok((await request('ping', {})).result)
    assert.equal(body(await call('trialatlas_catalog')).experiments.length, 24)
  })
})

test('overlapping catalog requests do not start a second replay', { timeout: 110000 }, async () => {
  await runHost([], async ({ call }) => {
    const replies = await Promise.all([call('trialatlas_catalog'), call('trialatlas_catalog')])
    const busy = replies.filter(x => x.result?.isError)
    assert.equal(busy.length, 1)
    assert.equal(busy[0].result.structuredContent.code, 'busy')
    assert.equal(body(replies.find(x => !x.result?.isError)).experiments.length, 24)
    assert.equal(body(await call('trialatlas_catalog')).queries.length, 56)
  })
})

test('the operator-selected snapshot stays fixed, bounded and anonymized', { timeout: 100000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'trialatlas-host-'))
  const file = join(dir, 'ledger.jsonl')
  try {
    const rows = []
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 11; j++) {
        rows.push(JSON.stringify({
          intent: 'private-intent-' + i, attempt: 'private-attempt-' + j,
          state: 'committed', effect: 'private-effect-' + i + '-' + j
        }))
      }
    }
    await writeFile(file, rows.join('\n'), { flag: 'wx' })
    await runHost(['--ledger', file], async ({ tools, call }) => {
      assert.equal(tools.length, 3)
      assert.ok(tools.some(t => t.name === 'trialatlas_retry_summary'))
      await writeFile(file, 'invalid replacement')
      const report = body(await call('trialatlas_retry_summary'))
      assert.equal(report.verdict, 'duplicate')
      assert.equal(report.summary.duplicate, 8)
      assert.equal(report.summary.effects, 88)
      assert.equal(report.first.length, 6)
      assert.equal(report.omitted, 2)
      assert.deepEqual(report.first[0].firstLines, [1, 2, 3, 4, 5, 6, 7, 8])
      assert.equal(report.first[0].lineCount, 11)
      assert.equal(report.first[1].intent, 'I2')
      assert.ok(!JSON.stringify(report).includes('private-'))
      assert.ok(!JSON.stringify(report).includes('ledger.jsonl'))
      const again = body(await call('trialatlas_retry_summary'))
      assert.deepEqual(again, report)
      const injected = await call('trialatlas_retry_summary', { path: 'other-file' })
      assert.ok(injected.error || injected.result.isError)
    })
  } finally {
    await rm(file, { force: true })
    await rmdir(dir)
  }
})

test('only the bounded snapshot projection leaves the ledger checker', async () => {
  for (const [fixture, verdict] of [['unknown','unknown'],['conflict','conflict'],['duplicate','duplicate'],['replay','clear']]) {
    const report = await snapshot(sample(fixture))
    assert.equal(report.verdict, verdict)
    assert.equal(report.scope, 'local-snapshot')
    assert.ok(!JSON.stringify(report).includes('seat-'))
    assert.ok(!JSON.stringify(report).includes('order-'))
    assert.equal(report.first.length, verdict === 'clear' ? 0 : 1)
  }
})

test('bad startup selection cannot consume protocol input or expose a path', () => {
  for (const name of ['-', 'relative-ledger', join(tmpdir(), 'absent-sensitive-ledger-92.jsonl')]) {
    const run = spawnSync(process.execPath, [entry, '--ledger', name], {
      cwd: tmpdir(), input: 'secret-input', encoding: 'utf8', timeout: 15000, windowsHide: true
    })
    assert.equal(run.status, 2)
    assert.equal(run.stdout, '')
    assert.ok(!/relative-ledger|absent-sensitive|secret-input/u.test(run.stderr))
  }
})
