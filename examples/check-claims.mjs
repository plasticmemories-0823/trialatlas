#!/usr/bin/env node
// A model-free example. All results come from a real host on stdio.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { body, runHost } from '../tools/host-client.mjs'

async function run() {
  const ledger = fileURLToPath(new URL('../samples/retries/duplicate.jsonl', import.meta.url))
  return runHost(['--ledger', ledger], async ({ call }) => {
    const catalog = body(await call('trialatlas_catalog'))
    const card = catalog.experiments.find(item => item.id === 'booking-retry')
    const field = 'booking-retry.separate_duplicates'
    assert.ok(card.fields.includes(field))
    const checks = []
    // Keep retrieval fixed. First change the integer, then change only the scope.
    for (const [equals, scope, expected] of [
      [4, 'simulation', 'supported'],
      [6, 'simulation', 'contradicted'],
      [4, 'production', 'abstain']
    ]) {
      const claim = { query_id: card.query_id, field, equals, scope }
      const result = body(await call('trialatlas_check_claim', claim))
      assert.equal(result.verdict, expected)
      assert.ok(result.reference.verified)
      assert.equal(result.measured, 4)
      checks.push(result)
    }
    assert.equal(new Set(checks.map(item => item.reference.receiptId)).size, 1)
    const sample = body(await call('trialatlas_retry_summary'))
    assert.equal(sample.verdict, 'duplicate')
    assert.equal(sample.first[0].uniqueEffects, 2)
    return { checks, sample }
  })
}

try {
  const output = await run()
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(output, null, 2))
  } else {
    const first = output.checks[0]
    console.log('One public receipt, three claims\n' + first.reference.receiptId)
    console.log(first.quote + '\n')
    for (const item of output.checks) {
      console.log(item.scope.padEnd(12), item.proposed, '=>', item.verdict.padEnd(13), item.reason)
    }
    console.log('\nSeparate sample ledger, outside the receipt')
    const row = output.sample.first[0]
    console.log(row.intent, row.status, '-', row.uniqueEffects, 'effects across observations on lines', row.firstLines.join(', '))
    console.log('Use --json for the complete evidence and its limits.')
  }
} catch {
  console.error('The checks did not complete. See docs/HOST.md for setup and diagnostics.')
  process.exitCode = 1
}
