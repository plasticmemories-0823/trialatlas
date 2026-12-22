import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const toolRoot = fileURLToPath(new URL('../node_modules/@knolo/', import.meta.url))
export const binaries = {
  cli: path.join(toolRoot, 'cli/bin/knolo.mjs'),
  box: path.join(toolRoot, 'box/bin/knolo-box.mjs'),
  mcp: path.join(toolRoot, 'mcp/bin/knolo-mcp.mjs')
}

export function check(ok, reason) {
  if (!ok) throw new Error(reason)
}

export function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readJSON(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

export async function writeJSON(file, value) {
  return writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
}

export async function fresh(dir) {
  await mkdir(path.dirname(dir), { recursive: true })
  await mkdir(dir)
}

export function cleanEnv(home) {
  const env = {
    HOME: home, USERPROFILE: home, TMP: home, TEMP: home, TMPDIR: home,
    APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home,
    GROK_HOME: path.join(home, 'empty'), TZ: 'UTC', LANG: 'en_US.UTF-8',
    UV_THREADPOOL_SIZE: '1'
  }
  for (const key of ['SystemRoot', 'WINDIR']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

export async function isolated(fn) {
  const parent = path.resolve(tmpdir())
  const root = await mkdtemp(path.join(parent, 'trialatlas-'))
  try {
    return await fn(root)
  } finally {
    check(path.dirname(root) === parent && /^trialatlas-[a-zA-Z0-9]+$/.test(path.basename(root)), 'unexpected temporary path')
    await rm(root, { recursive: true, force: true, maxRetries: 4 })
  }
}

export async function command(home, tool, args) {
  const config = {
    cwd: home, env: cleanEnv(home), timeout: 45000, windowsHide: true,
    maxBuffer: 4 * 1024 * 1024, encoding: 'utf8'
  }
  try {
    const { stdout } = await run(process.execPath, [binaries[tool], ...args], config)
    return stdout
  } catch (err) {
    const what = [tool, ...args.slice(0, tool === 'cli' ? 2 : 1)].join(' ')
    const why = (err.stderr || err.stdout || err.code || 'failed').toString().trim()
    throw new Error(what + ' failed. ' + why.replaceAll(home, '<temporary directory>').slice(0, 700))
  }
}

export async function commandJSON(home, tool, args) {
  const text = await command(home, tool, args)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('Expected JSON from ' + tool + ' ' + args[0])
  }
}
