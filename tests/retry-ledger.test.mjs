import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import '../tools/retry-ledger.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const tool = path.join(root, 'tools/check-retries.mjs')
const { analyze, examples, reasons, limits } = globalThis.TrialAtlasLedger
const event = (intent, attempt, state, effect) => JSON.stringify({ intent, attempt, state, effect })
const ack = (attempt, effect, intent = 'i') => event(intent, attempt, 'committed', effect)
const rows = (...lines) => analyze(lines.join('\n'))
const sample = name => path.join(root, 'samples/retries', name + '.jsonl')

function cli(args, { status, input, command = tool }) {
  const child = spawnSync(process.execPath, [command, ...args], {
    input, cwd: tmpdir(), windowsHide: true, encoding: 'utf8', timeout: 45000
  })
  assert.ifError(child.error)
  assert.equal(child.status, status, child.stdout + child.stderr)
  assert.equal(child.stderr, '')
  return JSON.parse(child.stdout)
}

test('the offline script and imported module give the same JSON without DOM or network access', async () => {
  // Only run the repository script. All ledger input remains data.
  const context = { TextEncoder }
  runInNewContext(await readFile(path.join(root, 'tools/retry-ledger.js'), 'utf8'), context)
  for (const [name, source] of Object.entries(examples)) {
    assert.equal(await readFile(sample(name), 'utf8'), source)
    const result = analyze(source)
    assert.equal(JSON.stringify(context.TrialAtlasLedger.analyze(source)), JSON.stringify(result))
    assert.ok(result.intents.every(g => g.reasons.length && g.reasons.every(key => reasons[key])))
  }
})

test('two attempts, two effects, one intent, with local line numbers', () => {
  const report = analyze(examples.duplicate)
  assert.equal(report.verdict, 'duplicate')
  assert.deepEqual(report.summary, {
    rows: 3, intents: 1, attempts: 2, effects: 2, repeated: 0, unresolved: 0,
    duplicate: 1, single: 0, none: 0, unknown: 0, conflict: 0
  })
  const [intent] = report.intents
  assert.equal(intent.alias, 'I1')
  assert.deepEqual(intent.lines, [1, 2, 3])
  assert.deepEqual(intent.attempts[0].lines, [1, 3])
  assert.deepEqual(intent.attempts[0].observations, [
    { line: 1, state: 'timeout', effect: null },
    { line: 3, state: 'committed', effect: 'E2' }
  ])
  assert.deepEqual(intent.attempts[1].effects, ['E1'])
})

test('repeated callbacks and repeated records leave the distinct effect count unchanged', () => {
  const result = rows(ack('a', 'x'), ack('a', 'x'), ack('b', 'x'), ack('b', 'x'))
  assert.equal(result.verdict, 'clear')
  assert.equal(result.summary.effects, 1)
  assert.equal(result.summary.repeated, 3)
  assert.equal(result.intents[0].status, 'single')
  assert.equal(result.intents[0].attempts.length, 2)
  assert.deepEqual(result.intents[0].reasons, ['repeated_effect', 'single_effect'])
  assert.equal(analyze(examples.replay).summary.repeated, 1)
})

test('attempt IDs are scoped to each intent, effect IDs are global and case-sensitive', () => {
  const result = rows(ack('1', 'E', 'constructor'), ack('1', 'e', 'toString'))
  assert.equal(result.summary.single, 2)
  assert.deepEqual(result.intents.map(g => g.attempts[0].alias), ['A1', 'A1'])
  assert.equal(analyze(examples.independent).verdict, 'clear')
  const crossed = rows(ack('1', 'E', 'a'), ack('2', 'E', 'b'), ack('1', 'E', 'c'))
  assert.equal(crossed.verdict, 'conflict')
  assert.equal(crossed.summary.conflict, 3)
  assert.equal(crossed.summary.effects, 1)
  assert.equal(crossed.summary.repeated, 0)
  assert.ok(crossed.intents.every(g => g.reasons.includes('shared_effect')))
})

test('a successful retry cannot settle the first attempt by itself', () => {
  assert.equal(analyze(examples.unknown).verdict, 'unknown')
  const open = event('i', 'a', 'started')
  const timeout = event('i', 'a', 'timeout')
  const rejected = event('i', 'a', 'rejected')
  const success = ack('b', 'seat')
  assert.equal(rows(open, success).verdict, 'unknown')
  assert.equal(rows(open, timeout).summary.unresolved, 1)
  assert.equal(rows(timeout, rejected).intents[0].status, 'none')
  assert.equal(rows(timeout, success, rejected).intents[0].status, 'single')
  assert.equal(rows(ack('a', 'seat'), timeout).intents[0].status, 'single')
  assert.equal(rows(timeout, success, ack('a', 'other')).verdict, 'duplicate')
  assert.equal(rows(ack('a', 'seat'), rejected).intents[0].attempts[0].outcome, 'conflict')
})

test('duplicate evidence survives open attempts, inconsistencies take priority', () => {
  const double = [ack('a', 'x'), ack('a', 'y'), event('i', 'b', 'timeout')]
  const result = rows(...double)
  assert.equal(result.verdict, 'duplicate')
  assert.equal(result.summary.unresolved, 1)
  assert.equal(result.intents[0].attempts[0].effects.length, 2)
  const mixed = rows(...double, event('other', 'c', 'started'), ack('a', 'z', 'bad'),
    event('bad', 'a', 'rejected'))
  assert.equal(mixed.verdict, 'conflict')
  assert.deepEqual(mixed.intents.map(g => g.status), ['duplicate', 'unknown', 'conflict'])
  assert.deepEqual(mixed.intents[2].reasons, ['contradictory'])
  assert.equal(rows(...double, event('i', 'a', 'rejected')).verdict, 'conflict')
})

test('the mixed ledger retains all five intent diagnoses in one CI result', async () => {
  const report = analyze(await readFile(sample('mixed'), 'utf8'))
  assert.equal(report.verdict, 'conflict')
  assert.deepEqual(report.summary, {
    rows: 12, intents: 6, attempts: 8, effects: 5, repeated: 1, unresolved: 1,
    duplicate: 1, single: 1, none: 1, unknown: 1, conflict: 2
  })
  assert.deepEqual(report.intents.map(group => group.status),
    ['duplicate', 'single', 'unknown', 'none', 'conflict', 'conflict'])
})

function* permutations(lines) {
  if (!lines.length) yield []
  for (const [i, first] of lines.entries()) {
    for (const rest of permutations(lines.filter((_, j) => j !== i))) yield [first, ...rest]
  }
}

test('all 720 arrival orders preserve counts and diagnosis', () => {
  const fixture = [event('i', 'a', 'timeout'), ack('a', 'x'), ack('b', 'x'), ack('c', 'y'),
    event('other', 'a', 'started'), event('other', 'a', 'rejected')]
  const reference = rows(...fixture)
  let checked = 0
  for (const lines of permutations(fixture)) {
    const report = rows(...lines)
    assert.equal(report.verdict, reference.verdict)
    assert.deepEqual(report.summary, reference.summary)
    assert.deepEqual(report.intents.map(g => g.status).sort(), ['duplicate', 'none'])
    checked++
  }
  assert.equal(checked, 720)
})

test('observed insert IDs recover the three public booking-retry schedule counts', () => {
  const orders = ['AABB', 'ABAB', 'ABBA', 'BAAB', 'BABA', 'BBAA']
  const counts = {}
  for (const mode of ['separate', 'atomic', 'fresh']) {
    let duplicates = 0
    for (const order of orders) {
      const seen = new Map()
      const lines = []
      let inserts = 0
      for (const actor of order) {
        if (!seen.has(actor)) {
          seen.set(actor, inserts)
          lines.push(event('order', actor, 'started'))
        } else {
          const existing = mode === 'separate' ? seen.get(actor) : mode === 'atomic' ? inserts : 0
          if (!existing) inserts++
          lines.push(ack(actor, 'seat-' + inserts, 'order'))
        }
      }
      const result = rows(...lines)
      assert.equal(result.summary.unresolved, 0)
      assert.equal(result.summary.effects, inserts)
      duplicates += result.summary.duplicate
    }
    counts[mode] = duplicates
  }
  assert.deepEqual(counts, { separate: 4, atomic: 0, fresh: 6 })
})

test('rejects unexpected shapes, duplicate keys, malformed tokens and empty inputs', () => {
  for (const [raw, code] of [
    [null, 'input'], [[], 'input'], ['', 'empty'], ['\ufeff', 'empty'], ['  ', 'blank'],
    ['{', 'json'], ['[]', 'shape'], ['null', 'shape'], ['5', 'shape'], ['{}', 'fields'],
    ['{"intent":"i","attempt":"a","state":"started","debug":false}', 'fields'],
    ['{"intent":"i","attempt":"a","state":"started","__proto__":{}}', 'fields'],
    ['{"intent":null,"intent":"i","attempt":"a","state":"started"}', 'duplicate_key'],
    ['{"intent":"a","\\u0069ntent":"b","attempt":"a","state":"committed","effect":"x"}', 'duplicate_key'],
    ['{"intent":"a","attempt":"a","state":"timeout","state":"rejected"}', 'duplicate_key'],
    [event('i', 'a', 'ok'), 'state'], [event('i', 'a', 'timeout', 'x'), 'effect'],
    [event('i', 'a', 'committed'), 'effect'], [event(3, 'a', 'started'), 'type'],
    [ack('a', null), 'type'], [ack('a', {}), 'type'], [ack('a', 'abc\n'), 'id'],
    [ack('a', 'a'.repeat(limits.maxId + 1)), 'id'], [ack('', 'x'), 'id'],
    [ack('withdraw money', 'x'), 'id'], [ack('a', 'a@example.org'), 'id'],
    [ack('a', 'x') + '\r', 'newline'], [ack('a', 'x') + '\n\n', 'blank']
  ]) {
    const result = analyze(raw)
    assert.equal(result.ok, false, String(raw))
    assert.equal(result.error.code, code)
  }
})

test('UTF-8 BOM and CRLF are supported and byte and record limits are enforced', () => {
  const source = examples.duplicate
  assert.deepEqual(analyze('\ufeff' + source.replaceAll('\n', '\r\n')), analyze(source))
  const line = ack('a', 'A'.repeat(limits.maxId))
  const long = line.padEnd(limits.maxLineBytes)
  assert.ok(analyze(long).ok)
  assert.equal(analyze(long + ' ').error.code, 'line_size')
  assert.equal(analyze('汉'.repeat(342)).error.code, 'line_size')
  const exact = (line.padEnd(limits.maxLineBytes - 1) + '\n').repeat(1024)
  assert.equal(exact.length, limits.maxBytes)
  assert.equal(analyze(exact).summary.rows, 1024)
  assert.equal(analyze(exact + ' ').error.code, 'size')
  assert.equal(analyze('汉'.repeat(350000)).error.code, 'size')
  const max = (line + '\n').repeat(limits.maxRows)
  assert.equal(analyze(max).summary.rows, limits.maxRows)
  assert.equal(analyze(max + line).error.line, limits.maxRows + 1)
})

test('reports and invalid-input messages contain aliases, never the supplied identifiers', () => {
  const secret = 'canary-ZY32-internal'
  const valid = ack(secret, secret, secret)
  for (const text of [valid, valid + '\n{' + secret, valid + '\n' + ack('x', secret + ' @')]) {
    const report = analyze(text)
    assert.doesNotMatch(JSON.stringify(report), /canary|ZY32|internal/)
    if (!report.ok) {
      assert.equal(report.error.line, 2)
      assert.equal(Object.hasOwn(report, 'intents'), false)
    }
  }
})

test('CLI supports files and stdin, preserves exit codes, and redacts failures', () => {
  const codes = { duplicate: 1, replay: 0, independent: 0, unknown: 3, conflict: 4 }
  for (const [name, status] of Object.entries(codes)) {
    const result = cli([sample(name)], { status })
    assert.equal(result.reference.verified, false)
    assert.deepEqual(result.summary, analyze(examples[name]).summary)
  }
  assert.equal(cli(['-'], { input: examples.unknown, status: 3 }).verdict, 'unknown')
  assert.equal(cli(['-'], { input: Buffer.from([255]), status: 2 }).error.code, 'encoding')
  for (const args of [[], ['--canary-163'], ['canary-163.jsonl'], [root], ['https://example.invalid/secret']]) {
    assert.doesNotMatch(JSON.stringify(cli(args, { status: 2 })), /canary|163|example\.invalid/)
  }
  const invalid = cli(['-'], { input: '{"canary-163":', status: 2 })
  assert.equal(invalid.error.code, 'json')
  assert.doesNotMatch(invalid.error.message, /canary/)
})

test('real Knolo replay attests the fixed public card even when the local result is a duplicate', async () => {
  const result = cli(['--verify-receipt', sample('duplicate')], { status: 1 })
  const citation = JSON.parse(await readFile(path.join(root, 'proof/proofs/q0001.cite.json')))
  assert.equal(result.verdict, 'duplicate')
  assert.equal(result.reference.scope, 'public-card-only')
  assert.equal(result.reference.verified, true)
  assert.equal(result.reference.card, 'content/booking-retry.md')
  assert.equal(result.reference.bundleSha256, citation.bundleSha256)
  assert.equal(result.reference.imageSha256, citation.pack.byteSha256)
  assert.equal(result.reference.stateRoot, citation.pack.stateRoot)
})

test('the standalone check needs no dependencies and a valid unrelated receipt cannot replace q0001', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'trial-ledger-'))
  const folders = ['tools', 'pack', 'proof', 'proof/proofs', 'content']
  const files = []
  async function put(name, bytes) {
    const target = path.join(dir, name)
    await writeFile(target, bytes)
    files.push(target)
  }
  try {
    for (const name of folders) await mkdir(path.join(dir, name))
    await put('package.json', '{"type":"module"}')
    for (const file of ['retry-ledger.js', 'check-retries.mjs']) {
      await put('tools/' + file, await readFile(path.join(root, 'tools', file)))
    }
    const command = path.join(dir, 'tools/check-retries.mjs')
    const verify = status => cli(['--verify-receipt', sample('replay')], { status, command })
    assert.equal(verify(5).error.code, 'receipt')
    assert.equal(cli([sample('replay')], { status: 0, command }).summary.single, 1)

    // Reuse the actual tools and dependencies, with only the public fixtures in the scratch tree.
    for (const name of ['image', 'platform', 'mount', 'receipts']) {
      const url = new URL('../tools/' + name + '.mjs', import.meta.url)
      await put('tools/' + name + '.mjs', 'export * from ' + JSON.stringify(url.href))
    }
    const bundle = 'proof/proofs/q0001.receipt.json'
    const card = 'content/booking-retry.md'
    for (const file of ['pack/files.v5', 'pack/pin.json', 'pack/policy.json', card, bundle]) {
      await put(file, await readFile(path.join(root, file)))
    }
    assert.equal(verify(0).reference.verified, true)
    await copyFile(path.join(root, 'proof/proofs/q0002.receipt.json'), path.join(dir, bundle))
    const wrong = verify(5)
    assert.equal(wrong.error.code, 'receipt')
    assert.ok(!JSON.stringify(wrong).includes(dir))
    await copyFile(path.join(root, bundle), path.join(dir, bundle))
    await writeFile(path.join(dir, card), '# Altered\n\nUnverified claim.\n')
    assert.equal(verify(5).error.code, 'receipt')
  } finally {
    for (const file of files) await rm(file, { force: true })
    for (const name of folders.reverse()) await rmdir(path.join(dir, name))
    await rmdir(dir)
  }
})
