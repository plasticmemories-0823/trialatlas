import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { binaries, check, cleanEnv, commandJSON, fresh, hash, isolated, readJSON } from './platform.mjs'

export const ID = 'trialatlas'
const TOOLS = ['knolo_get', 'knolo_search', 'knolo_status', 'knolo_verify']
const PROTOCOL = '2025-11-25'

// Use an explicit mount. Both commands receive file paths rather than registry names.
export async function verifyPack(home, pack) {
  const pin = await readJSON(path.join(pack, 'pin.json'))
  check(pin.format === 'trialatlas-image-v1' && pin.license === 'Apache-2.0' &&
    pin.scope === 'files' && Array.isArray(pin.files) && pin.files.length > 0 &&
    Number.isSafeInteger(pin.chunks) && pin.chunks >= pin.files.length,
  'Expected a TrialAtlas public files image')
  const image = path.join(pack, 'files.v5')
  const policy = path.join(pack, 'policy.json')
  const bytes = await readFile(image)
  check(pin.sha256 === hash(bytes) && bytes.length === pin.bytes, 'Wrong image bytes for the supplied pin')
  const report = await commandJSON(home, 'cli', ['verify', image])
  check(report.verified === true && report.version === 5 && report.stateRoot === pin.stateRoot, 'Knolo did not verify this V5 image')
  return { pin, image, policy, report }
}

async function start(home, config, fn) {
  const child = spawn(process.execPath, [binaries.mcp, '--config', config], {
    env: cleanEnv(home), cwd: home, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
  })
  let diagnostic = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', data => { diagnostic = (diagnostic + data).slice(-600) })
  let id = 0
  let waiting
  let closed = false
  const fail = error => waiting?.reject(error)
  child.stdin.on('error', fail)
  child.on('error', fail)
  const exited = new Promise(resolve => {
    child.once('close', () => {
      closed = true
      fail(new Error('MCP closed before replying. ' + diagnostic.replaceAll(home, '<temporary directory>')))
      resolve()
    })
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  lines.on('line', line => {
    try {
      const reply = JSON.parse(line)
      if (!('id' in reply)) return
      check(reply.jsonrpc === '2.0' && reply.id === waiting?.id, 'Unexpected MCP response')
      check(!reply.error, 'MCP call failed. ' + reply.error?.message)
      waiting.resolve(reply.result)
    } catch (err) { fail(err) }
  })
  const send = body => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n')
  async function request(method, params = {}) {
    check(!closed && !waiting, 'An open idle MCP session is required')
    let timer
    try {
      return await new Promise((resolve, reject) => {
        waiting = { id: ++id, resolve, reject }
        timer = setTimeout(() => reject(new Error('MCP timeout on ' + method)), 30000)
        send({ id, method, params })
      })
    } finally {
      clearTimeout(timer)
      waiting = undefined
    }
  }
  async function call(name, args = {}) {
    check(TOOLS.includes(name), 'Only read-only Knolo tools are supported')
    const reply = await request('tools/call', { name, arguments: args })
    check(!reply.isError && reply.structuredContent, name + ' did not return structured data. ' + (reply.content?.[0]?.text ?? '').slice(0, 280))
    return reply.structuredContent
  }
  try {
    const hello = await request('initialize', {
      protocolVersion: PROTOCOL, capabilities: {},
      clientInfo: { name: 'trialatlas-reader', version: '1.0.0' }
    })
    check(hello.protocolVersion === PROTOCOL && hello.serverInfo?.name === 'knolo', 'Unexpected MCP endpoint')
    send({ method: 'notifications/initialized' })
    const { tools } = await request('tools/list')
    check(tools.map(t => t.name).sort().join() === TOOLS.join() &&
      tools.every(t => t.annotations?.readOnlyHint && t.annotations?.destructiveHint === false),
    'The receiver requires the four read-only Knolo tools')
    return await fn(call, { protocolVersion: PROTOCOL, server: hello.serverInfo, tools: TOOLS })
  } finally {
    child.stdin.end()
    const timer = setTimeout(() => { if (!closed) child.kill() }, 1800)
    await exited
    clearTimeout(timer)
    lines.close()
  }
}

export async function mounted(pack, fn, receiver) {
  return isolated(async home => {
    const { pin, image, policy } = await verifyPack(home, pack)
    if (receiver) await fresh(receiver)
    const audit = path.join(receiver ?? home, 'audit')
    const config = path.join(receiver ?? home, 'knolo-mcp.json')
    await mkdir(audit)
    const added = await commandJSON(home, 'cli', [
      'mount', 'add', 'sha256:' + pin.sha256, '--path', image,
      '--policy', policy, '--config', config, '--id', ID,
      '--agent', 'reviewer', '--audit-dir', audit
    ])
    check(added.ok && added.id === ID && added.sha256 === pin.sha256 &&
      added.stateRoot === pin.stateRoot && added.principal === 'box:reader', 'Incorrect receiver mount')
    return start(home, config, async (call, server) => {
      const { mounts } = await call('knolo_status')
      const { results } = await call('knolo_verify', { imageId: ID })
      check(mounts.length === 1 && mounts[0].imageId === ID && mounts[0].stateRoot === pin.stateRoot &&
        results.length === 1 && results[0].valid && results[0].stateRoot === pin.stateRoot, 'MCP mount verification failed')
      return fn({ home, image, config, audit, call, server, pin })
    })
  })
}
