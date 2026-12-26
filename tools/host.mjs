#!/usr/bin/env node
/** Read-only tools for a local agent. Nothing from the ledger goes to Knolo. */
import { isAbsolute } from 'node:path'
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import * as z from 'zod/v4'
import { isMain, readInput } from './check-retries.mjs'
import { catalog, verifyClaim, restateClaim } from './public-evidence.mjs'

const annotations = {
  readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false
}
const messages = {
  verification_failed: 'Public evidence could not be verified. Check the local installation and pinned pack.',
  invalid_input: 'Choose a public query ID and a card.metric from trialatlas_catalog.',
  busy: 'An evidence check is already running. Retry after it completes.'
}

function reply(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
}

function failure(code) {
  return { ...reply({ ok: false, code, message: messages[code] }), isError: true }
}

// Make the local file an operator choice. Only the projected snapshot survives
// initialization. A tool cannot request a path, reread a file or supply events.
export async function snapshot(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('ledger')
  const out = await readInput(path)
  if (!out.ok) throw new Error('ledger')
  const { verdict, summary, intents } = out
  const flags = intents.filter(i => ['duplicate', 'conflict', 'unknown'].includes(i.status))
  const first = flags.slice(0, 6).map(({ alias, lines, status, effects, unresolved, reasons }) => ({
    intent: alias, status, reasons,
    firstLines: lines.slice(0, 8), lineCount: lines.length,
    uniqueEffects: effects.length, unresolved
  }))
  return {
    scope: 'local-snapshot', verdict, summary, first, omitted: flags.length - first.length,
    note: 'One effect is allowed per intent. Only supplied observations are covered. Missing events can change this verdict.',
    evidence: 'The Knolo receipt covers the public simulation only. It cannot authenticate this local ledger.'
  }
}

export function createHost({ local, loadCatalog = catalog, check = verifyClaim, restatements = false } = {}) {
  const server = new McpServer({ name: 'trialatlas', version: '1.3.0' })
  let busy = false
  // The native verifier starts a temporary mount. No unbounded verification queue.
  async function limited(action) {
    if (busy) return failure('busy')
    busy = true
    try {
      return reply(await action())
    } catch (err) {
      return failure(err?.code === 'invalid_input' ? 'invalid_input' : 'verification_failed')
    } finally {
      busy = false
    }
  }

  server.registerTool('trialatlas_catalog', {
    title: 'List reproducible experiments',
    description: 'List public experiment IDs, measured fields and recorded Knolo queries. Use a field and its query_id to check an integer claim.',
    inputSchema: z.strictObject({}), annotations
  }, () => limited(loadCatalog))

  const inputSchema = z.strictObject({
      query_id: z.string().min(1).max(96).regex(/^[a-z0-9-]+$/u)
        .describe('Recorded query ID, for example retry'),
      field: z.string().min(3).max(128).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z][a-z0-9_]*$/u)
        .describe('Exact public field, for example booking-retry.separate_duplicates'),
      equals: z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)
        .describe('Proposed integer in the experiment’s original units'),
      scope: z.enum(['simulation', 'production']).describe('Where the claim is meant to apply')
    })
  server.registerTool('trialatlas_check_claim', {
    title: 'Check a claim against a replayed experiment',
    description: 'Replay one public Knolo receipt and check an exact integer against the cited experiment. A production claim always receives abstain. No free-text prompts or user records.',
    inputSchema, annotations
  }, args => limited(() => check(args)))

  if (restatements) {
    server.registerTool('trialatlas_restate_claim', {
      title: 'Check a claim with preserved search terms',
      description: 'Explicitly quote retained punctuation where needed. Replay the resulting query with its own receipt and require the complete original passage order. Return both query texts and both receipt IDs. Report the new query separately. Production claims always receive abstain.',
      inputSchema, annotations
    }, args => limited(() => restateClaim(args)))
  }

  if (local) {
    server.registerTool('trialatlas_retry_summary', {
      title: 'Inspect the selected retry snapshot',
      description: 'Return bounded counts and line numbers from the local ledger selected at startup. Intent aliases are local to this snapshot. No path or raw identifiers.',
      inputSchema: z.strictObject({}), annotations
    }, () => reply(local))
  }
  return server
}

async function main(args) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.error('node tools/host.mjs [--restatements] [--ledger <absolute path to an anonymized JSONL file>]')
    return
  }
  const restatements = args[0] === '--restatements'
  if (restatements) args = args.slice(1)
  if (args.length && (args.length !== 2 || args[0] !== '--ledger')) throw new Error('arguments')
  const local = args.length ? await snapshot(args[1]) : undefined
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 128 * 1024 })
  serveStdio(() => createHost({ local, restatements }), {
    transport, onerror: () => console.error('TrialAtlas received a transport error.')
  })
}

if (isMain(import.meta)) {
  main(process.argv.slice(2)).catch(() => {
    console.error('TrialAtlas could not start. Check --help and the anonymized ledger format.')
    process.exitCode = 2
  })
}
