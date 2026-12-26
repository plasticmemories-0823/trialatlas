// Shared by the offline page and Node CLI. No I/O, dependencies or raw ID output.
;(function installLedger(root) {
  'use strict'

  const limits = Object.freeze({ maxBytes: 1048576, maxRows: 5000, maxLineBytes: 1024, maxId: 64 })
  const reference = Object.freeze({
    card: 'content/booking-retry.md',
    bundle: 'proof/proofs/q0001.receipt.json'
  })
  const states = ['started', 'timeout', 'committed', 'rejected']
  const fields = new Set(['intent', 'attempt', 'state', 'effect'])
  const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u
  const bytes = new TextEncoder()
  const reasons = Object.freeze({
    shared_effect: 'The same effect is attributed to different intents. Check identity mapping.',
    contradictory: 'One attempt has both a rejection and a recorded effect. Reconcile its outcome.',
    multiple_effects: 'One intent has at least two distinct recorded effects.',
    unresolved: 'At least one attempt has no terminal observation. Check the durable store.',
    repeated_effect: 'More than one acknowledgement refers to the same effect within this intent.',
    single_effect: 'One distinct effect appears and every observed attempt has an outcome.',
    all_rejected: 'Every observed attempt was rejected without a recorded effect.'
  })

  // Only controlled messages cross the API. Parse exceptions can contain raw data.
  function invalid(code, line, message) {
    return { ok: false, version: 1, error: { code, line, message } }
  }

  function eventAt(raw, line) {
    if (raw.length > limits.maxLineBytes || bytes.encode(raw).length > limits.maxLineBytes) {
      return invalid('line_size', line, 'Keep each record within 1,024 UTF-8 bytes.')
    }
    if (!raw.trim()) return invalid('blank', line, 'Remove blank lines between records.')
    if (raw.includes('\r')) return invalid('newline', line, 'Use LF or CRLF between records.')

    let row
    try { row = JSON.parse(raw) } catch {
      return invalid('json', line, 'Use one valid JSON object per line.')
    }
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      return invalid('shape', line, 'Each record must be an object.')
    }
    const keys = Object.keys(row)
    if (!keys.every(k => fields.has(k)) ||
        !['intent', 'attempt', 'state'].every(k => Object.hasOwn(row, k))) {
      return invalid('fields', line, 'Use only intent, attempt, state and the optional effect field.')
    }
    if (!keys.every(k => typeof row[k] === 'string')) {
      return invalid('type', line, 'Every field must be a string.')
    }
    // JSON.parse silently keeps the last duplicate key. A flat object of strings
    // must have exactly two string tokens per surviving field, even with escapes.
    if (raw.match(/"(?:[^"\\]|\\.)*"/gu).length !== keys.length * 2) {
      return invalid('duplicate_key', line, 'Use each field name once per record.')
    }
    if (!states.includes(row.state)) {
      return invalid('state', line, 'Use started, timeout, committed or rejected.')
    }
    if ((row.state === 'committed') !== Object.hasOwn(row, 'effect')) {
      return invalid('effect', line, 'Supply an effect exactly when state is committed.')
    }
    if (!keys.every(k => k === 'state' || identifier.test(row[k]))) {
      return invalid('id', line, 'Use 1–64 ASCII letters, digits or ._:- and start with a letter or digit.')
    }
    return row
  }

  function record(groups, effects, row, line) {
    if (!groups.has(row.intent)) {
      groups.set(row.intent, {
        alias: 'I' + (groups.size + 1), lines: [], attempts: new Map(), effects: new Set(),
        repeated: 0, shared: false
      })
    }
    const group = groups.get(row.intent)
    group.lines.push(line)
    if (!group.attempts.has(row.attempt)) {
      group.attempts.set(row.attempt, {
        alias: 'A' + (group.attempts.size + 1), lines: [], states: new Set(), effects: new Set(),
        observations: []
      })
    }
    const attempt = group.attempts.get(row.attempt)
    attempt.lines.push(line)
    attempt.states.add(row.state)
    let effect = null
    if (row.state === 'committed') {
      if (!effects.has(row.effect)) effects.set(row.effect, { alias: 'E' + (effects.size + 1), owner: group })
      const item = effects.get(row.effect)
      if (item.owner !== group) {
        item.owner.shared = true
        group.shared = true
      }
      effect = item.alias
      if (group.effects.has(effect)) group.repeated++
      group.effects.add(effect)
      attempt.effects.add(effect)
    }
    attempt.observations.push({ line, state: row.state, effect })
  }

  function resolveAttempt(attempt) {
    const rejected = attempt.states.has('rejected')
    const committed = attempt.effects.size > 0
    const outcome = committed && rejected ? 'conflict' :
      committed ? 'committed' : rejected ? 'rejected' : 'unknown'
    return {
      alias: attempt.alias, lines: attempt.lines, outcome,
      states: states.filter(state => attempt.states.has(state)),
      effects: [...attempt.effects], observations: attempt.observations
    }
  }

  function assess(group) {
    const attempts = Array.from(group.attempts.values(), resolveAttempt)
    const unresolved = attempts.filter(item => item.outcome === 'unknown').length
    const conflicting = attempts.some(item => item.outcome === 'conflict')
    const why = []
    if (group.shared) why.push('shared_effect')
    if (conflicting) why.push('contradictory')
    if (group.effects.size > 1) why.push('multiple_effects')
    if (unresolved) why.push('unresolved')
    if (group.repeated) why.push('repeated_effect')

    // A pending retry can add another effect. It cannot erase two already observed.
    const status = group.shared || conflicting ? 'conflict' :
      group.effects.size > 1 ? 'duplicate' : unresolved ? 'unknown' :
        group.effects.size ? 'single' : 'none'
    if (status === 'single') why.push('single_effect')
    if (status === 'none') why.push('all_rejected')
    return {
      alias: group.alias, status, lines: group.lines, effects: [...group.effects],
      repeated: group.repeated, unresolved, reasons: why, attempts
    }
  }

  function analyze(text) {
    if (typeof text !== 'string') return invalid('input', 0, 'Supply JSON Lines text.')
    if (text.length > limits.maxBytes || bytes.encode(text).length > limits.maxBytes) {
      return invalid('size', 0, 'Keep the input within 1 MiB of UTF-8 text.')
    }
    const groups = new Map()
    const effects = new Map()
    let rows = 0
    let pos = text.startsWith('\uFEFF') ? 1 : 0
    if (pos === text.length) return invalid('empty', 0, 'Supply at least one event.')
    while (pos < text.length) {
      const next = text.indexOf('\n', pos)
      const end = next < 0 ? text.length : next > pos && text[next - 1] === '\r' ? next - 1 : next
      if (++rows > limits.maxRows) return invalid('row_count', rows, 'Keep the input within 5,000 records.')
      const row = eventAt(text.slice(pos, end), rows)
      if (row.ok === false) return row
      record(groups, effects, row, rows)
      pos = next < 0 ? text.length : next + 1
    }
    const intents = Array.from(groups.values(), assess)
    const summary = {
      rows, intents: intents.length, attempts: 0, effects: effects.size, repeated: 0, unresolved: 0,
      duplicate: 0, single: 0, none: 0, unknown: 0, conflict: 0
    }
    for (const item of intents) {
      summary.attempts += item.attempts.length
      summary.repeated += item.repeated
      summary.unresolved += item.unresolved
      summary[item.status]++
    }
    const verdict = summary.conflict ? 'conflict' : summary.duplicate ? 'duplicate' :
      summary.unknown ? 'unknown' : 'clear'
    return { ok: true, version: 1, verdict, summary, intents }
  }

  // Each example doubles as an executable fixture in samples/retries/.
  function example(...events) {
    return events.map(([intent, attempt, state, effect]) =>
      JSON.stringify({ intent, attempt, state, effect })).join('\n') + '\n'
  }
  const examples = Object.freeze({
    duplicate: example(
      ['order-a', 'try-1', 'timeout'],
      ['order-a', 'try-2', 'committed', 'seat-2'],
      ['order-a', 'try-1', 'committed', 'seat-1']
    ),
    replay: example(
      ['order-a', 'try-1', 'timeout'],
      ['order-a', 'try-2', 'committed', 'seat-1'],
      ['order-a', 'try-1', 'committed', 'seat-1']
    ),
    independent: example(
      ['order-a', 'try-1', 'committed', 'seat-1'],
      ['order-b', 'try-1', 'committed', 'seat-2']
    ),
    unknown: example(
      ['order-a', 'try-1', 'timeout'],
      ['order-a', 'try-2', 'committed', 'seat-2']
    ),
    conflict: example(
      ['order-a', 'try-1', 'committed', 'seat-1'],
      ['order-a', 'try-1', 'rejected']
    )
  })
  root.TrialAtlasLedger = Object.freeze({ analyze, limits, examples, reference, reasons })
})(globalThis)
