import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { body, runHost } from '../tools/host-client.mjs'
import { auditReaders } from '../tools/reader-audit.mjs'
import { protectLiterals, differences, confirmHit, sameReplay, summarize, judgment } from '../tools/reader-bridge.mjs'

const path = fileURLToPath(new URL('../migration/report.json', import.meta.url))
const plan = (...words) => ({ terms: words.map(text => ({ text, phrase: false })) })
const a = { objectId: 'a', start: 0, end: 4 }
const b = { objectId: 'b', start: 0, end: 3 }
const c = { objectId: 'a', start: 0, end: 3 }

test('protect only retained words, preserving case, OR, and internal punctuation', () => {
  assert.equal(protectLiterals('Seat, hold. OR re-try?', plan('seat,', 'hold.', 're-try?')),
    '"Seat," "hold." OR "re-try?"')
  assert.equal(protectLiterals('Does Node.js use C++?', plan('does', 'node.js', 'use', 'c++?')),
    'Does Node.js use "C++?"')
  assert.equal(protectLiterals('a? wait', plan('wait')), 'a? wait')
  assert.equal(protectLiterals('No question', plan('question')), 'No question')
  assert.throws(() => protectLiterals('send "some text"', plan('send')))
  assert.throws(() => protectLiterals('Hold?', plan('injected')))
  assert.throws(() => protectLiterals('Hold?', { terms: [{ text: 'hold?', phrase: true }] }))
  assert.throws(() => protectLiterals('é'.repeat(2047) + '?', plan('é'.repeat(2047) + '?')))
  for (const source of ['', 'two  words', 'x\\z', 'x\nz', '\n', ' x', 'x ']) {
    assert.throws(() => protectLiterals(source, plan()))
  }
})

test('separate a missing tail, identical range in a different position and a truncated object', () => {
  assert.deepEqual(differences([a, b], [a]), { ordered: false, first: true, lost: 1, gained: 0, gap: true })
  assert.deepEqual(differences([a, b], [b, a]), { ordered: false, first: false, lost: 0, gained: 0, gap: true })
  assert.deepEqual(differences([b, a], [b, c]), { ordered: false, first: true, lost: 1, gained: 1, gap: true })
  assert.deepEqual(differences([], []), { ordered: true, first: true, lost: 0, gained: 0, gap: false })
  assert.equal(differences([], [a]).ordered, false)
  assert.throws(() => differences([a, a], [a]))
})

test('same ordered bytes alone cannot satisfy the replay check', () => {
  const x = { query: 'abc?', imageId: 'x', byteSha256: 'abc', stateRoot: 'root', match: 'partial',
    queryResult: { plan: { kept: ['abc?'] } }, authorization: { decision: 'allow' }, returned: [a, b], hitCount: 2 }
  assert.ok(sameReplay(x, { ...x, receiptId: 'fresh', durationMs: 8 }))
  for (const name of Object.keys(x)) {
    const changed = { ...x }
    delete changed[name]
    assert.ok(!sameReplay(changed, x))
    assert.ok(!sameReplay(x, { ...x, [name]: null }))
  }
  assert.equal(sameReplay(x, { ...x, authorization: { decision: 'deny' } }), false)
  assert.equal(sameReplay(x, { ...x, queryResult: { plan: { kept: ['abc'] } } }), false)
})

test('bind the card, image, UTF-8 byte interval and readback before counting a hit', () => {
  const data = { ...a, imageId: 'trialatlas', stateRoot: 'r', excerpt: 'café', end: 5 }
  const live = { ...data, content: data.excerpt }
  assert.doesNotThrow(() => confirmHit(data, live, data, data))
  for (const attr of ['stateRoot', 'objectId', 'imageId', 'start', 'end', 'content']) {
    assert.throws(() => confirmHit(data, { ...live, [attr]: 'other' }, data, data))
  }
  const shorter = { ...live, end: 4 }
  assert.throws(() => confirmHit(shorter, shorter, shorter, shorter))
  assert.throws(() => confirmHit(data, live, { ...data, excerpt: 'cafe' }, data))
})

test('a metric missing after migration is unavailable even if its proposed value is zero', () => {
  const cases = new Map([['desk', { numbers: { count: 4 }, quote: 'Q', markdown: 'Q' }]])
  assert.equal(judgment(cases, [], 'desk.count', 0), 'abstain')
  assert.equal(judgment(cases, ['desk'], 'desk.production', 0), 'abstain')
  assert.equal(judgment(cases, ['desk'], 'desk.count', 4), 'supported')
  assert.equal(judgment(cases, ['desk'], 'desk.count', 1), 'contradicted')
})

test('every exported result has named evidence, with repeated texts counted separately', async () => {
  const report = JSON.parse(await readFile(path))
  assert.equal(report.rows.length, 152)
  const seen = new Set()
  for (const r of report.rows) {
    const keys = entries => entries.map(id => report.cards[id])
    assert.deepEqual(differences(keys(r.archived), keys(r.after)), r.diff)
    assert.deepEqual(r.archived, r.portable)
    assert.equal(r.changed, r.literal !== r.original)
    assert.equal(r.changed, Boolean(r.newReceipt && r.compatBundle))
    assert.ok(!seen.has(r.oldReceipt))
    seen.add(r.oldReceipt)
    if (r.changed) {
      assert.ok(!seen.has(r.newReceipt))
      seen.add(r.newReceipt)
      const raw = JSON.parse(await readFile(new URL('../' + r.compatBundle, import.meta.url)))
      assert.equal(raw.redacted.caller, true)
      assert.equal('caller' in raw.receipt, false)
      assert.equal('recordDigest' in raw.receipt, false)
      assert.equal(raw.receipt.receiptId, r.newReceipt)
      assert.equal(raw.receipt.query, r.literal)
      assert.deepEqual(raw.receipt.returned, keys(r.archived).map(({ objectId, start, end }) => ({ objectId, start, end })))
    }
  }
  const summaries = summarize(report.rows)
  for (const key of Object.keys(summaries)) assert.deepEqual(summaries[key], report.summary[key])
  const { all, unique } = summaries
  assert.deepEqual([all.records, all.nonempty, all.passages, all.missing, all.affected, all.reissued, all.portableOrder],
    [152, 143, 496, 40, 46, 98, 152])
  assert.deepEqual([unique.records, unique.nonempty, unique.missing, unique.affected], [106, 100, 29, 33])
  assert.equal(report.summary.verdicts.portable, 59)
  const first = report.rows[0]
  assert.throws(() => summarize([first, { ...first, after: [] }]))
})

test('the real two-reader check reproduces a fresh, independently verified retry receipt', { timeout: 150000 }, async () => {
  const r = await auditReaders({ key: 'proof:retry' })
  assert.equal(r.replay, false)
  assert.equal(r.diff.first, true)
  assert.equal(r.diff.lost, 1)
  assert.equal(r.oldTerms.at(-1), 'effects?')
  assert.equal(r.newTerms.at(-1), 'effects')
  assert.equal(r.newReceipt === r.oldReceipt, false)
  for (const key of ['../content', '', null, ['proof:retry']]) {
    await assert.rejects(auditReaders({ key }), /Expected a public panel and ID/)
  }
})

test('explicit MCP restatement preserves scope, names the second query and refuses caller paths', { timeout: 220000 }, async () => {
  await runHost(['--restatements'], async ({ tools, call }) => {
    assert.deepEqual(tools.map(t => t.name).sort(), ['trialatlas_catalog', 'trialatlas_check_claim', 'trialatlas_restate_claim'])
    const req = { query_id: 'retry', field: 'booking-retry.separate_duplicates', equals: 6, scope: 'simulation' }
    const r = body(await call('trialatlas_restate_claim', req))
    assert.equal(r.verdict, 'contradicted')
    assert.equal(r.reference.restated, true)
    assert.notEqual(r.reference.receiptId, r.reference.originalReceiptId)
    assert.equal(r.reference.replayedQuery, 'Does retrying a timed-out booking cause duplicate "effects?"')
    assert.equal(r.measured, 4)
    const prod = body(await call('trialatlas_restate_claim', { ...req, equals: 4, scope: 'production' }))
    assert.equal(prod.verdict, 'abstain')
    assert.equal(prod.reference.receiptId, r.reference.receiptId)
    const miss = body(await call('trialatlas_restate_claim', { ...req, query_id: 'astronomy' }))
    assert.equal(miss.verdict, 'abstain')
    assert.equal(miss.reference.restated, false)
    assert.equal(miss.reference.receiptId, miss.reference.originalReceiptId)
    const other = await call('trialatlas_restate_claim', { ...req, path: 'data' })
    assert.ok(other.error || other.result.isError)
    const invalid = await call('trialatlas_restate_claim', { ...req, query_id: 'unknown' })
    assert.equal(invalid.result.isError, true)
  })
})
