import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { withEnv } from './helpers/env.js'

function harness() {
  process.env.PSTACK_DSH_ROUTES = '/nonexistent/pstack-routes.json'
  const state = { provider: undefined, commands: {}, preStep: undefined }
  const ctx = {
    skills: { registerProvider(create) { state.provider = create({}) } },
    inject(_deps, callback) { callback(ctx) },
    commands: { register(definition) { state.commands[definition.name] = definition } },
    on(event, listener) { if (event === 'agent/pre-step') state.preStep = listener },
    logger: { warn() {} },
  }
  apply(ctx)
  return state
}

function agentWith(events) {
  return {
    session: {
      seq: events.length,
      eventAt(seq) { return events[seq] },
      readEvents: async () => events,
    },
  }
}

const run = args => ({ type: 'command/run', data: { name: 'pstack-mode', args } })
const next = messages => async () => ({ kind: 'enter', messages })

test('apply registers the provider and the pstack-mode command', async t => {
  const { provider, commands } = harness()
  const command = commands['pstack-mode']
  const list = await provider.list()
  assert.equal(list.length, 61)
  const definition = await provider.get(list.find(skill => skill.name === 'poteto-mode'))
  assert.match(definition.content, /pstack on DeepSeek Harness/)
  assert.match(definition.content, /pstack role routes/)
  assert.equal(definition.resourceBase.kind, 'directory')
  assert.equal(command.name, 'pstack-mode')
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'))
  writeFileSync(join(workspace, '.dsh', 'pstack-models.json'), JSON.stringify({
    version: 1,
    access: 'workspace',
    routes: { 'swarm workers': { provider: 'ws', model: 'route', reasoning_effort: 'low' } },
  }))
  const previous = process.env.PSTACK_DSH_ROUTES
  delete process.env.PSTACK_DSH_ROUTES
  try {
    const scoped = await provider.get(list.find(skill => skill.name === 'poteto-mode'), { cwd: workspace })
    assert.match(scoped.content, /ws\/route at effort low/)
  } finally {
    if (previous !== undefined) process.env.PSTACK_DSH_ROUTES = previous
  }
  assert.equal(command.handler({ agent: agentWith([run('on')]), rawInput: 'status' }).text, 'pstack mode is on for this session.')
  assert.equal(command.handler({ agent: agentWith([]), rawInput: 'garbage' }).kind, 'error')
})

test('the role routes sit between the injected header and the skill body', async t => {
  const { provider } = harness()
  const list = await provider.list()
  const skill = list.find(candidate => candidate.name === 'poteto-mode')
  const definitions = [await provider.get(skill)]
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'))
  writeFileSync(join(workspace, '.dsh', 'pstack-models.json'), JSON.stringify({
    version: 1,
    routes: { 'swarm workers': { provider: 'ws', model: 'route', reasoning_effort: 'low' } },
  }))
  await withEnv({ PSTACK_DSH_ROUTES: undefined }, async () => {
    const scoped = await provider.get(skill, { cwd: workspace })
    assert.match(scoped.content, /ws\/route at effort low/)
    definitions.push(scoped)
  })
  for (const { content } of definitions) {
    const header = content.indexOf('pstack on DeepSeek Harness')
    const routes = content.indexOf('## pstack role routes')
    const body = content.indexOf('# Poteto mode')
    assert.notEqual(header, -1)
    assert.notEqual(routes, -1)
    assert.notEqual(body, -1)
    assert.ok(header < routes, 'routes render after the header')
    assert.ok(routes < body, 'routes render before the skill body')
  }
})

test('an active mode appends one reminder at the first step of a turn', async () => {
  const { preStep } = harness()
  const agent = agentWith([run('on')])
  const decision = await preStep({ agent, step: 1, signal: new AbortController().signal }, next([{ role: 'user' }]))
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[1].source.kind, 'pstack-mode')
  assert.match(decision.messages[1].content[0].text, /poteto-mode/)

  const later = await preStep({ agent, step: 2, signal: new AbortController().signal }, next([{ role: 'user' }]))
  assert.equal(later.messages.length, 1)
})

test('a lookup scoped to the calling agent renders that session profile', async t => {
  const { provider } = harness()
  const list = await provider.list()
  const skill = list.find(candidate => candidate.name === 'poteto-mode')
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => {
    rmSync(home, { recursive: true, force: true })
    rmSync(workspace, { recursive: true, force: true })
  })
  mkdirSync(join(workspace, '.dsh'))
  writeFileSync(join(workspace, '.dsh', 'pstack-models.json'), JSON.stringify({
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { budget: 'large', routes: { 'swarm workers': { provider: 'ws', model: 'big', reasoning_effort: 'high' } } },
      small: { budget: 'small', routes: { 'swarm workers': { provider: 'ws', model: 'tiny', reasoning_effort: 'low' } } },
    },
  }))
  let commandId = 0
  const command = (name, args, kind = 'success') => {
    commandId += 1
    return [
      { type: 'command/run', data: { commandId, name, args, source: { kind: 'user' } } },
      { type: 'command/done', data: { commandId, kind } },
    ]
  }
  const session = { readEvents: async () => [command('pstack-profile', ' small'), command('pstack-profile', ' huge', 'error')].flat() }
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const plain = await provider.get(skill, { cwd: workspace })
    assert.match(plain.content, /Active profile: `large`\./)
    assert.doesNotMatch(plain.content, /Chosen for this session/)
    const scoped = await provider.get(skill, { cwd: workspace, scope: { session } })
    assert.match(scoped.content, /Active profile: `small`\./)
    assert.match(scoped.content, /Chosen for this session only\. Other sessions use `large`\./)
    assert.match(scoped.content, /ws\/tiny at effort low/)
    assert.doesNotMatch(scoped.content, /ws\/big/)
    assert.doesNotMatch(scoped.content, /huge/)
    const noSession = await provider.get(skill, { cwd: workspace, scope: {} })
    assert.equal(noSession.content, plain.content)
  })
})

test('an inactive mode, a rejected step, or an already-loaded skill adds nothing', async () => {
  const { preStep } = harness()
  const off = agentWith([])
  const signal = new AbortController().signal
  assert.equal((await preStep({ agent: off, step: 1, signal }, next([{ role: 'user' }]))).messages.length, 1)

  const on = agentWith([run('on')])
  const rejected = await preStep({ agent: on, step: 1, signal }, async () => ({ kind: 'reject' }))
  assert.equal(rejected.kind, 'reject')

  const loaded = await preStep(
    { agent: on, step: 1, signal },
    next([{ role: 'user', content: [{ type: 'text', text: '<skill_content name="poteto-mode">x</skill_content>' }] }]),
  )
  assert.equal(loaded.messages.length, 1)
})

function callRoute(route, request) {
  return new Promise(resolve => {
    const req = {
      method: request.method,
      url: request.url,
      on(event, listener) {
        if (event === 'data' && request.body !== undefined) listener(Buffer.from(request.body))
        if (event === 'end') listener()
        return this
      },
      off() {
        return this
      },
    }
    const res = {
      status: undefined,
      headers: undefined,
      writeHead(status, headers) {
        this.status = status
        this.headers = headers
      },
      end(text) {
        resolve({ status: this.status, headers: this.headers, json: JSON.parse(text) })
      },
    }
    route.handler(req, res)
  })
}

function webHarness(overrides = {}) {
  const state = { routes: [], webDisposer: undefined }
  const webServer = {
    register(route) {
      state.routes.push(route)
      return () => {
        state.routes = state.routes.filter(entry => entry !== route)
      }
    },
  }
  apply({
    skills: { registerProvider() {} },
    inject(deps, callback) {
      const scoped = {}
      if (deps.includes('commands')) scoped.commands = { register() {} }
      if (deps.includes('webServer')) {
        scoped.webServer = webServer
        scoped.get = overrides.get ?? (() => undefined)
      }
      const result = callback(scoped)
      if (deps.includes('webServer')) {
        const previous = state.webDisposer
        state.webDisposer = () => {
          if (previous !== undefined) previous()
          if (typeof result === 'function') result()
        }
      }
      return result
    },
    commands: { register() {} },
    on() {},
    logger: { warn() {} },
  })
  return state
}

test('apply mounts the models settings API when a web server exists', async t => {
  const state = webHarness()
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const project = mkdtempSync(join(tmpdir(), 'pstack-api-workspace-'))
  t.after(() => {
    rmSync(home, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  })
  mkdirSync(join(project, '.dsh'))
  assert.equal(state.routes.length, 2)
  const route = state.routes.find(entry => entry.path === '/pstack/api/models')
  assert.ok(route)
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/pstack/api/models')
  assert.equal(typeof state.webDisposer, 'function')

  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const read = await callRoute(route, {
      method: 'GET',
      url: `/pstack/api/models?scope=project&project=${encodeURIComponent(project)}`,
    })
    assert.equal(read.status, 200)
    assert.equal(read.headers['content-type'], 'application/json')
    assert.equal(read.headers['cache-control'], 'no-store')
    assert.equal(read.json.scope, 'project')
    assert.equal(read.json.path, join(project, '.dsh', 'pstack-models.json'))
    assert.equal(read.json.exists, false)
    assert.equal(read.json.selectionEnabled, false)
    assert.deepEqual(read.json.routes, [])

    const config = {
      version: 2,
      activeProfile: 'default',
      profiles: { default: { routes: { 'swarm workers': 'inherit-parent' } } },
    }
    const write = await callRoute(route, {
      method: 'PUT',
      url: '/pstack/api/models',
      body: JSON.stringify({ scope: 'project', project, config }),
    })
    assert.equal(write.status, 200)
    assert.deepEqual(write.json.config, config)
    assert.ok(existsSync(join(project, '.dsh', 'pstack-models.json')))

    const after = await callRoute(route, {
      method: 'GET',
      url: `/pstack/api/models?scope=project&project=${encodeURIComponent(project)}`,
    })
    assert.equal(after.json.exists, true)
    assert.equal(after.json.sourceVersion, 2)
    assert.deepEqual(after.json.config, config)
  })

  state.webDisposer()
  assert.equal(state.routes.length, 0)
})

test('apply skips the models settings API when no web server exists', () => {
  const state = { webInjected: false, webResult: undefined }
  apply({
    skills: { registerProvider() {} },
    inject(deps, callback) {
      if (deps.includes('webServer')) {
        state.webInjected = true
        state.webResult = callback({ get: () => undefined })
        return state.webResult
      }
      return callback({ commands: { register() {} } })
    },
    commands: { register() {} },
    on() {},
    logger: { warn() {} },
  })
  assert.equal(state.webInjected, true)
  assert.equal(state.webResult, undefined)
})

test('apply mounts the session-options API beside the models API', async t => {
  const state = webHarness()
  const home = mkdtempSync(join(tmpdir(), 'pstack-options-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const route = state.routes.find(entry => entry.path === '/pstack/api/session-options')
  assert.ok(route)
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const read = await callRoute(route, { method: 'GET', url: '/pstack/api/session-options' })
    assert.equal(read.status, 200)
    assert.equal(read.headers['content-type'], 'application/json')
    assert.equal(read.headers['cache-control'], 'no-store')
    assert.equal(read.json.path, join(home, '.dsh', 'pstack-models.json'))
    assert.equal(read.json.exists, false)
    assert.equal(read.json.readable, false)
    assert.equal(read.json.error, null)
    assert.equal(read.json.activeProfile, null)
    assert.deepEqual(read.json.profiles, [])
    const rejected = await callRoute(route, { method: 'PUT', url: '/pstack/api/session-options' })
    assert.equal(rejected.status, 405)
    assert.equal(rejected.json.error.code, 'METHOD_NOT_ALLOWED')
  })
  state.webDisposer()
  assert.equal(state.routes.length, 0)
})

test('apply registers the pstack projection through optional sessionProjections and binds its cleanup', () => {
  let definition
  let disposed = 0
  let returned
  apply({
    skills: { registerProvider() {} },
    inject(deps, callback) {
      if (deps.includes('sessionProjections')) {
        returned = callback({
          sessionProjections: {
            register(value) {
              definition = value
              return () => { disposed += 1 }
            },
          },
        })
        return returned
      }
      if (deps.includes('commands')) return callback({ commands: { register() {} } })
      return undefined
    },
    commands: { register() {} },
    on() {},
    get() { return undefined },
    logger: { warn() {} },
  })
  assert.equal(definition.key, 'pstack')
  assert.equal(definition.stateVersion, 1)
  assert.deepEqual(definition.wire.view(definition.init()), { mode: 'off', pickedProfile: null })
  assert.equal(typeof returned, 'function')
  returned()
  assert.equal(disposed, 1)
})

test('the models API answers the session catalog from the agent registry', async t => {
  const agents = {
    get(id) {
      return id === 'session-1'
        ? { model: { current: () => ({ provider: 'p', model: 'session-model', reasoningEffort: 'high' }) } }
        : undefined
    },
  }
  const llm = {
    listProviders: () => [{ id: 'p', name: 'P' }],
    listModels: async () => [],
    resolveModelInfo: async (provider, model) => ({
      id: model,
      name: model,
      reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' },
    }),
  }
  const state = webHarness({ get: name => (name === 'agents' ? agents : name === 'llm' ? llm : undefined) })
  const home = mkdtempSync(join(tmpdir(), 'pstack-session-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const route = state.routes.find(entry => entry.path === '/pstack/api/models')
  assert.equal(route.path, '/pstack/api/models')

  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const session = await callRoute(route, {
      method: 'GET',
      url: '/pstack/api/models?scope=user&session=session-1',
    })
    assert.equal(session.status, 200)
    assert.equal(session.json.selectionEnabled, false)
    assert.deepEqual(
      session.json.routes.map(entry => `${entry.provider}/${entry.model}`),
      ['p/session-model'],
      'the catalog comes from the live session the page names, like list_subagent_models',
    )

    const gone = await callRoute(route, {
      method: 'GET',
      url: '/pstack/api/models?scope=user&session=session-gone',
    })
    assert.equal(gone.status, 200)
    assert.deepEqual(gone.json.routes, [], 'a session that is not live answers no session route')
  })
  state.webDisposer()
})
