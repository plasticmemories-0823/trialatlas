import assert from 'node:assert/strict'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { catalog, verifyClaim } from '../tools/public-evidence.mjs'
import { isolated, readJSON } from '../tools/platform.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const proof = await readJSON(path.join(root, 'proof', 'manifest.json'))
const retry = { query_id: 'retry', field: 'booking-retry.separate_duplicates', equals: 4, scope: 'simulation' }

function sanitized(code) {
  return error => {
    assert.equal(error.code, code)
    assert.equal(error.cause, undefined)
    assert.equal(error.stack, undefined)
    assert.deepEqual(Object.keys(error), ['code'])
    assert.doesNotMatch(String(error), /canary|\.json|[\\/]|production_duplicates|booking-retry/)
    return true
  }
}

test('catalog recommends a first hit for every card and lists each public question once', async () => {
  const { experiments, queries } = await catalog()
  assert.deepEqual(queries, proof.queries.map(({ id, query }) => ({ id, query })))
  assert.equal(new Set(queries.map(q => q.id)).size, 56)
  assert.equal(new Set(experiments.map(item => item.id)).size, 24)
  assert.equal(new Set(experiments.flatMap(item => item.fields)).size, 146)
  for (const item of experiments) {
    const q = proof.queries.find(row => row.id === item.query_id)
    assert.equal(q.hits[0].file, 'content/' + item.id + '.md')
    assert.equal(q.hits[0].snippet.split('\n')[0], '# ' + item.title)
    assert.ok(item.fields.length)
    assert.ok(item.fields.every(f => f.startsWith(item.id + '.') && /^[a-z0-9-]+\.[a-z][a-z0-9_]*$/u.test(f)))
  }
  assert.ok(experiments.find(e => e.query_id === 'retry').fields.includes(retry.field))
})

test('invalid inputs fail without calling a host or echoing private values', async () => {
  for (const value of [
    null, [], {}, Object.create(retry), { ...retry, path: 'canary.env' },
    { ...retry, query_id: 'unknown-canary' }, { ...retry, query_id: '../../proof' },
    { ...retry, query_id: 5 }, { ...retry, field: 'canary.metric' },
    { ...retry, field: 'booking-retry.__proto__' }, { ...retry, field: 'booking-retry.foo\n' },
    { ...retry, field: 'booking-retry.' + 'a'.repeat(180) },
    { ...retry, equals: false }, { ...retry, equals: '4' }, { ...retry, equals: 1.1 },
    { ...retry, equals: Number.NaN }, { ...retry, equals: Number.MAX_SAFE_INTEGER + 1 },
    { ...retry, scope: 'canary' }, { ...retry, scope: undefined }
  ]) {
    await assert.rejects(verifyClaim(value), sanitized('invalid_input'))
  }
})

// Keep the pinned release immutable. Only the temporary copy is changed.
// The re-exported helpers locate the project's real, locked Knolo tools.
function withFixture(action) {
  return isolated(async dir => {
    const local = file => path.join(dir, file)
    for (const name of ['tools', 'experiments', 'content', 'pack', 'proof/proofs']) {
      await mkdir(local(name), { recursive: true })
    }
    for (const helper of ['platform', 'mount', 'image', 'receipts', 'reader-bridge']) {
      const module = new URL('../tools/' + helper + '.mjs', import.meta.url)
      await writeFile(local('tools/' + helper + '.mjs'), 'export * from ' + JSON.stringify(module.href))
    }
    const pin = await readJSON(path.join(root, 'pack/pin.json'))
    const first = proof.queries[0]
    const files = [
      'tools/public-evidence.mjs', 'tools/public_measurements.py',
      ...['__init__', 'deck', 'model', 'operations', 'comparisons', 'evidence', 'limits'].map(f => 'experiments/' + f + '.py'),
      ...pin.files.map(c => c.file),
      'pack/pin.json', 'pack/policy.json', 'pack/files.v5', 'proof/manifest.json',
      ...[first.bundle, first.citation, first.verification].map(f => 'proof/' + f)
    ]
    for (const file of files) await copyFile(path.join(root, file), local(file))
    const entry = await import(pathToFileURL(local('tools/public-evidence.mjs')).href)
    return action(local, entry)
  })
}

test('catalog fails closed on a changed card, manifest ranking or substituted policy', async () => {
  await withFixture(async (local, entry) => {
    assert.equal((await entry.catalog()).experiments.length, 24)
    const changed = structuredClone(proof)
    changed.queries[0].hits.reverse()
    for (const [name, content] of [
      ['content/booking-retry.md', '# canary\n\nThis card changed.\n'],
      ['proof/manifest.json', JSON.stringify(changed)],
      ['pack/policy.json', '{"default":"allow"}']
    ]) {
      await writeFile(local(name), content)
      await assert.rejects(entry.catalog(), sanitized('verification_failed'))
      await copyFile(path.join(root, name), local(name))
    }
  })
})

test('real Knolo replay binds a non-leading hit and rejects a different complete receipt set', async () => {
  await withFixture(async (local, entry) => {
    const found = await entry.verifyClaim({ ...retry, field: 'action-budget.greedy_verified', equals: 5 })
    const [first, second] = proof.queries
    const citation = await readJSON(local('proof/' + first.citation))
    assert.equal(found.verdict, 'supported')
    assert.equal(found.reason, 'matches_simulation')
    assert.equal(found.measured, 5)
    assert.equal(found.measured_scope, 'simulation')
    assert.ok(first.hits[1].snippet.includes(found.quote))
    assert.ok(first.hits[1].snippet.includes(found.boundary))
    assert.deepEqual(found.reference, {
      verified: true, scope: 'public-query-only', receiptId: first.receiptId,
      imageSha256: proof.sha256, stateRoot: proof.stateRoot, bundleSha256: citation.bundleSha256,
      card: 'content/action-budget.md', objectId: first.hits[1].objectId,
      locator: first.hits[1].locator, rank: 2
    })
    for (const key of ['bundle', 'citation', 'verification']) {
      await copyFile(path.join(root, 'proof', second[key]), local('proof/' + first[key]))
    }
    await assert.rejects(entry.verifyClaim(retry), sanitized('verification_failed'))
  })
})

test('a missing restatement or a swapped citation cannot borrow the original verification', async () => {
  await withFixture(async (local, entry) => {
    await assert.rejects(entry.restateClaim(retry), sanitized('verification_failed'))
    await mkdir(local('migration/receipts'), { recursive: true })
    const stem = 'migration/receipts/proof-retry.'
    for (const suffix of ['receipt.json', 'verify.json', 'cite.json']) {
      await copyFile(path.join(root, stem + suffix), local(stem + suffix))
    }
    const fresh = await entry.restateClaim(retry)
    assert.equal(fresh.verdict, 'supported')
    assert.equal(fresh.reference.originalReceiptId, proof.queries[0].receiptId)
    assert.notEqual(fresh.reference.receiptId, proof.queries[0].receiptId)
    await copyFile(local('proof/' + proof.queries[0].citation), local(stem + 'cite.json'))
    await assert.rejects(entry.restateClaim(retry), sanitized('verification_failed'))
    assert.equal((await entry.verifyClaim(retry)).verdict, 'supported')
  })
})

test('real Knolo evidence can contradict a proposed count and cannot establish production outcomes', async () => {
  const wrong = await verifyClaim({ ...retry, equals: 6 })
  assert.equal(wrong.verdict, 'contradicted')
  assert.equal(wrong.reason, 'differs_from_simulation')
  assert.equal(wrong.measured, 4)
  assert.equal(wrong.proposed, 6)
  const outside = await verifyClaim({ ...retry, scope: 'production' })
  assert.equal(outside.verdict, 'abstain')
  assert.equal(outside.scope, 'production')
  assert.equal(outside.reason, 'outside_simulation')
  assert.equal(outside.measured_scope, 'simulation')
  assert.equal(outside.measured, 4)
  assert.deepEqual(outside.reference, wrong.reference)
})

test('real Knolo empty and unmeasured hits both abstain even for a proposed zero', async () => {
  const none = await verifyClaim({ ...retry, query_id: 'astronomy', equals: 0 })
  assert.equal(none.reference.verified, true)
  assert.equal(none.reason, 'no_hit_for_card')
  assert.equal(none.verdict, 'abstain')
  assert.ok(!Object.hasOwn(none, 'measured') && !Object.hasOwn(none.reference, 'card'))
  const absent = await verifyClaim({ ...retry, field: 'booking-retry.production_duplicates', equals: 0 })
  assert.equal(absent.reference.verified, true)
  assert.equal(absent.reason, 'unmeasured_field')
  assert.equal(absent.verdict, 'abstain')
  assert.ok(!Object.hasOwn(absent, 'measured'))
  assert.equal(absent.reference.card, 'content/booking-retry.md')
})
