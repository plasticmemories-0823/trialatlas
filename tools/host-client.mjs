// A small stdio client for the bundled host only. Each message must reply
// to a live request, and the server must close when we close its input.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'

const entry = fileURLToPath(new URL('./host.mjs', import.meta.url))
const protocolVersion = '2025-11-25'

export async function runHost(args, fn) {
  const proc = spawn(process.execPath, [entry, ...args], {
    cwd: tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  })
  let wroteDiagnostic = false
  const answer = new Map()
  let sequence = 0
  const finish = once(proc, 'exit')
  proc.stderr.on('data', () => { wroteDiagnostic = true })
  const io = createInterface({ input: proc.stdout, crlfDelay: Infinity })
  const rejectAll = error => {
    for (const task of answer.values()) task.reject(error)
    answer.clear()
  }
  proc.stdin.on('error', rejectAll)
  io.on('line', line => {
    try {
      const msg = JSON.parse(line)
      assert.equal(msg.jsonrpc, '2.0')
      assert.ok(answer.has(msg.id), 'Each stdout line must answer an outstanding request')
      const waiting = answer.get(msg.id)
      answer.delete(msg.id)
      waiting.resolve(msg)
    } catch (e) { rejectAll(e) }
  })
  proc.once('close', () => rejectAll(new Error('Host closed prematurely')))
  const send = message => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  function request(method, params) {
    const id = ++sequence
    let timer
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('MCP timeout calling ' + method)), 90000)
      answer.set(id, { resolve, reject })
      send({ id, method, params })
    }).finally(() => {
      clearTimeout(timer)
      answer.delete(id)
    })
  }
  function call(name, args = {}) {
    return request('tools/call', { name, arguments: args })
  }
  try {
    const hello = await request('initialize', {
      protocolVersion, capabilities: {}, clientInfo: { name: 'trialatlas-check', version: '1.0' }
    })
    assert.equal(hello.result.serverInfo.name, 'trialatlas')
    assert.equal(hello.result.serverInfo.version, '1.3.0')
    assert.equal(hello.result.protocolVersion, protocolVersion)
    send({ method: 'notifications/initialized' })
    const { tools } = (await request('tools/list', {})).result
    assert.ok(tools.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint &&
      !t.annotations.openWorldHint && t.inputSchema.additionalProperties === false))
    const value = await fn({ call, request, tools })
    assert.equal(wroteDiagnostic, false, 'Unexpected diagnostics on stderr')
    return value
  } finally {
    proc.stdin.end()
    const kill = setTimeout(() => proc.kill(), 8000)
    try { const [status] = await finish; assert.equal(status, 0, 'Host did not exit cleanly') } finally { clearTimeout(kill) }
  }
}

export function body(result) {
  assert.equal(result.error, undefined)
  const r = result.result
  assert.ok(!r.isError, 'Host declined the request')
  assert.equal(r.content.length, 1)
  assert.equal(r.content[0].type, 'text')
  assert.deepEqual(r.structuredContent, JSON.parse(r.content[0].text))
  return r.structuredContent
}
