#!/usr/bin/env node
// Two explicit searches. A failed strict check never becomes an approval.
import { runHost, body } from '../tools/host-client.mjs'
import assert from 'node:assert/strict'

const query = { field: 'booking-retry.separate_duplicates', query_id: 'retry', equals: 4, scope: 'simulation' }
const result = await runHost(['--restatements'], async ({ call }) => {
  const first = await call('trialatlas_check_claim', query)
  const strict = first.result?.isError ? first.result.structuredContent : body(first)
  const fresh = body(await call('trialatlas_restate_claim', query))
  const r = fresh.reference
  assert.equal(fresh.verdict, 'supported')
  assert.equal(fresh.measured, 4)
  assert.equal(r.verified, true)
  assert.equal(r.restated, true)
  assert.notEqual(r.originalReceiptId, r.receiptId)
  if (strict.reference) {
    assert.equal(strict.reference.receiptId, r.originalReceiptId)
    assert.equal(strict.reference.bundleSha256 === r.bundleSha256, false)
    assert.equal(strict.reference.imageSha256, r.imageSha256)
    assert.equal(strict.reference.stateRoot, r.stateRoot)
    assert.equal(strict.quote, fresh.quote)
  } else assert.equal(strict.code, 'verification_failed')
  return {
    original: { query: r.originalQuery, receipt: r.originalReceiptId, status: strict.verdict ?? strict.code },
    separateSearch: { query: r.replayedQuery, receipt: r.receiptId, status: fresh.verdict, measured: fresh.measured },
    scope: fresh.measured_scope, imageSha256: r.imageSha256, boundary: fresh.boundary
  }
})
console.log(JSON.stringify(result, null, 2))
