import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { loadRouter, plan } from '../tools/route.mjs'

test('labels do not enter retrieval or the suggested probe', async () => {
  const router = await loadRouter()
  const input = { id: 'one', query: 'Can a retry double a ticket reservation?' }
  const left = plan({ ...input, expected: 'unrelated' }, router)
  const right = plan({ ...input, expected: 'booking-retry' }, router)
  assert.deepEqual(left, right)
  assert.equal(left.primary.query, input.query)
  assert.equal(left.extra.id, 'probe-one')
  assert.equal(left.route.candidate, 'booking-retry')
  const doc = await readFile(path.join('content', left.route.candidate + '.md'), 'utf8')
  for (const s of left.extra.query.split(' ')) assert.ok(doc.toLowerCase().includes(s))
})

test('no query substitution when there is no lexical evidence', async () => {
  const router = await loadRouter()
  const result = plan({ id: 'two', query: 'quasar nebula exoplanet' }, router)
  assert.equal(result.extra, null)
  assert.equal(result.primary.query, 'quasar nebula exoplanet')
})

test('routing refuses inconsistent source pins', async () => {
  const pack = await mkdtemp(path.join(tmpdir(), 'trial-router-'))
  try {
    const pin = JSON.parse(await readFile('pack/pin.json', 'utf8'))
    pin.files[0].sha256 = '0'.repeat(64)
    await writeFile(path.join(pack,'pin.json'), JSON.stringify(pin))
    await assert.rejects(loadRouter({ pack }), /Card changed/)
  } finally {
    await rm(pack, { recursive: true, force: true })
  }
})

test('primary limits and identities stay distinct from probes', () => {
  const router = () => ({ probe: 'calendar seats' })
  const row = { id: 'a1', query: '  when   can I book? ', limit: 3 }
  const result = plan(row, router)
  assert.equal(result.primary.query, 'when can I book?')
  assert.equal(result.extra.limit, 3)
  assert.notEqual(result.extra.id, result.primary.id)
  assert.throws(() => plan({ ...row, id: '../outside' }, router))
  assert.throws(() => plan({ ...row, limit: 99 }, router))
})
