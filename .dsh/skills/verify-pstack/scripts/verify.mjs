#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const REPO = path.resolve(path.dirname(SELF), '../../../..')
const ARTIFACT_ROOT = path.join(REPO, '.verify-artifacts', 'pstack')
const LATEST_FILE = path.join(ARTIFACT_ROOT, 'latest')
const TMP_BASE = (() => {
  try {
    return realpathSync('/tmp')
  } catch {
    return realpathSync(os.tmpdir())
  }
})()

const PLUGIN_NAME = '@tanyun/pstack-dsh'
const PLUGIN_ROW_ID = 'pstack-dsh'
const WORKSPACE_ROW_ID = 'workspace-controller'
const VERIFIED_DSH_VERSION = '0.3.0-rc.4'
const ROUTE_FILE = path.join('.dsh', 'pstack-models.json')

const SCRUB_ENV = [
  'DSH_HOME',
  'DSH_PROFILE',
  'DSH_PROFILE_DIR',
  'DSH_SESSION_ID',
  'DSH_WEB_URL',
  'DSH_SHELL',
  'PSTACK_DSH_ROUTES',
]

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean)

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function fail(message) {
  throw new Error(message)
}

function now() {
  return new Date().toISOString()
}

function makeRunId(prefix) {
  const stamp = new Date().toISOString().replace(/[-:]/gu, '').replace(/\.\d+Z$/u, 'Z')
  return `${prefix}-${stamp}-${Math.random().toString(16).slice(2, 6)}`
}

function assertRunId(runId) {
  if (typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,90}$/u.test(runId)) {
    fail(`Invalid run id: ${JSON.stringify(runId)}`)
  }
  return runId
}

function assertEvidenceName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,80}$/u.test(name)) {
    fail(`Invalid evidence name: ${JSON.stringify(name)}`)
  }
  return name
}

function runPaths(runId) {
  assertRunId(runId)
  const runtimeRoot = path.join(TMP_BASE, `pstack-verify-${runId}`)
  return {
    runtimeRoot,
    evidenceDir: path.join(ARTIFACT_ROOT, runId),
    stateFile: path.join(runtimeRoot, 'state.json'),
  }
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const equal = token.indexOf('=')
    if (equal > 0) {
      flags[token.slice(2, equal)] = token.slice(equal + 1)
      continue
    }
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next
      index += 1
    } else {
      flags[key] = true
    }
  }
  return { positional, flags }
}

function flag(value, fallback = undefined) {
  return value === undefined || value === true ? fallback : String(value)
}

function hasFlag(value) {
  return value === true || value === 'true' || value === '1'
}

async function resolveRunId(flags) {
  if (flags.run !== undefined) return assertRunId(flag(flags.run))
  let latest = ''
  try {
    latest = (await readFile(LATEST_FILE, 'utf8')).trim()
  } catch {
    // The error below names the required command.
  }
  if (latest === '') fail('No latest run. Start one with: node .dsh/skills/verify-pstack/scripts/verify.mjs launch')
  return assertRunId(latest)
}

async function loadState(runId) {
  const { stateFile } = runPaths(runId)
  let raw
  try {
    raw = await readFile(stateFile, 'utf8')
  } catch {
    fail(`No runtime state for run ${runId}. Start a new run with launch.`)
  }
  return JSON.parse(raw)
}

async function writeState(state) {
  await writeFile(runPaths(state.runId).stateFile, `${JSON.stringify(state, null, 2)}\n`)
}

async function writeLatest(runId) {
  await mkdir(ARTIFACT_ROOT, { recursive: true })
  await writeFile(LATEST_FILE, `${runId}\n`)
}

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  for (const name of SCRUB_ENV) {
    if (!(name in extra)) delete env[name]
  }
  env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

function resolveLauncher() {
  const node = process.env.DSH_NODE_EXECUTABLE
  const installDir = process.env.DSH_INSTALL_DIR
  if (!node || !installDir) {
    fail('DSH_NODE_EXECUTABLE and DSH_INSTALL_DIR are required. Run this helper inside the DSH session shell.')
  }
  return { node, cli: path.join(installDir, 'lib', 'bin.js') }
}

function runLauncher(launcher, args, options = {}) {
  return spawnSync(launcher.node, [launcher.cli, ...args], {
    cwd: REPO,
    env: cleanEnv(options.env ?? {}),
    encoding: 'utf8',
    timeout: options.timeout ?? 30000,
    maxBuffer: 20 * 1024 * 1024,
  })
}

function getDshVersion(launcher, env = {}) {
  const result = runLauncher(launcher, ['--version'], { env, timeout: 30000 })
  if (result.status !== 0) {
    fail(`Cannot read the DSH version: ${result.stderr || result.error || 'unknown error'}`)
  }
  return result.stdout.trim()
}

function readPackageJson() {
  return JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'))
}

function hashFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function pluginHashes() {
  const files = ['package.json', 'cordis.patch.yml', 'index.js', 'client.js']
  for (const name of readdirSync(path.join(REPO, 'lib'))) {
    if (name.endsWith('.js')) files.push(path.join('lib', name))
  }
  files.sort()
  return Object.fromEntries(files.map(file => [file, hashFile(path.join(REPO, file))]))
}

function sameHashes(left, right) {
  if (left === undefined || right === undefined) return false
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key])
}

async function runRepoCheck(state) {
  await mkdir(state.logsDir, { recursive: true })
  const testFiles = readdirSync(path.join(REPO, 'test'))
    .filter(name => name.endsWith('.test.js'))
    .sort()
    .map(name => path.join('test', name))
  const commands = [
    { label: 'tests', args: ['--test', ...testFiles], log: path.join(state.logsDir, 'tests.log') },
    { label: 'check-skills', args: ['scripts/check-skills.js'], log: path.join(state.logsDir, 'check-skills.log') },
  ]
  const env = cleanEnv({ HOME: state.home, DSH_HOME: state.dshHome })
  for (const part of commands) {
    const result = spawnSync(process.execPath, part.args, {
      cwd: REPO,
      env,
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 50 * 1024 * 1024,
    })
    await writeFile(part.log, `$ node ${part.args.join(' ')}\n${result.stdout ?? ''}${result.stderr ?? ''}`)
    if (result.status !== 0) {
      fail(`Repository check failed (${part.label}). Read ${part.log}.\n${(result.stderr || result.stdout || '').slice(-4000)}`)
    }
  }
  state.check = 'node --test test/*.test.js; node scripts/check-skills.js'
  state.checkExitCode = 0
}

function profileDir(state) {
  return path.join(state.dshHome, 'profiles', 'web')
}

async function installPlugin(launcher, state) {
  const install = runLauncher(launcher, ['plugin', '--profile', 'web', 'add', REPO], {
    env: { HOME: state.home, DSH_HOME: state.dshHome },
    timeout: 180000,
  })
  await writeFile(
    path.join(state.logsDir, 'install.log'),
    `$ dsh plugin --profile web add ${REPO}\n${install.stdout ?? ''}${install.stderr ?? ''}`,
  )
  if (install.status !== 0) {
    fail(`Plugin install failed. Read ${path.join(state.logsDir, 'install.log')}.\n${(install.stderr || install.stdout || '').slice(-4000)}`)
  }
  const dir = profileDir(state)
  const profilePackage = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
  const bundles = profilePackage?.dsh?.profile?.bundles ?? []
  if (!bundles.includes(PLUGIN_NAME)) {
    fail(`Installed Web profile does not list ${PLUGIN_NAME} as a bundle`)
  }
  const workspacePatch = [
    '- id: workspace-controller',
    '  name: "@deepseek-ai/dsh-api-workspace-controller"',
    '  config:',
    `    documentsDirectory: ${JSON.stringify(state.documentsDir)}`,
  ].join('\n')
  const patchPath = path.join(dir, 'cordis.patch.yml')
  const existing = existsSync(patchPath) ? await readFile(patchPath, 'utf8') : ''
  const kept = existing
    .split('\n')
    .filter(line => line.trim() !== '[]')
    .join('\n')
    .trimEnd()
  await writeFile(patchPath, `${kept === '' ? '' : `${kept}\n`}${workspacePatch}\n`)
}

function readWorkspaceFromHome(state) {
  const file = path.join(state.dshHome, 'storages', 'workspace.json')
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  const workspaces = data?.tables?.workspaces ?? {}
  const preferred = data?.global?.defaultWorkspaceId
  const entry = (preferred !== undefined && workspaces[preferred]) || Object.values(workspaces)[0]
  if (typeof entry?.path !== 'string' || entry.path === '') return null
  if (!existsSync(entry.path)) return null
  return { path: entry.path, title: typeof entry.title === 'string' ? entry.title : entry.path }
}

async function waitForWorkspace(state) {
  return await waitUntil(() => readWorkspaceFromHome(state), {
    timeout: 30000,
    label: 'the seeded Default workspace',
  })
}

async function waitUntil(fn, options = {}) {
  const timeout = options.timeout ?? 12000
  const interval = options.interval ?? 150
  const started = Date.now()
  let lastError = null
  while (Date.now() - started < timeout) {
    try {
      const value = await fn()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await delay(interval)
  }
  const suffix = lastError === null ? '' : `: ${lastError.message}`
  fail(`Timed out after ${timeout} ms waiting for ${options.label ?? 'condition'}${suffix}`)
}

function isAlive(pid) {
  if (typeof pid !== 'number' || pid <= 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}


function startDetached(command, args, options) {
  const fd = openSync(options.logPath, 'a')
  try {
    const child = spawn(command, args, {
      cwd: options.cwd ?? REPO,
      env: options.env,
      detached: true,
      stdio: ['ignore', fd, fd],
    })
    child.unref()
    return child.pid
  } finally {
    closeSync(fd)
  }
}

async function waitForDshUrl(state) {
  const log = path.join(state.logsDir, 'dsh.log')
  return await waitUntil(async () => {
    const text = existsSync(log) ? readFileSync(log, 'utf8') : ''
    const match = text.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/u)
    if (match !== null) return match[0]
    if (!isAlive(state.dshPid)) {
      fail(`DSH exited before it printed its URL. Read ${log}.\n${text.slice(-2000)}`)
    }
    return null
  }, { timeout: 30000, label: 'the DSH Web URL' })
}

async function waitForChromeTarget(state) {
  return await waitUntil(async () => {
    const targets = await fetchJson(`http://127.0.0.1:${state.chromePort}/json/list`)
    const target = targets.find(candidate => candidate.type === 'page')
    return target ?? null
  }, { timeout: 15000, label: 'the Chrome page target' })
}

function chromePath() {
  const found = CHROME_CANDIDATES.find(candidate => existsSync(candidate))
  if (found === undefined) fail('Google Chrome or Chromium is missing. Set CHROME_PATH.')
  return found
}

async function startChrome(state) {
  await mkdir(state.chromeUserDataDir, { recursive: true })
  const chromeLog = path.join(state.logsDir, 'chrome.log')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  state.chromePid = startDetached(
    chromePath(),
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-breakpad',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-extensions',
      '--disable-features=Translate,MediaRouter,OptimizationHints',
      '--window-size=1440,900',
      '--remote-debugging-port=0',
      `--user-data-dir=${state.chromeUserDataDir}`,
      'about:blank',
    ],
    { logPath: chromeLog, env },
  )
  const activeFile = path.join(state.chromeUserDataDir, 'DevToolsActivePort')
  const port = await waitUntil(() => {
    let text = ''
    try { text = readFileSync(activeFile, 'utf8') } catch { /* not ready */ }
    const first = text.split('\n')[0]
    return /^\d+$/u.test(first) ? Number(first) : null
  }, { timeout: 20000, label: 'Chrome DevTools' })
  state.chromePort = port
  state.chromeBrowserWs = (await fetchJson(`http://127.0.0.1:${port}/json/version`)).webSocketDebuggerUrl
  const target = await waitForChromeTarget(state)
  state.chromeTargetId = target.id
}

class CdpClient {
  constructor(url) {
    this.url = url
    this.socket = null
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
  }

  async connect() {
    this.socket = new WebSocket(this.url)
    await new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true })
      this.socket.addEventListener('error', () => reject(new Error(`CDP connection failed: ${this.url}`)), { once: true })
    })
    this.socket.addEventListener('message', event => {
      let message
      try { message = JSON.parse(event.data) } catch { return }
      if (message.id === undefined) {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params)
        return
      }
      const entry = this.pending.get(message.id)
      if (!entry) return
      clearTimeout(entry.timer)
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
      else entry.resolve(message.result)
    })
    this.socket.addEventListener('close', () => {
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('CDP connection closed'))
      }
      this.pending.clear()
    })
    return this
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, [])
    this.listeners.get(method).push(listener)
  }

  send(method, params = {}) {
    if (this.socket === null || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP connection is not open'))
    }
    const id = this.nextId
    this.nextId += 1
    this.socket.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP command timed out: ${method}`))
      }, 30000)
      this.pending.set(id, { resolve, reject, timer })
    })
  }

  close() {
    try { this.socket?.close() } catch { /* already closed */ }
  }
}

async function fetchJson(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return response.json()
}

async function connectPage(state, options = {}) {
  const targets = await fetchJson(`http://127.0.0.1:${state.chromePort}/json/list`)
  const target = targets.find(candidate => candidate.id === state.chromeTargetId && candidate.type === 'page')
  if (target === undefined) fail('Chrome page target from state is missing. Run cleanup and launch a new run.')
  const page = await new CdpClient(target.webSocketDebuggerUrl).connect()
  page.dialogs = []
  page.on('Page.javascriptDialogOpening', params => {
    page.dialogs.push({ type: params.type, message: params.message })
    page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
  })
  await page.send('Page.enable')
  await page.send('Runtime.enable')
  await page.send('DOM.enable')
  await page.send('Accessibility.enable')
  if (options.setViewport !== false) {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    })
  }
  return page
}

async function evaluate(page, expression) {
  const result = await page.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Page evaluation failed')
  }
  return result.result.value
}

async function bodyText(page) {
  return await evaluate(page, 'document.body?.innerText ?? ""')
}

async function visibleText(page) {
  return await evaluate(page, `(() => {
    const parts = [document.body?.innerText ?? ''];
    for (const element of document.querySelectorAll('[aria-label]')) {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) parts.push(element.getAttribute('aria-label') ?? '');
    }
    return parts.join('\\n');
  })()`)
}

async function getAxNodes(page) {
  const tree = await page.send('Accessibility.getFullAXTree')
  return tree.nodes ?? []
}

function axRole(node) {
  return node.role?.value ?? ''
}

function axName(node) {
  return typeof node.name?.value === 'string' ? node.name.value : ''
}

function matchesAx(node, spec) {
  if (node.ignored === true) return false
  if (spec.role !== undefined && axRole(node) !== spec.role) return false
  const name = axName(node)
  if (spec.name !== undefined && name.trim() !== spec.name) return false
  if (spec.nameContains !== undefined && !name.includes(spec.nameContains)) return false
  return true
}

async function objectInfo(page, objectId) {
  const response = await page.send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: `function () {
      const rect = this.getBoundingClientRect();
      const style = getComputedStyle(this);
      return {
        visible: rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
        disabled: Boolean(this.disabled),
        tagName: this.tagName,
        value: typeof this.value === 'string' ? this.value : undefined,
      };
    }`,
    returnByValue: true,
  })
  return response.result.value
}

async function findAxElement(page, spec, options = {}) {
  const timeout = options.timeout ?? 8000
  const interval = options.interval ?? 150
  const started = Date.now()
  let sawDisabled = false
  let sawMatch = false
  while (Date.now() - started < timeout) {
    const nodes = await getAxNodes(page)
    const matches = nodes.filter(node => matchesAx(node, spec))
    sawMatch = sawMatch || matches.length > 0
    for (const node of matches) {
      if (node.backendDOMNodeId === undefined) continue
      let object
      try {
        const resolved = await page.send('DOM.resolveNode', { backendNodeId: node.backendDOMNodeId })
        object = resolved.object
        if (object === undefined || object === null) continue
        const info = await objectInfo(page, object.objectId)
        if (info.visible && !info.disabled) {
          return { node, objectId: object.objectId }
        }
        if (info.visible && info.disabled) sawDisabled = info.disabled
      } catch {
        // The virtualized page may replace a node between the AX read and DOM lookup.
      }
      if (object?.objectId) {
        try { await page.send('Runtime.releaseObject', { objectId: object.objectId }) } catch { /* ignore */ }
      }
    }
    if (options.wait === false) break
    await delay(interval)
  }
  if (options.required === false) return null
  const description = spec.nameContains !== undefined
    ? `${spec.role ?? 'element'} containing ${JSON.stringify(spec.nameContains)}`
    : `${spec.role ?? 'element'} named ${JSON.stringify(spec.name ?? '')}`
  const reason = sawDisabled ? ' (a match exists but it is disabled)' : sawMatch ? ' (a match exists but it is not visible)' : ''
  fail(`Cannot find ${description}${reason}`)
}

async function clickAx(page, spec, options = {}) {
  const found = await findAxElement(page, spec, options)
  if (found === null) return false
  await page.send('Runtime.callFunctionOn', {
    objectId: found.objectId,
    functionDeclaration: `function () {
      this.scrollIntoView({ block: 'center', inline: 'center' });
      if (typeof this.focus === 'function') this.focus({ preventScroll: true });
      this.click();
      return true;
    }`,
    returnByValue: true,
  })
  try { await page.send('Runtime.releaseObject', { objectId: found.objectId }) } catch { /* ignore */ }
  await delay(250)
  return true
}

async function fillAx(page, spec, value) {
  const found = await findAxElement(page, spec)
  try {
    await page.send('Runtime.callFunctionOn', {
      objectId: found.objectId,
      functionDeclaration: `function () {
        this.focus();
        if (typeof this.select === 'function') this.select();
        return true;
      }`,
      returnByValue: true,
    })
    if (value === '') {
      await page.send('Input.dispatchKeyEvent', {
        type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
      })
      await page.send('Input.dispatchKeyEvent', {
        type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8,
      })
    } else {
      await page.send('Input.insertText', { text: value })
    }
    await delay(120)
    let response = await page.send('Runtime.callFunctionOn', {
      objectId: found.objectId,
      functionDeclaration: 'function () { return typeof this.value === "string" ? this.value : null; }',
      returnByValue: true,
    })
    if (response.result.value !== value) {
      response = await page.send('Runtime.callFunctionOn', {
        objectId: found.objectId,
        functionDeclaration: `function (next) {
          const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), 'value');
          if (descriptor?.set) descriptor.set.call(this, next); else this.value = next;
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
          return this.value;
        }`,
        arguments: [{ value }],
        returnByValue: true,
      })
    }
    if (response.result.value !== value) fail('Fill did not set the field value')
  } finally {
    try { await page.send('Runtime.releaseObject', { objectId: found.objectId }) } catch { /* ignore */ }
  }
  await delay(100)
}

async function selectOption(page, spec, value) {
  const found = await findAxElement(page, spec)
  try {
    const response = await page.send('Runtime.callFunctionOn', {
      objectId: found.objectId,
      functionDeclaration: `function (wanted) {
        const options = [...this.options];
        const option = options.find(candidate => candidate.textContent.trim() === wanted)
          ?? options.find(candidate => candidate.value === wanted);
        if (option === undefined) {
          return { ok: false, options: options.map(candidate => ({ value: candidate.value, label: candidate.textContent.trim() })) };
        }
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(this, option.value);
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: option.value, label: option.textContent.trim() };
      }`,
      arguments: [{ value }],
      returnByValue: true,
    })
    const result = response.result.value
    if (!result?.ok) {
      const available = (result?.options ?? []).map(option => JSON.stringify(option.label)).join(', ')
      fail(`Option ${JSON.stringify(value)} is not in ${spec.name ?? spec.role}. Available: ${available}`)
    }
    return result
  } finally {
    try { await page.send('Runtime.releaseObject', { objectId: found.objectId }) } catch { /* ignore */ }
  }
}

async function pressKey(page, key) {
  const keyCodes = { Escape: 27, Enter: 13, Tab: 9, Backspace: 8 }
  const keyCode = keyCodes[key] ?? 0
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key, code: key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  })
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  })
  await delay(250)
}

async function hasVisibleAx(page, spec) {
  const nodes = await getAxNodes(page)
  for (const node of nodes.filter(candidate => matchesAx(candidate, spec))) {
    if (node.backendDOMNodeId === undefined) continue
    try {
      const resolved = await page.send('DOM.resolveNode', { backendNodeId: node.backendDOMNodeId })
      if (!resolved.object?.objectId) continue
      const info = await objectInfo(page, resolved.object.objectId)
      try { await page.send('Runtime.releaseObject', { objectId: resolved.object.objectId }) } catch { /* ignore */ }
      if (info.visible) return true
    } catch {
      // Try the next match.
    }
  }
  return false
}

async function waitForAria(page, spec, present, options = {}) {
  const timeout = options.timeout ?? 10000
  await waitUntil(async () => {
    const found = await hasVisibleAx(page, spec)
    return present ? found : !found
  }, {
    timeout,
    label: `${spec.role ?? 'element'} ${present ? 'named' : 'not named'} ${JSON.stringify(spec.name ?? spec.nameContains ?? '')}`,
  })
  return true
}

async function waitForText(page, text, present, options = {}) {
  const timeout = options.timeout ?? 10000
  await waitUntil(async () => {
    const current = await visibleText(page)
    return present ? current.includes(text) : !current.includes(text)
  }, {
    timeout,
    label: `visible text ${present ? '' : 'not '}${JSON.stringify(text)}`,
  })
  return true
}

async function waitForValue(page, spec, expected, options = {}) {
  const timeout = options.timeout ?? 10000
  await waitUntil(async () => {
    const nodes = await getAxNodes(page)
    return nodes.some(node => matchesAx(node, spec) && node.value?.value === expected)
  }, {
    timeout,
    label: `${spec.role ?? 'element'} ${JSON.stringify(spec.name ?? '')} value ${JSON.stringify(expected)}`,
  })
  return true
}

async function waitForPageReady(page) {
  await waitUntil(async () => {
    const state = await evaluate(page, `({
      ready: document.readyState,
      title: document.title,
      length: (document.body?.innerText ?? '').length
    })`)
    return state.ready === 'complete' && state.title.includes('DeepSeek Harness') && state.length > 20
  }, { timeout: 30000, label: 'the DSH Web page' })
}

async function dismissFirstUse(page) {
  const seen = []
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await delay(200)
    const text = await bodyText(page)
    if (text.includes('Preview Notice')) {
      const clicked = await clickAx(page, { role: 'button', name: 'Continue' }, { timeout: 1800, required: false })
      if (clicked) {
        seen.push('Preview Notice')
        await delay(500)
        continue
      }
    }
    if (text.includes('Get started')) {
      const nodes = await getAxNodes(page)
      const hasDialog = nodes.some(node => !node.ignored && axRole(node) === 'dialog' && axName(node) === 'Get started')
      if (hasDialog) {
        const clicked = await clickAx(page, { role: 'button', name: 'Close' }, { timeout: 1800, required: false })
        if (clicked) {
          seen.push('Get started')
          await delay(500)
          continue
        }
      }
    }
    break
  }
  return [...new Set(seen)]
}

async function waitForComposer(page) {
  await waitUntil(async () => await evaluate(page, `(() => {
    const element = document.querySelector('[contenteditable="true"]');
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  })()`), { timeout: 20000, label: 'the DSH composer' })
}

async function navigateAndPrepare(state, mode) {
  const page = await connectPage(state)
  if (mode === 'reload') await page.send('Page.reload', { ignoreCache: true })
  else await page.send('Page.navigate', { url: state.dshUrl })
  await waitForPageReady(page)
  const overlays = await dismissFirstUse(page)
  await waitForPageReady(page)
  await waitForComposer(page)
  page.close()
  return overlays
}

function evidenceBase(state, name) {
  assertEvidenceName(name)
  return path.join(state.evidenceDir, name)
}

function formatAxNodes(nodes) {
  const byId = new Map(nodes.map(node => [node.nodeId, node]))
  const lines = []
  const seen = new Set()
  const skipped = new Set(['none', 'generic', 'InlineTextBox', 'RootWebArea'])
  const walk = (node, depth) => {
    if (node === undefined || seen.has(node.nodeId)) return
    seen.add(node.nodeId)
    const role = axRole(node)
    const name = axName(node)
    const value = node.value?.value
    const show = !node.ignored && role !== '' && !skipped.has(role)
    if (show) {
      const extra = value === undefined ? '' : ` value=${JSON.stringify(value)}`
      lines.push(`${'  '.repeat(depth)}${role} ${JSON.stringify(name)}${extra}`)
    }
    for (const childId of node.childIds ?? []) walk(byId.get(childId), show ? depth + 1 : depth)
  }
  walk(nodes[0], 0)
  return lines.join('\n')
}

async function captureSnapshot(page, state, name) {
  const base = evidenceBase(state, name)
  await mkdir(state.evidenceDir, { recursive: true })
  const nodes = await getAxNodes(page)
  const text = await bodyText(page)
  const url = await evaluate(page, 'location.href')
  await writeFile(`${base}.aria.json`, `${JSON.stringify(nodes, null, 2)}\n`)
  await writeFile(`${base}.aria.txt`, `${formatAxNodes(nodes)}\n`)
  await writeFile(`${base}.text.txt`, `${text}\n`)
  const meta = {
    runId: state.runId,
    name,
    capturedAt: now(),
    origin: state.origin,
    url,
    title: await evaluate(page, 'document.title'),
    axNodes: nodes.length,
    textBytes: Buffer.byteLength(text),
  }
  await writeFile(`${base}.meta.json`, `${JSON.stringify(meta, null, 2)}\n`)
  return {
    name,
    files: [`${name}.aria.json`, `${name}.aria.txt`, `${name}.text.txt`, `${name}.meta.json`],
  }
}

async function captureScreenshot(page, state, name) {
  const base = evidenceBase(state, name)
  await mkdir(state.evidenceDir, { recursive: true })
  const screenshot = await page.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
  })
  await writeFile(`${base}.png`, Buffer.from(screenshot.data, 'base64'))
  return { name, files: [`${name}.png`] }
}

async function captureBoth(page, state, name) {
  const snapshot = await captureSnapshot(page, state, name)
  const screenshot = await captureScreenshot(page, state, name)
  return { name, files: [...snapshot.files, ...screenshot.files] }
}

function readConfigFile(file) {
  if (!existsSync(file)) return { path: file, exists: false, text: null, config: null, parseError: null }
  const text = readFileSync(file, 'utf8')
  try {
    return { path: file, exists: true, text, config: JSON.parse(text), parseError: null }
  } catch (error) {
    return { path: file, exists: true, text, config: null, parseError: error instanceof Error ? error.message : String(error) }
  }
}

function readEventsFromSession(file) {
  let text = ''
  if (file.endsWith('.zstd')) {
    const zstd = spawnSync('zstd', ['-dc', file], {
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 30 * 1024 * 1024,
    })
    if (zstd.status !== 0) {
      return { text: null, error: `zstd -dc failed: ${(zstd.stderr || '').trim()}` }
    }
    text = zstd.stdout
  } else {
    try { text = readFileSync(file, 'utf8') } catch (error) { return { text: null, error: String(error) } }
  }
  return { text, error: null }
}

function routeBlockOf(text) {
  const index = text.indexOf('## pstack role routes')
  if (index < 0) return null
  const tail = text.slice(index)
  const next = tail.indexOf('\n# ')
  const limit = next > 0 ? next : Math.min(tail.length, 2000)
  return tail.slice(0, limit).trimEnd()
}

function extractSessionEvidence(file) {
  const read = readEventsFromSession(file)
  if (read.text === null) {
    return {
      file,
      sessionId: path.basename(path.dirname(file)),
      error: read.error,
      commands: [],
      skills: [],
      reminders: [],
      errors: [],
    }
  }
  const commands = []
  const pending = new Map()
  const skills = []
  const reminders = []
  const errors = []
  let sessionId = path.basename(path.dirname(file))
  for (const line of read.text.split('\n')) {
    if (line.trim() === '') continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.type === 'session' && typeof event.id === 'string') {
      sessionId = event.id
    } else if (event.type === 'command/run') {
      const data = event.data ?? {}
      if (typeof data.commandId === 'string') pending.set(data.commandId, { name: data.name, args: data.args })
    } else if (event.type === 'command/done') {
      const data = event.data ?? {}
      const run = pending.get(String(data.commandId)) ?? {}
      commands.push({
        seq: event.seq,
        commandId: String(data.commandId),
        name: run.name,
        args: run.args,
        kind: data.kind,
        text: data.text,
      })
    } else if (event.type === 'user/message') {
      const blocks = Array.isArray(event.data?.content) ? event.data.content : []
      const text = blocks
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text)
        .join('\n')
      if (text.includes('<skill_content name=')) {
        const match = /<skill_content name="([^"]+)">/u.exec(text)
        skills.push({
          seq: event.seq,
          name: match?.[1] ?? null,
          chars: text.length,
          hasHarnessHeader: text.includes('pstack on DeepSeek Harness.'),
          hasRoleRoutes: text.includes('## pstack role routes'),
          roleRoutes: routeBlockOf(text),
          text,
        })
      }
      if (text.includes('pstack mode is on for this session.')) {
        reminders.push({ seq: event.seq, chars: text.length, roleRoutes: routeBlockOf(text), text })
      }
    } else if (event.type === 'turn/end') {
      const reason = event.data?.reason
      if (reason?.kind === 'error' && reason.error !== undefined) {
        errors.push({
          seq: event.seq,
          message: reason.error.message,
          code: reason.error.code ?? null,
        })
      }
    }
  }
  return { file, sessionId, commands, skills, reminders, errors }
}

function listSessionFiles(root) {
  const files = []
  const walk = dir => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.jsonl.zstd') || entry.name.endsWith('.jsonl')) files.push(full)
    }
  }
  walk(root)
  files.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)
  return files
}

async function collectInspect(state) {
  const userFile = path.join(state.home, '.dsh', 'pstack-models.json')
  const projectFile = path.join(state.workspaceDir, ROUTE_FILE)
  const sessions = listSessionFiles(path.join(state.dshHome, 'sessions')).map(extractSessionEvidence)
  return {
    ok: true,
    runId: state.runId,
    repo: REPO,
    origin: state.origin,
    dshVersion: state.dshVersion,
    verifiedDshVersion: VERIFIED_DSH_VERSION,
    pluginVersion: state.pluginVersion,
    userFile: readConfigFile(userFile),
    projectFile: readConfigFile(projectFile),
    sessions,
  }
}

async function listEvidenceFiles(root) {
  const output = []
  const walk = async dir => {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else {
        const rel = path.relative(root, full)
        let bytes = 0
        try { bytes = statSync(full).size } catch { /* ignore */ }
        output.push({ path: rel, bytes })
      }
    }
  }
  await walk(root)
  output.sort((left, right) => left.path.localeCompare(right.path))
  return output
}


async function stopOwned(state, kind) {
  const pid = kind === 'chrome' ? state.chromePid : state.dshPid
  if (typeof pid !== 'number' || !isAlive(pid)) return { stopped: false, reason: 'already exited' }
  try { process.kill(pid, 'SIGTERM') } catch { /* ignore */ }
  const exit = await waitUntil(() => !isAlive(pid), { timeout: 2500, interval: 100, label: `${kind} exit` }).catch(() => null)
  if (exit === null && isAlive(pid)) {
    try { process.kill(pid, 'SIGKILL') } catch { /* ignore */ }
    await waitUntil(() => !isAlive(pid), { timeout: 1500, interval: 100, label: `${kind} exit after SIGKILL` }).catch(() => null)
  }
  return { stopped: true, pid }
}

async function cleanupState(state) {
  const chrome = await stopOwned(state, 'chrome').catch(error => ({ stopped: false, reason: error.message }))
  const dsh = await stopOwned(state, 'dsh').catch(error => ({ stopped: false, reason: error.message }))
  let runtimeRemoved = false
  try {
    await rm(state.runtimeRoot, { recursive: true, force: true })
    runtimeRemoved = !existsSync(state.runtimeRoot)
  } catch (error) {
    runtimeRemoved = false
  }
  return { chrome, dsh, runtimeRemoved }
}

function pluginEvidenceSnapshot(state) {
  const userFile = path.join(state.home, '.dsh', 'pstack-models.json')
  const projectFile = state.workspaceDir === null
    ? null
    : path.join(state.workspaceDir, ROUTE_FILE)
  return {
    userFile: { path: userFile, exists: existsSync(userFile) },
    projectFile: projectFile === null
      ? null
      : { path: projectFile, exists: existsSync(projectFile) },
  }
}

async function commandLaunch(flags) {
  const runId = assertRunId(flag(flags.run) ?? makeRunId('run'))
  const paths = runPaths(runId)
  if (existsSync(paths.runtimeRoot)) fail(`Runtime already exists for ${runId}. Run cleanup or choose another run id.`)
  const state = {
    version: 1,
    runId,
    startedAt: now(),
    repoRoot: REPO,
    runtimeRoot: paths.runtimeRoot,
    evidenceDir: paths.evidenceDir,
    home: path.join(paths.runtimeRoot, 'home'),
    dshHome: path.join(paths.runtimeRoot, 'dsh-home'),
    documentsDir: path.join(paths.runtimeRoot, 'documents'),
    logsDir: path.join(paths.runtimeRoot, 'logs'),
    chromeUserDataDir: path.join(paths.runtimeRoot, 'chrome'),
    dshPid: null,
    chromePid: null,
    chromePort: null,
    chromeTargetId: null,
    chromeBrowserWs: null,
    dshUrl: null,
    origin: null,
    port: null,
    dshVersion: null,
    pluginVersion: null,
    hashes: null,
    workspaceDir: null,
    workspaceTitle: null,
  }
  try {
    const launcher = resolveLauncher()
    await mkdir(state.logsDir, { recursive: true })
    await mkdir(state.documentsDir, { recursive: true })
    await mkdir(state.evidenceDir, { recursive: true })
    state.pluginVersion = readPackageJson().version
    state.hashes = pluginHashes()
    await writeState(state)
    state.dshVersion = getDshVersion(launcher, { HOME: state.home, DSH_HOME: state.dshHome })
    await runRepoCheck(state)
    await installPlugin(launcher, state)
    const dshLog = path.join(state.logsDir, 'dsh.log')
    state.dshPid = startDetached(
      launcher.node,
      [launcher.cli, '--profile', 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'],
      { logPath: dshLog, env: cleanEnv({ HOME: state.home, DSH_HOME: state.dshHome }) },
    )
    await writeState(state)
    state.dshUrl = await waitForDshUrl(state)
    state.origin = new URL(state.dshUrl).origin
    state.port = Number(new URL(state.dshUrl).port)
    await startChrome(state)
    await writeState(state)
    const overlays = await navigateAndPrepare(state, 'navigate')
    if (overlays.length > 0) {
      await writeFile(path.join(state.evidenceDir, '00-first-use.txt'), `${overlays.join('\n')}\n`)
      state.overlaysDismissed = overlays
    }
    const workspace = await waitForWorkspace(state)
    state.workspaceDir = workspace.path
    state.workspaceTitle = workspace.title
    await writeState(state)
    await writeFile(path.join(state.evidenceDir, '00-dsh-version.txt'), `${state.dshVersion}\n`)
    const page = await connectPage(state)
    try {
      const capture = await captureBoth(page, state, '00-launched')
      state.launchEvidence = capture.files
    } finally {
      page.close()
    }
    await writeState(state)
    await writeLatest(runId)
    console.log(JSON.stringify({
      ok: true,
      runId,
      origin: state.origin,
      evidenceDir: state.evidenceDir,
      dshVersion: state.dshVersion,
      pluginVersion: state.pluginVersion,
      workspaceDir: state.workspaceDir,
    }))
  } catch (error) {
    const notes = [`Launch failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`]
    for (const name of ['dsh.log', 'chrome.log']) {
      const log = path.join(state.logsDir, name)
      if (existsSync(log)) notes.push(`\n===== ${name} =====\n${readFileSync(log, 'utf8').slice(-8000)}`)
    }
    try {
      await mkdir(state.evidenceDir, { recursive: true })
      await writeFile(path.join(state.evidenceDir, 'launch-failure.log'), `${notes.join('\n')}\n`)
    } catch { /* the original error wins */ }
    try { await cleanupState(state) } catch { /* the original error wins */ }
    throw error
  }
}

async function commandDoctor(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const checks = {}
  if (!existsSync(state.runtimeRoot)) fail('Run runtime directory is missing')
  if (!existsSync(state.workspaceDir)) fail('Run workspace is missing')
  if (!state.runtimeRoot.startsWith(path.join(TMP_BASE, 'pstack-verify-'))) {
    fail(`Run runtime is not a disposable pstack-verify directory: ${state.runtimeRoot}`)
  }
  checks.runtime = state.runtimeRoot
  if (!isAlive(state.dshPid)) fail('DSH Web process from this run is not alive')
  checks.dshProcess = state.dshPid
  if (!isAlive(state.chromePid)) fail('Chrome process from this run is not alive')
  checks.chromeProcess = state.chromePid

  const launcher = resolveLauncher()
  const currentDshVersion = getDshVersion(launcher, { HOME: state.home, DSH_HOME: state.dshHome })
  if (currentDshVersion !== state.dshVersion) {
    fail(`DSH version changed after launch: state=${state.dshVersion}, current=${currentDshVersion}`)
  }
  checks.dshVersion = currentDshVersion
  if (currentDshVersion !== VERIFIED_DSH_VERSION) {
    fail(`This verification map is proved on DSH ${VERIFIED_DSH_VERSION}; this shell has ${currentDshVersion}. Recheck the map before you drive it.`)
  }

  const packageJson = readPackageJson()
  if (packageJson.version !== state.pluginVersion) fail('Plugin package version changed after launch. Start a new run.')
  if (!sameHashes(pluginHashes(), state.hashes)) fail('Plugin source changed after launch. Start a new run.')
  checks.pluginVersion = packageJson.version
  checks.sourceHashes = 'unchanged'

  const dir = profileDir(state)
  const profilePackage = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
  const bundles = profilePackage?.dsh?.profile?.bundles ?? []
  if (!bundles.includes(PLUGIN_NAME)) fail(`Profile bundle list is missing ${PLUGIN_NAME}`)
  const linked = path.join(dir, 'node_modules', '@tanyun', 'pstack-dsh')
  if (!existsSync(linked) || realpathSync(linked) !== REPO) {
    fail(`Profile plugin link does not point at this repository (${linked})`)
  }
  checks.profileBundle = PLUGIN_NAME
  checks.pluginLink = REPO

  const patchText = await readFile(path.join(dir, 'cordis.patch.yml'), 'utf8')
  if (!patchText.includes('documentsDirectory:') || !patchText.includes(JSON.stringify(state.documentsDir).slice(1, -1))) {
    fail('Profile patch does not point workspace-controller.documentsDirectory at this run')
  }
  checks.documentsDirectory = state.documentsDir

  const targets = await fetchJson(`http://127.0.0.1:${state.chromePort}/json/list`)
  const target = targets.find(candidate => candidate.id === state.chromeTargetId && candidate.type === 'page')
  if (target === undefined) fail('Chrome page target from this run is missing')
  if (new URL(target.url).origin !== state.origin) fail('Chrome page target is not on this run origin')
  const page = await connectPage(state, { setViewport: false })
  let pageState
  try {
    pageState = await evaluate(page, `(async () => {
      const response = await fetch(new URL('/', location.origin).href, { cache: 'no-store', credentials: 'same-origin' });
      const html = await response.text();
      const api = await fetch('/pstack/api/models?scope=user', { cache: 'no-store', credentials: 'same-origin' });
      const body = await api.json();
      return {
        title: document.title,
        origin: location.origin,
        authStatus: response.status,
        authShell: html.includes('DeepSeek Harness'),
        apiStatus: api.status,
        apiScope: body?.scope ?? null,
        apiPath: body?.path ?? null,
      };
    })()`)
  } finally {
    page.close()
  }
  if (!pageState.title.includes('DeepSeek Harness') || pageState.origin !== state.origin) {
    fail('DSH Web page is not on the expected run origin')
  }
  if (pageState.authStatus !== 200 || !pageState.authShell) {
    fail('The existing browser session is not authenticated to this run')
  }
  if (pageState.apiStatus !== 200 || pageState.apiScope !== 'user') {
    fail('The pstack models API did not answer from this run')
  }
  const expectedUserFile = path.join(state.home, '.dsh', 'pstack-models.json')
  if (pageState.apiPath !== expectedUserFile) {
    fail(`The pstack models API points at ${pageState.apiPath}, not the run-local ${expectedUserFile}`)
  }
  checks.browserAuth = 'GET / returns 200'
  checks.modelsApi = 'GET /pstack/api/models?scope=user returns 200'
  checks.userFile = expectedUserFile

  console.log(JSON.stringify({ ok: true, runId, checks }))
}

async function commandCleanup(flags) {
  const runId = await resolveRunId(flags)
  const paths = runPaths(runId)
  let state = null
  try { state = await loadState(runId) } catch { /* already cleaned */ }
  if (state === null) {
    if (existsSync(paths.runtimeRoot)) {
      fail(`Runtime exists without state for ${runId}; inspect ${paths.runtimeRoot} before removing it.`)
    }
    if (!existsSync(paths.evidenceDir)) fail(`No evidence directory exists for ${runId}`)
    console.log(JSON.stringify({
      ok: true,
      runId,
      alreadyClean: true,
      evidenceDir: paths.evidenceDir,
      evidenceFiles: await listEvidenceFiles(paths.evidenceDir),
    }))
    return
  }
  const stopped = await cleanupState(state)
  if (!existsSync(state.evidenceDir)) fail('Cleanup removed the evidence directory')
  console.log(JSON.stringify({
    ok: true,
    runId,
    stopped,
    runtimeRemoved: stopped.runtimeRemoved,
    evidenceDir: state.evidenceDir,
    evidenceFiles: await listEvidenceFiles(state.evidenceDir),
  }))
}

async function commandSnapshot(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const name = assertEvidenceName(flag(flags.name))
  const page = await connectPage(state)
  try {
    console.log(JSON.stringify({ ok: true, runId, ...(await captureSnapshot(page, state, name)) }))
  } finally {
    page.close()
  }
}

async function commandScreenshot(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const name = assertEvidenceName(flag(flags.name))
  const page = await connectPage(state)
  try {
    console.log(JSON.stringify({ ok: true, runId, ...(await captureScreenshot(page, state, name)) }))
  } finally {
    page.close()
  }
}

async function commandClick(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const role = flag(flags.role)
  const name = flag(flags.name)
  const nameContains = flag(flags['name-contains'])
  if (name === undefined && nameContains === undefined) fail('click requires --name or --name-contains')
  const page = await connectPage(state)
  try {
    await clickAx(page, { role, name, nameContains })
    console.log(JSON.stringify({ ok: true, runId, role: role ?? null, name: name ?? null, nameContains: nameContains ?? null }))
  } finally {
    page.close()
  }
}

async function commandFill(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const role = flag(flags.role, 'textbox')
  const name = flag(flags.name)
  const value = flag(flags.value)
  if (name === undefined) fail('fill requires --name <name>')
  if (value === undefined) fail('fill requires --value <text>')
  const page = await connectPage(state)
  try {
    await fillAx(page, { role, name }, value)
    console.log(JSON.stringify({ ok: true, runId, role, name, value }))
  } finally {
    page.close()
  }
}

async function commandSelect(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const role = flag(flags.role, 'combobox')
  const name = flag(flags.name)
  const value = flag(flags.value)
  if (name === undefined) fail('select requires --name <name>')
  if (value === undefined) fail('select requires --value <value>')
  const page = await connectPage(state)
  try {
    const result = await selectOption(page, { role, name }, value)
    console.log(JSON.stringify({ ok: true, runId, role, name, ...result }))
  } finally {
    page.close()
  }
}

async function commandSend(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const text = flag(flags.text)
  if (text === undefined) fail('send requires --text <text>')
  const page = await connectPage(state)
  try {
    await waitForComposer(page)
    const focused = await evaluate(page, `(() => {
      const element = document.querySelector('[contenteditable="true"]');
      if (!element) return false;
      element.focus();
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    })()`)
    if (!focused) fail('The DSH composer is missing')
    await page.send('Input.insertText', { text })
    await delay(200)
    const typed = await evaluate(page, `document.querySelector('[contenteditable="true"]')?.innerText ?? ''`)
    if (!typed.includes(text)) fail(`The composer did not take the full text (got ${JSON.stringify(typed)})`)
    await clickAx(page, { role: 'button', name: 'Send message' })
    await waitUntil(async () => await evaluate(page, `(() => {
      const element = document.querySelector('[contenteditable="true"]');
      return element !== null && element.innerText.trim() === '';
    })()`), { timeout: 10000, label: 'the sent composer to clear' })
    console.log(JSON.stringify({ ok: true, runId, sent: text }))
  } finally {
    page.close()
  }
}

async function commandPress(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const key = flag(flags.key)
  if (key === undefined) fail('press requires --key <key>')
  const page = await connectPage(state)
  try {
    await pressKey(page, key)
    console.log(JSON.stringify({ ok: true, runId, key }))
  } finally {
    page.close()
  }
}

async function commandExpectText(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const text = flag(flags.text)
  if (text === undefined) fail('expect-text requires --text <text>')
  const present = !hasFlag(flags.not)
  const page = await connectPage(state)
  try {
    await waitForText(page, text, present, { timeout: Number(flag(flags.timeout, 10000)) })
    console.log(JSON.stringify({ ok: true, runId, present, text }))
  } finally {
    page.close()
  }
}

async function commandExpectAria(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const role = flag(flags.role)
  const name = flag(flags.name)
  const nameContains = flag(flags['name-contains'])
  if (name === undefined && nameContains === undefined) fail('expect-aria requires --name or --name-contains')
  const present = !hasFlag(flags.not)
  const page = await connectPage(state)
  try {
    await waitForAria(page, { role, name, nameContains }, present, { timeout: Number(flag(flags.timeout, 10000)) })
    console.log(JSON.stringify({ ok: true, runId, role: role ?? null, name: name ?? null, nameContains: nameContains ?? null, present }))
  } finally {
    page.close()
  }
}

async function commandExpectValue(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  const role = flag(flags.role, 'combobox')
  const name = flag(flags.name)
  const value = flag(flags.value)
  if (name === undefined) fail('expect-value requires --name <name>')
  if (value === undefined) fail('expect-value requires --value <value>')
  const page = await connectPage(state)
  try {
    await waitForValue(page, { role, name }, value, { timeout: Number(flag(flags.timeout, 10000)) })
    console.log(JSON.stringify({ ok: true, runId, role, name, value }))
  } finally {
    page.close()
  }
}

async function commandReload(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  await navigateAndPrepare(state, 'reload')
  console.log(JSON.stringify({ ok: true, runId, url: state.origin }))
}

async function commandInspect(flags) {
  const runId = await resolveRunId(flags)
  const state = await loadState(runId)
  console.log(JSON.stringify(await collectInspect(state), null, 2))
}

function printHelp() {
  console.log(`Usage:
  node .dsh/skills/verify-pstack/scripts/verify.mjs launch [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs doctor [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs snapshot --name <name> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs screenshot --name <name> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs click --role <role> (--name <name> | --name-contains <text>) [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs fill --role <role> --name <name> --value <text> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs select --role <role> --name <name> --value <label> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs send --text <text> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs press --key <key> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs expect-text --text <text> [--not] [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs expect-aria --role <role> (--name <name> | --name-contains <text>) [--not] [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs expect-value --role <role> --name <name> --value <value> [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs reload [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs inspect [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs cleanup [--run <id>]
  node .dsh/skills/verify-pstack/scripts/verify.mjs proof [--run <id>]

The helper resolves the latest run from .verify-artifacts/pstack/latest.
All browser commands use Chrome accessibility roles and visible names.
Run from the repository root. Use --run for every command in a multi-run session.`)
}


function treeSnapshot(root, excluded = new Set()) {
  const output = []
  const walk = dir => {
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (excluded.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      const rel = path.relative(root, full)
      let info
      try { info = lstatSync(full, { bigint: true }) } catch { continue }
      if (info.isDirectory()) {
        walk(full)
      } else if (info.isSymbolicLink()) {
        let target = ''
        try { target = readlinkSync(full) } catch { /* ignore */ }
        output.push(`${rel}|symlink|${target}|${info.mtimeNs.toString()}`)
      } else {
        output.push(`${rel}|file|${info.size.toString()}|${info.mtimeNs.toString()}`)
      }
    }
  }
  walk(root)
  output.sort()
  return output
}

async function readOnlySnapshot(state) {
  const repo = treeSnapshot(REPO, new Set(['.git', 'node_modules', '.pnpm-store', 'coverage', '.verify-artifacts']))
  const runtime = treeSnapshot(state.runtimeRoot, new Set(['chrome', 'logs']))
  return { repo, runtime }
}

function snapshotDifferences(before, after) {
  const changed = []
  const left = new Set([...before.repo.map(line => `repo:${line}`), ...before.runtime.map(line => `runtime:${line}`)])
  const right = new Set([...after.repo.map(line => `repo:${line}`), ...after.runtime.map(line => `runtime:${line}`)])
  for (const line of right) if (!left.has(line)) changed.push(`added ${line}`)
  for (const line of left) if (!right.has(line)) changed.push(`removed ${line}`)
  return changed
}

function modeCommands(inspect) {
  const all = []
  for (const session of inspect.sessions) {
    for (const command of session.commands) {
      if (command.name === 'pstack-mode') all.push({ ...command, sessionId: session.sessionId })
    }
  }
  return all.sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0))
}

function includesAll(text, literals) {
  return typeof text === 'string' && literals.every(literal => text.includes(literal))
}

async function commandProof(flags) {
  const runId = assertRunId(flag(flags.run) ?? makeRunId('proof'))
  const paths = runPaths(runId)
  const evidenceDir = paths.evidenceDir
  const summaryPath = path.join(evidenceDir, 'proof-summary.json')
  await mkdir(evidenceDir, { recursive: true })
  const summary = {
    ok: false,
    runId,
    startedAt: now(),
    completedAt: null,
    repo: REPO,
    evidenceDir,
    actions: [],
    checks: [],
    cleanup: null,
  }
  const ambientNames = ['DSH_HOME', 'DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_WEB_URL', 'DSH_SHELL', 'PSTACK_DSH_ROUTES', 'HOME']
  summary.ambientAtStart = Object.fromEntries(ambientNames.map(name => [name, process.env[name] ?? null]))
  const routesConflict = path.join(evidenceDir, 'ambient-routes.json')
  await writeFile(routesConflict, `${JSON.stringify({
    version: 2,
    activeProfile: 'ambient-should-not-appear',
    profiles: {
      'ambient-should-not-appear': {
        routes: {
          'feature, refactoring': { provider: 'ambient-should-not-appear', model: 'ambient-should-not-appear' },
        },
      },
    },
  }, null, 2)}\n`)
  summary.pstackRoutesConflict = {
    value: routesConflict,
    injectedIntoLaunchEnvironment: true,
    note: 'Launch must scrub this variable from the DSH child environment.',
  }

  let failure = null
  let state = null
  const run = (label, args, options = {}) => {
    const fullArgs = [args[0], '--run', runId, ...args.slice(1)]
    const result = spawnSync(process.execPath, [SELF, ...fullArgs], {
      cwd: REPO,
      env: options.env ?? process.env,
      encoding: 'utf8',
      timeout: options.timeout ?? 180000,
      maxBuffer: 100 * 1024 * 1024,
    })
    const record = {
      label,
      command: `node ${path.relative(REPO, SELF)} ${fullArgs.map(part => JSON.stringify(part)).join(' ')}`,
      exitCode: result.status,
    }
    summary.actions.push(record)
    if (result.status !== 0) {
      record.stderr = result.stderr?.slice(-6000)
      record.stdout = result.stdout?.slice(-3000)
      throw new Error(`${label} failed (exit ${result.status})\n${record.stderr ?? ''}`)
    }
    return result.stdout.trim()
  }
  const check = (name, detail = null) => {
    summary.checks.push({ name, ok: true, ...(detail === null ? {} : { detail }) })
  }
  const saveEvidence = async (name, value) => {
    await writeFile(path.join(evidenceDir, name), `${JSON.stringify(value, null, 2)}\n`)
  }
  const peekInspect = () => {
    const result = spawnSync(process.execPath, [SELF, 'inspect', '--run', runId], {
      cwd: REPO,
      env: process.env,
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 100 * 1024 * 1024,
    })
    if (result.status !== 0) throw new Error(`inspect failed: ${result.stderr?.slice(-2000)}`)
    return JSON.parse(result.stdout)
  }
  const waitForInspect = async (predicate, label, timeout = 15000) => {
    return await waitUntil(() => {
      const inspect = peekInspect()
      return predicate(inspect) ? inspect : null
    }, { timeout, label })
  }
  const inspect = () => JSON.parse(run('inspect', ['inspect']))

  try {
    run('launch', ['launch'], {
      timeout: 300000,
      env: { ...process.env, PSTACK_DSH_ROUTES: routesConflict },
    })
    state = await loadState(runId)
    summary.dshVersion = state.dshVersion
    summary.pluginVersion = state.pluginVersion
    summary.origin = state.origin
    summary.workspaceDir = state.workspaceDir
    summary.runtimeRoot = state.runtimeRoot
    summary.repoCheck = state.check
    check('repository tests and check-skills pass in the isolated environment', state.check)

    const ambient = summary.ambientAtStart
    const isolatedRoot = state.runtimeRoot.startsWith(path.join(TMP_BASE, 'pstack-verify-'))
    const ambientDshHomeIgnored = ambient.DSH_HOME === null || ambient.DSH_HOME !== state.dshHome
    const ambientHomeIgnored = ambient.HOME === null || ambient.HOME !== state.home
    let ambientWebUrlIgnored = true
    if (ambient.DSH_WEB_URL !== null) {
      try { ambientWebUrlIgnored = new URL(ambient.DSH_WEB_URL).origin !== state.origin } catch { /* ignore malformed */ }
    }
    summary.ambientIsolation = {
      ok: isolatedRoot && ambientDshHomeIgnored && ambientHomeIgnored && ambientWebUrlIgnored,
      isolatedRoot,
      ambientDshHomeIgnored,
      ambientHomeIgnored,
      ambientWebUrlIgnored,
      selectedRuntimeRoot: state.runtimeRoot,
      selectedOrigin: state.origin,
    }
    if (!summary.ambientIsolation.ok) fail(`Ambient DSH variables changed the target instance: ${JSON.stringify(summary.ambientIsolation)}`)
    check('ambient DSH variables do not select the target', summary.ambientIsolation)

    const link = path.join(state.runtimeRoot, 'verify-helper-link')
    await symlink(SELF, link)
    const linkRun = spawnSync(link, ['--help'], { cwd: REPO, env: process.env, encoding: 'utf8', timeout: 30000 })
    if (linkRun.status !== 0 || !linkRun.stdout.includes('Usage:')) {
      fail(`Direct execution through a symlink failed: ${(linkRun.stderr || '').slice(-1000)}`)
    }
    if (!readFileSync(SELF, 'utf8').startsWith('#!/usr/bin/env node')) fail('Helper lacks the /usr/bin/env node shebang')
    if ((statSync(SELF).mode & 0o111) === 0) fail('Helper is not executable')
    check('helper has +x, a valid shebang, and runs through a symlink')

    run('expect baseline composer', ['expect-aria', '--role', 'textbox', '--name-contains', 'Describe what you want to build'])
    run('expect no ambient environment notice', ['expect-text', '--text', 'PSTACK_DSH_ROUTES wins over both files:', '--not'])
    check('launch starts from an empty, usable compose baseline with no ambient route override')

    const beforeDoctor = await readOnlySnapshot(state)
    const doctorOutput = JSON.parse(run('doctor', ['doctor']))
    const afterDoctor = await readOnlySnapshot(state)
    const changed = snapshotDifferences(beforeDoctor, afterDoctor)
    if (changed.length !== 0) {
      summary.doctorReadOnly = { ok: false, changed }
      fail(`Doctor changed repository or runtime state:\n${changed.slice(0, 40).join('\n')}`)
    }
    summary.doctorReadOnly = {
      ok: true,
      repoEntries: beforeDoctor.repo.length,
      runtimeEntries: beforeDoctor.runtime.length,
      changed: [],
      excluded: ['repo: .git, node_modules, .pnpm-store, coverage, .verify-artifacts', 'runtime: chrome, logs'],
    }
    check('doctor is read-only', summary.doctorReadOnly)
    check('doctor confirms the isolated profile, version, auth, and models API', doctorOutput.checks)

    run('open Plugins', ['click', '--role', 'button', '--name', 'Plugins'])
    run('open pstack details', ['click', '--role', 'button', '--name', 'View pstack'])
    run('open pstack Configure', ['click', '--role', 'button', '--name', 'Configure pstack'])
    run('snapshot configure baseline', ['snapshot', '--name', '01-configure-baseline'])
    run('screenshot configure baseline', ['screenshot', '--name', '01-configure-baseline'])
    run('expect empty baseline', ['expect-text', '--text', 'No profile is active'])
    let inspectNow = inspect()
    if (inspectNow.userFile.exists || inspectNow.projectFile.exists) fail('The fresh run already has a pstack route file')
    if (inspectNow.userFile.path !== path.join(state.home, '.dsh', 'pstack-models.json')) fail('User scope path is not run-local')
    if (inspectNow.projectFile.path !== path.join(state.workspaceDir, ROUTE_FILE)) fail('Project scope path is not run-local')
    check('Configure opens on the run-local empty user file', {
      userFile: inspectNow.userFile.path,
      projectFile: inspectNow.projectFile.path,
    })

    run('name user profile', ['fill', '--role', 'textbox', '--name', 'Profile name', '--value', 'verify-user'])
    run('create user profile', ['click', '--role', 'button', '--name', 'New'])
    run('open user custom route', ['click', '--role', 'button', '--name', 'feature, refactoring: Custom'])
    run('select user provider', ['select', '--role', 'combobox', '--name', 'feature, refactoring: Provider', '--value', 'DeepSeek API'])
    run('select user model', ['select', '--role', 'combobox', '--name', 'feature, refactoring: Model', '--value', 'deepseek-flash'])
    run('check default effort', ['expect-value', '--role', 'combobox', '--name', 'feature, refactoring: Effort', '--value', 'high'])
    run('save user profile', ['click', '--role', 'button', '--name', 'Save'])
    run('expect user saved', ['expect-text', '--text', 'Saved.'])
    run('snapshot user saved', ['snapshot', '--name', '02-user-saved'])
    run('screenshot user saved', ['screenshot', '--name', '02-user-saved'])
    inspectNow = inspect()
    const userRoute = inspectNow.userFile.config?.profiles?.['verify-user']?.routes?.['feature, refactoring']
    if (inspectNow.userFile.config?.activeProfile !== 'verify-user') fail('User save did not set activeProfile verify-user')
    if (userRoute?.provider !== 'deepseek-official' || userRoute?.model !== 'deepseek-flash' || userRoute?.reasoning_effort !== 'high') {
      fail(`Unexpected user route after save: ${JSON.stringify(userRoute)}`)
    }
    if (!inspectNow.userFile.text?.includes('"version": 2')) fail('User save did not write version 2')
    await saveEvidence('state-after-user-save.json', {
      userFile: inspectNow.userFile,
      projectFile: inspectNow.projectFile,
    })
    check('user profile save writes the version 2 route file', {
      path: inspectNow.userFile.path,
      activeProfile: inspectNow.userFile.config.activeProfile,
      route: userRoute,
    })

    run('switch to project scope', ['click', '--role', 'button', '--name', 'Project'])
    run('expect project empty baseline', ['expect-text', '--text', 'No profile is active'])
    run('snapshot project baseline', ['snapshot', '--name', '03-project-baseline'])
    run('screenshot project baseline', ['screenshot', '--name', '03-project-baseline'])
    inspectNow = inspect()
    if (inspectNow.projectFile.exists) fail('Project route file exists before the project save')
    check('project scope starts on a separate empty route file', { path: inspectNow.projectFile.path })

    run('name project profile', ['fill', '--role', 'textbox', '--name', 'Profile name', '--value', 'verify-project'])
    run('create project profile', ['click', '--role', 'button', '--name', 'New'])
    run('open project custom route', ['click', '--role', 'button', '--name', 'bug-fix: Custom'])
    run('select project provider', ['select', '--role', 'combobox', '--name', 'bug-fix: Provider', '--value', 'DeepSeek API'])
    run('select project model', ['select', '--role', 'combobox', '--name', 'bug-fix: Model', '--value', 'deepseek-flash'])
    run('save project profile', ['click', '--role', 'button', '--name', 'Save'])
    run('expect project saved', ['expect-text', '--text', 'Saved.'])
    run('snapshot project saved', ['snapshot', '--name', '04-project-saved'])
    run('screenshot project saved', ['screenshot', '--name', '04-project-saved'])
    inspectNow = inspect()
    const projectRoute = inspectNow.projectFile.config?.profiles?.['verify-project']?.routes?.['bug-fix']
    if (inspectNow.projectFile.config?.activeProfile !== 'verify-project') fail('Project save did not set activeProfile verify-project')
    if (projectRoute?.provider !== 'deepseek-official' || projectRoute?.model !== 'deepseek-flash' || projectRoute?.reasoning_effort !== 'high') {
      fail(`Unexpected project route after save: ${JSON.stringify(projectRoute)}`)
    }
    if (inspectNow.userFile.config?.activeProfile !== 'verify-user') fail('Project save changed the user file')
    await saveEvidence('state-after-project-save.json', {
      userFile: inspectNow.userFile,
      projectFile: inspectNow.projectFile,
    })
    check('project scope save writes a second route file and leaves the user file intact', {
      path: inspectNow.projectFile.path,
      activeProfile: inspectNow.projectFile.config.activeProfile,
      route: projectRoute,
    })

    run('switch back to user scope', ['click', '--role', 'button', '--name', 'User'])
    run('expect user profile after scope return', ['expect-aria', '--role', 'button', '--name-contains', 'verify-user'])
    run('expect shadow notice', ['expect-text', '--text', 'The project file wins for this project:'])
    run('snapshot user scope shadowed', ['snapshot', '--name', '05-user-scope-shadowed'])
    check('the user scope view reports that the project file shadows it')

    run('new session', ['click', '--role', 'button', '--name', 'New session'])
    run('expect home composer', ['expect-aria', '--role', 'textbox', '--name-contains', 'Describe what you want to build'])
    run('snapshot home', ['snapshot', '--name', '06-home'])
    check('a new session opens the composer again')

    let modeCount = 0
    const expectMode = async (label, input, kind, text) => {
      run(label, ['send', '--text', `/pstack-mode${input === '' ? '' : ` ${input}`}`])
      const next = await waitForInspect(current => {
        const commands = modeCommands(current)
        if (commands.length <= modeCount) return false
        const last = commands[commands.length - 1]
        return last.args.trim() === (input === '' ? '' : input) && last.kind === kind && last.text === text
      }, `${label} session evidence`, 15000)
      modeCount = modeCommands(next).length
      check(label, { kind, text })
    }

    await expectMode('pstack-mode status reports off', 'status', 'success', 'pstack mode is off for this session.')
    await expectMode('pstack-mode on reports success', 'on', 'success', 'pstack mode is on for this session. Every new turn starts with a short poteto-mode reminder. Run /pstack-mode off to stop it.')
    await expectMode('pstack-mode status reports on', 'status', 'success', 'pstack mode is on for this session.')
    await expectMode('pstack-mode rejects an unknown argument', 'bogus', 'error', 'Usage: /pstack-mode on | off | status')
    await expectMode('pstack-mode off reports success', 'off', 'success', 'pstack mode is off for this session.')
    await expectMode('pstack-mode status reports off again', 'status', 'success', 'pstack mode is off for this session.')
    await expectMode('pstack-mode on arms the next turn', 'on', 'success', 'pstack mode is on for this session. Every new turn starts with a short poteto-mode reminder. Run /pstack-mode off to stop it.')

    run('send bundled how skill', ['send', '--text', '/how what does this plugin do?'])
    const skillEvidence = await waitForInspect(current => {
      const skills = current.sessions.flatMap(session => session.skills)
      const reminders = current.sessions.flatMap(session => session.reminders)
      const errors = current.sessions.flatMap(session => session.errors)
      return skills.some(skill => skill.name === 'how')
        && reminders.length > 0
        && errors.some(error => error.code === 'MISSING_CREDENTIAL')
    }, 'the /how skill, sticky reminder, and credential failure', 20000)
    const howSkill = skillEvidence.sessions.flatMap(session => session.skills).find(skill => skill.name === 'how')
    const reminders = skillEvidence.sessions.flatMap(session => session.reminders)
    const errors = skillEvidence.sessions.flatMap(session => session.errors)
    if (!howSkill.hasHarnessHeader) fail('The loaded how skill has no pstack DSH header')
    if (!howSkill.hasRoleRoutes) fail('The loaded how skill has no role-route section')
    const projectPath = skillEvidence.projectFile.path
    const routeLiterals = [
      `From \`${projectPath}\`:
Active profile: \`verify-project\`.`,
      '- `bug-fix`: deepseek-official/deepseek-flash at effort high',
    ]
    if (!includesAll(howSkill.roleRoutes, routeLiterals)) fail(`The loaded how skill does not show the project route:\n${howSkill.roleRoutes}`)
    if (howSkill.roleRoutes.includes('verify-user') || howSkill.roleRoutes.includes('ambient-should-not-appear')) {
      fail('The loaded how skill used a shadowed or ambient route file')
    }
    if (reminders.length === 0) fail('No sticky reminder appeared in the session log')
    const reminder = reminders[reminders.length - 1]
    if (!includesAll(reminder.roleRoutes, routeLiterals)) fail(`The sticky reminder does not show the project route:\n${reminder.roleRoutes}`)
    if (reminder.roleRoutes.includes('verify-user') || reminder.roleRoutes.includes('ambient-should-not-appear')) {
      fail('The sticky reminder used a shadowed or ambient route file')
    }
    const credentialError = errors.find(error => error.code === 'MISSING_CREDENTIAL')
    summary.liveModel = {
      status: 'precondition-blocked',
      reason: credentialError.message,
      code: credentialError.code,
      note: 'The skill load and sticky reminder were recorded before the model request failed.',
    }
    check('the how skill loads with the pstack DSH header and the project role route', {
      name: howSkill.name,
      hasHarnessHeader: howSkill.hasHarnessHeader,
      roleRoutes: howSkill.roleRoutes,
    })
    check('the sticky reminder is injected on the first step of the turn', {
      seq: reminder.seq,
      roleRoutes: reminder.roleRoutes,
    })
    check('the live model reply is precondition-blocked by the missing provider credential', summary.liveModel)
    await saveEvidence('state-after-mode-and-skill.json', {
      modeCommands: modeCommands(skillEvidence).map(command => ({
        args: command.args,
        kind: command.kind,
        text: command.text,
      })),
      skills: skillEvidence.sessions.flatMap(session => session.skills).map(skill => ({
        name: skill.name,
        hasHarnessHeader: skill.hasHarnessHeader,
        hasRoleRoutes: skill.hasRoleRoutes,
        roleRoutes: skill.roleRoutes,
        text: skill.text,
      })),
      reminders: reminders.map(item => ({ seq: item.seq, roleRoutes: item.roleRoutes, text: item.text })),
      errors,
    })
    run('snapshot skill invocation', ['snapshot', '--name', '07-skill-invoked'])
    run('screenshot skill invocation', ['screenshot', '--name', '07-skill-invoked'])

    // Every turn while on adds one reminder; off stops it.
    const flatHow = current => current.sessions.flatMap(session => session.skills).filter(skill => skill.name === 'how')
    const flatCredential = current => current.sessions.flatMap(session => session.errors).filter(error => error.code === 'MISSING_CREDENTIAL')
    const flatReminders = current => current.sessions.flatMap(session => session.reminders)
    const remindersAfterFirstTurn = reminders.length
    run('send a second how turn while on', ['send', '--text', '/how what else does it do?'])
    const secondTurn = await waitForInspect(current => flatHow(current).length >= 2
      && flatCredential(current).length >= 2
      && flatReminders(current).length >= remindersAfterFirstTurn + 1, 'the second-turn reminder', 20000)
    if (flatReminders(secondTurn).length !== remindersAfterFirstTurn + 1) {
      fail(`Expected one more reminder on the second turn: ${flatReminders(secondTurn).length}`)
    }
    check('every turn while on adds one sticky reminder', { before: remindersAfterFirstTurn, after: flatReminders(secondTurn).length })

    await expectMode('pstack-mode off stops the reminder', 'off', 'success', 'pstack mode is off for this session.')
    const howBeforeOff = flatHow(secondTurn).length
    const credentialBeforeOff = flatCredential(secondTurn).length
    run('send a how turn after off', ['send', '--text', '/how once more?'])
    const afterOff = await waitForInspect(current => flatHow(current).length >= howBeforeOff + 1
      && flatCredential(current).length >= credentialBeforeOff + 1, 'the how skill after off', 20000)
    if (flatReminders(afterOff).length !== flatReminders(secondTurn).length) {
      fail(`A reminder appeared after pstack-mode off: ${flatReminders(afterOff).length}`)
    }
    check('no sticky reminder after pstack-mode off', { reminders: flatReminders(afterOff).length, howSkills: flatHow(afterOff).length })
    await saveEvidence('state-after-reminder-turns.json', {
      skills: flatHow(afterOff).map(skill => ({ seq: skill.seq, name: skill.name })),
      reminders: flatReminders(afterOff).map(item => ({ seq: item.seq })),
      errors: flatCredential(afterOff).map(error => ({ seq: error.seq, code: error.code })),
    })

    // Profile rename, duplicate, and delete on the wide Configure page. The page
    // opens on Project because the project file exists, so switch to User first.
    run('open Plugins for profile operations', ['click', '--role', 'button', '--name', 'Plugins'])
    run('open pstack details for profile operations', ['click', '--role', 'button', '--name', 'View pstack'])
    run('open pstack Configure for profile operations', ['click', '--role', 'button', '--name', 'Configure pstack'])
    run('switch to user scope for profile operations', ['click', '--role', 'button', '--name', 'User'])
    run('expect verify-user before rename', ['expect-aria', '--role', 'button', '--name', 'verify-user'])
    run('open inline rename', ['click', '--role', 'button', '--name', 'Rename'])
    run('expect inline rename prefilled', ['expect-value', '--role', 'textbox', '--name', 'Rename', '--value', 'verify-user'])
    run('type the new profile name', ['fill', '--role', 'textbox', '--name', 'Rename', '--value', 'verify-renamed'])
    run('confirm rename with Enter', ['press', '--key', 'Enter'])
    run('expect inline edit closed', ['expect-aria', '--role', 'textbox', '--name', 'Rename', '--not'])
    run('expect renamed card', ['expect-aria', '--role', 'button', '--name', 'verify-renamed'])
    run('expect old card gone', ['expect-aria', '--role', 'button', '--name', 'verify-user', '--not'])
    run('expect dirty draft after rename', ['expect-text', '--text', 'Unsaved changes'])
    run('snapshot user rename', ['snapshot', '--name', '08-user-rename'])
    run('open inline rename for cancel', ['click', '--role', 'button', '--name', 'Rename'])
    run('type a discarded name', ['fill', '--role', 'textbox', '--name', 'Rename', '--value', 'discarded'])
    run('cancel rename with Escape', ['press', '--key', 'Escape'])
    run('expect cancelled rename kept the name', ['expect-aria', '--role', 'button', '--name', 'verify-renamed'])
    run('expect discarded name absent', ['expect-aria', '--role', 'button', '--name', 'discarded', '--not'])
    run('name the duplicate', ['fill', '--role', 'textbox', '--name', 'Profile name', '--value', 'verify-copy'])
    run('duplicate the active profile', ['click', '--role', 'button', '--name', 'Duplicate'])
    run('expect duplicated card', ['expect-aria', '--role', 'button', '--name', 'verify-copy'])
    run('expect duplicate kept the model', ['expect-value', '--role', 'combobox', '--name', 'feature, refactoring: Model', '--value', 'deepseek-flash'])
    run('expect duplicate kept the effort', ['expect-value', '--role', 'combobox', '--name', 'feature, refactoring: Effort', '--value', 'high'])
    run('expect profile name field reset', ['expect-value', '--role', 'textbox', '--name', 'Profile name', '--value', 'profile'])
    run('snapshot user duplicate', ['snapshot', '--name', '09-user-duplicate'])
    run('open inline rename for a used name', ['click', '--role', 'button', '--name', 'Rename'])
    run('type a used name', ['fill', '--role', 'textbox', '--name', 'Rename', '--value', 'verify-renamed'])
    run('expect used-name issue', ['expect-text', '--text', 'That name is already used.'])
    run('press Enter on a used name', ['press', '--key', 'Enter'])
    run('expect used-name edit stays open', ['expect-value', '--role', 'textbox', '--name', 'Rename', '--value', 'verify-renamed'])
    run('escape the used-name edit', ['press', '--key', 'Escape'])
    run('expect duplicate still active', ['expect-aria', '--role', 'button', '--name', 'verify-copy'])
    run('name a temporary profile', ['fill', '--role', 'textbox', '--name', 'Profile name', '--value', 'verify-tmp'])
    run('open inline rename before New', ['click', '--role', 'button', '--name', 'Rename'])
    run('expect inline edit before New', ['expect-aria', '--role', 'textbox', '--name', 'Rename'])
    run('choose New during the inline edit', ['click', '--role', 'button', '--name', 'New'])
    run('expect New closed the inline edit', ['expect-aria', '--role', 'textbox', '--name', 'Rename', '--not'])
    run('expect temporary profile active', ['expect-aria', '--role', 'button', '--name', 'verify-tmp'])
    run('delete the temporary profile', ['click', '--role', 'button', '--name', 'Delete'])
    run('expect temporary profile gone', ['expect-aria', '--role', 'button', '--name', 'verify-tmp', '--not'])
    run('select the duplicate for delete', ['click', '--role', 'button', '--name', 'verify-copy'])
    run('delete the duplicate', ['click', '--role', 'button', '--name', 'Delete'])
    run('expect duplicate gone', ['expect-aria', '--role', 'button', '--name', 'verify-copy', '--not'])
    run('expect no active profile after delete', ['expect-text', '--text', 'No profile is active'])
    run('expect renamed profile remains', ['expect-aria', '--role', 'button', '--name', 'verify-renamed'])
    run('snapshot user delete', ['snapshot', '--name', '10-user-delete'])
    inspectNow = inspect()
    if (inspectNow.userFile.config?.activeProfile !== 'verify-user') fail('Profile operations changed the user file before Save')
    run('select the renamed profile', ['click', '--role', 'button', '--name', 'verify-renamed'])
    run('save profile operations', ['click', '--role', 'button', '--name', 'Save'])
    run('expect profile operations saved', ['expect-text', '--text', 'Saved.'])
    run('snapshot user resaved', ['snapshot', '--name', '11-user-resaved'])
    run('screenshot user resaved', ['screenshot', '--name', '11-user-resaved'])
    inspectNow = inspect()
    const renamedProfiles = Object.keys(inspectNow.userFile.config?.profiles ?? {})
    const renamedRoute = inspectNow.userFile.config?.profiles?.['verify-renamed']?.routes?.['feature, refactoring']
    if (inspectNow.userFile.config?.activeProfile !== 'verify-renamed') fail('Save did not keep verify-renamed active')
    if (renamedProfiles.length !== 1 || renamedProfiles[0] !== 'verify-renamed') fail(`Unexpected profiles after save: ${JSON.stringify(renamedProfiles)}`)
    if (renamedRoute?.provider !== 'deepseek-official' || renamedRoute?.model !== 'deepseek-flash' || renamedRoute?.reasoning_effort !== 'high') {
      fail(`Rename lost the route: ${JSON.stringify(renamedRoute)}`)
    }
    if (inspectNow.projectFile.config?.activeProfile !== 'verify-project') fail('Profile operations changed the project file')
    await saveEvidence('state-after-profile-ops.json', { userFile: inspectNow.userFile, projectFile: inspectNow.projectFile })
    check('rename, duplicate, and delete edit the draft; Save writes only the renamed profile', {
      activeProfile: inspectNow.userFile.config.activeProfile,
      profiles: renamedProfiles,
      route: renamedRoute,
    })
  } catch (error) {
    failure = error
  } finally {
    const cleanupResult = spawnSync(process.execPath, [SELF, 'cleanup', '--run', runId], {
      cwd: REPO,
      env: process.env,
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 50 * 1024 * 1024,
    })
    summary.actions.push({
      label: 'cleanup',
      command: `node ${path.relative(REPO, SELF)} cleanup --run ${JSON.stringify(runId)}`,
      exitCode: cleanupResult.status,
    })
    summary.cleanup = {
      ok: cleanupResult.status === 0,
      ...(cleanupResult.status === 0 ? {} : { stderr: cleanupResult.stderr?.slice(-4000) }),
    }
    summary.evidenceAfterCleanup = existsSync(evidenceDir)
    if (failure === null && !summary.cleanup.ok) {
      failure = new Error(`Cleanup failed. Read ${summaryPath}.`)
    }
    if (failure === null && !summary.evidenceAfterCleanup) {
      failure = new Error('Evidence did not survive cleanup.')
    }
    summary.completedAt = now()
    summary.ok = failure === null
    if (failure !== null) summary.error = failure instanceof Error ? failure.message : String(failure)
    summary.artifacts = await listEvidenceFiles(evidenceDir)
    await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)
    if (failure !== null) throw failure
  }

  console.log(JSON.stringify({
    ok: true,
    runId,
    evidenceDir,
    summaryPath,
    checks: summary.checks.length,
    artifacts: summary.artifacts.length,
  }))
}


async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const command = positional[0]
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    printHelp()
    return
  }
  switch (command) {
    case 'launch': await commandLaunch(flags); break
    case 'doctor': await commandDoctor(flags); break
    case 'snapshot': await commandSnapshot(flags); break
    case 'screenshot': await commandScreenshot(flags); break
    case 'click': await commandClick(flags); break
    case 'fill': await commandFill(flags); break
    case 'select': await commandSelect(flags); break
    case 'send': await commandSend(flags); break
    case 'press': await commandPress(flags); break
    case 'expect-text': await commandExpectText(flags); break
    case 'expect-aria': await commandExpectAria(flags); break
    case 'expect-value': await commandExpectValue(flags); break
    case 'reload': await commandReload(flags); break
    case 'inspect': await commandInspect(flags); break
    case 'cleanup': await commandCleanup(flags); break
    case 'proof': await commandProof(flags); break
    default: fail(`Unknown command: ${command}\nRun with --help to see commands.`)
  }
}

main().catch(error => {
  console.error(error?.stack ?? String(error))
  process.exitCode = 1
})
