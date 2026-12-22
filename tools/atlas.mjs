#!/usr/bin/env node
import { once } from 'node:events'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { check } from './platform.mjs'
import { build, compareSource } from './image.mjs'
import { mounted } from './mount.mjs'
import { batch, checkBundle, verifyEvidence } from './receipts.mjs'

const usage = [
  'node tools/atlas.mjs build --source content --out pack',
  'node tools/atlas.mjs mount --pack pack --out .trialatlas/host',
  'node tools/atlas.mjs search --pack pack --out proof --query "question" [--id q01] [--limit 5]',
  'node tools/atlas.mjs batch --pack pack --out proof < questions.jsonl',
  'node tools/atlas.mjs verify --pack pack [--source content] [--evidence proof] [--bundle file]',
  'Each output directory must be new. stdout carries JSON or JSONL. Only use public test queries.'
].join('\n')

async function* lines() {
  const stream = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let line = 0
  try {
    for await (const raw of stream) {
      line++
      const value = raw.trim()
      if (!value) continue
      let row
      try { row = JSON.parse(value) } catch { throw new Error('Invalid JSON on line ' + line) }
      yield row
    }
  } finally { stream.close() }
}

async function emit(value) {
  if (!process.stdout.write(JSON.stringify(value) + '\n')) await once(process.stdout, 'drain')
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === '--help' || cmd === '-h') return console.log(usage)
  const keys = {
    build: ['source','out'], mount: ['pack','out'], search: ['pack','out','id','limit','query'],
    batch: ['pack','out'], verify: ['pack','source','evidence','bundle']
  }
  check(Object.hasOwn(keys, cmd), usage)
  const options = Object.fromEntries(keys[cmd].map(key => [key,{ type: 'string' }]))
  const { values } = parseArgs({ args, options })
  const location = key => {
    check(values[key]?.trim(), 'Provide --' + key)
    return path.resolve(values[key])
  }
  if (cmd === 'build') return emit(await build(location('source'), location('out')))
  const pack = location('pack')
  if (cmd === 'mount') {
    const result = await mounted(pack, ({ pin, server }) => ({
      ok: true, config: 'knolo-mcp.json', principal: 'box:reader',
      sha256: pin.sha256, stateRoot: pin.stateRoot, mcp: server
    }), location('out'))
    return emit(result)
  }
  if (cmd === 'verify') {
    const result = await mounted(pack, async session => {
      const { sha256, stateRoot, bytes, chunks, files } = session.pin
      const checks = { ok: true, sha256, stateRoot, bytes, chunks, cards: files.length, mcp: session.server }
      if (values.bundle) {
        const { verification, citation } = await checkBundle(session, location('bundle'))
        checks.bundle = { verification, citation }
      }
      if (values.evidence) checks.evidence = await verifyEvidence(session, location('evidence'))
      return checks
    })
    if (values.source) result.source = await compareSource(location('source'), pack)
    return emit(result)
  }
  const rows = cmd === 'batch' ? lines() : [{
    id: values.id ?? 'q01', query: values.query, limit: Number(values.limit ?? 5)
  }]
  await batch(pack, location('out'), rows, emit)
}

main().catch(error => {
  console.error('TrialAtlas:', error.message)
  process.exitCode = 1
})
