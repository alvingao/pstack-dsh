import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { handleModelsApi } from '../lib/models-api.js'
import {
  INHERIT_PARENT,
  PANEL_ROLES,
  SEAT_LIMITS,
  activeRoutes,
  authorizedCatalog,
  parseConfig,
  readConfig,
  serializeConfig,
  validateConfig,
  writeConfig,
} from '../lib/models.js'

const ROUTE = { provider: 'p', model: 'm', reasoning_effort: 'high' }
const OTHER_ROUTE = { provider: 'p', model: 'm', reasoning_effort: 'low' }
const EMPTY_CONFIG = { version: 2, activeProfile: 'default', profiles: { default: { routes: {} } } }

function tempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix))
}

function writeTempFile(directory, text) {
  const path = join(directory, 'pstack-models.json')
  writeFileSync(path, text)
  return path
}

function v1Text(routes, budget) {
  return JSON.stringify({ version: 1, updatedAt: '2026-01-01T00:00:00.000Z', ...(budget === undefined ? {} : { budget }), routes })
}

function catalogFixture() {
  return {
    selectionEnabled: true,
    routes: [
      { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high', 'low'], defaultEffort: 'high' },
    ],
  }
}

test('version 1 parses into the default profile', t => {
  const directory = tempDir('pstack-v1-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = writeTempFile(directory, v1Text({ 'bug-fix': ROUTE, 'swarm workers': INHERIT_PARENT }, 'large'))
  const config = parseConfig(readFileSync(path, 'utf8'))
  assert.deepEqual(config, {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { budget: 'large', routes: { 'bug-fix': ROUTE, 'swarm workers': INHERIT_PARENT } } },
  })
  assert.equal(activeRoutes(config)['swarm workers'], INHERIT_PARENT)
  assert.equal(readConfig(path).sourceVersion, 1)
})

test('version 2 keeps profiles and names the active one', t => {
  const directory = tempDir('pstack-v2-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const text = JSON.stringify({
    version: 2,
    activeProfile: 'small',
    profiles: {
      large: { budget: 'large', routes: { 'bug-fix': ROUTE } },
      small: { budget: 'small', routes: { 'bug-fix': OTHER_ROUTE } },
    },
  })
  const path = writeTempFile(directory, text)
  const read = readConfig(path)
  assert.deepEqual(read.config, JSON.parse(text))
  assert.deepEqual(activeRoutes(read.config), { 'bug-fix': OTHER_ROUTE })
  assert.equal(read.sourceVersion, 2)
  assert.equal(read.error, null)
  assert.equal(read.readFailed, false)
})

test('a missing or unknown active profile leaves no active routes', () => {
  const missing = parseConfig('{"version":2,"profiles":{"small":{"routes":{"bug-fix":' + JSON.stringify(ROUTE) + '}}}}')
  assert.equal(activeRoutes(missing), undefined)
  const unknown = parseConfig('{"version":2,"activeProfile":"nope","profiles":{"small":{"routes":{}}}}')
  assert.equal(activeRoutes(unknown), undefined)
  const routesLess = parseConfig('{"version":2,"activeProfile":"small","profiles":{"small":{}}}')
  assert.deepEqual(activeRoutes(routesLess), {})
})

test('a profile named "undefined" stays inactive without activeProfile', () => {
  const config = parseConfig('{"version":2,"profiles":{"undefined":{"routes":{"bug-fix":' + JSON.stringify(ROUTE) + '}}}}')
  assert.equal(activeRoutes(config), undefined)
})

test('a prototype-chain profile name resolves no profile', () => {
  const proto = parseConfig('{"version":2,"activeProfile":"__proto__","profiles":{"large":{"routes":{}}}}')
  assert.equal(activeRoutes(proto), undefined)
  const constructor = parseConfig('{"version":2,"activeProfile":"constructor","profiles":{"large":{"routes":{}}}}')
  assert.equal(activeRoutes(constructor), undefined)
})

test('malformed files report an error and no config', t => {
  const directory = tempDir('pstack-bad-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const cases = [
    '{not json',
    '[]',
    '{}',
    '{"version":1,"budget":"large"}',
    '{"profiles":"x"}',
    '{"routes":5}',
    '{"profiles":{"a":"x"}}',
    '{"profiles":{"a":{"routes":[]}}}',
    '{"activeProfile":5,"profiles":{}}',
  ]
  for (const text of cases) {
    const path = writeTempFile(directory, text)
    const read = readConfig(path)
    assert.equal(read.exists, true, text)
    assert.equal(read.config, null, text)
    assert.equal(read.sourceVersion, null, text)
    assert.equal(read.readFailed, false, text)
    assert.match(read.error, /malformed pstack-models\.json/, text)
    assert.throws(() => parseConfig(text), /malformed pstack-models\.json/, text)
    rmSync(path)
  }
})

test('an absent file reads as absent', t => {
  const directory = tempDir('pstack-absent-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const read = readConfig(join(directory, 'pstack-models.json'))
  assert.deepEqual(read, { exists: false, config: null, sourceVersion: null, error: null, readFailed: false })
})

test('a file that cannot be read reports readFailed, unlike a malformed file', t => {
  const directory = tempDir('pstack-unreadable-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'pstack-models.json')
  mkdirSync(path)
  const unreadable = readConfig(path)
  assert.equal(unreadable.exists, true)
  assert.equal(unreadable.config, null)
  assert.equal(unreadable.readFailed, true)
  assert.match(unreadable.error, /^cannot read file:/)
  rmSync(path, { recursive: true })
  writeFileSync(path, '{not json')
  const malformed = readConfig(path)
  assert.equal(malformed.exists, true)
  assert.equal(malformed.config, null)
  assert.equal(malformed.readFailed, false)
  assert.match(malformed.error, /malformed pstack-models\.json/)
})

test('serializeConfig round-trips an empty config', () => {
  const text = serializeConfig(EMPTY_CONFIG)
  assert.ok(text.endsWith('\n'), 'trailing newline')
  assert.ok(!text.endsWith('\n\n'), 'one trailing newline')
  assert.ok(text.includes('"version": 2'), '2-space indent')
  assert.ok(!text.includes('updatedAt'), 'no updatedAt')
  assert.deepEqual(parseConfig(text), EMPTY_CONFIG)
})

test('serializeConfig orders keys per the writer contract', () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: {
        budget: 'large',
        routes: {
          'bug-fix': { reasoning_effort: 'high', model: 'm', provider: 'p' },
          'arena runners': [{ model: 'm', provider: 'p' }, INHERIT_PARENT],
        },
      },
    },
  }
  const text = serializeConfig(config)
  assert.ok(text.indexOf('"version"') < text.indexOf('"activeProfile"'), 'version first')
  assert.ok(text.indexOf('"activeProfile"') < text.indexOf('"profiles"'), 'activeProfile second')
  assert.ok(text.indexOf('"budget"') < text.indexOf('"routes"'), 'budget before routes')
  assert.ok(text.indexOf('"provider"') < text.indexOf('"model"'), 'provider first')
  assert.ok(text.indexOf('"model"') < text.indexOf('"reasoning_effort"'), 'model second')
  assert.deepEqual(JSON.parse(text), {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: {
        budget: 'large',
        routes: {
          'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' },
          'arena runners': [{ provider: 'p', model: 'm' }, 'inherit-parent'],
        },
      },
    },
  })
})

test('an active profile without a serializes as no activeProfile', () => {
  const text = serializeConfig({ version: 2, profiles: { small: { routes: {} } } })
  assert.ok(!text.includes('activeProfile'))
  assert.deepEqual(parseConfig(text), { version: 2, profiles: { small: { routes: {} } } })
})

test('writeConfig writes atomically and leaves a valid file', t => {
  const directory = tempDir('pstack-write-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'nested', '.dsh', 'pstack-models.json')
  const config = { version: 2, activeProfile: 'default', profiles: { default: { budget: 'large', routes: { 'bug-fix': ROUTE } } } }
  writeConfig(path, config)
  assert.ok(existsSync(path), 'the parent directory was created')
  const read = readConfig(path)
  assert.equal(read.error, null)
  assert.deepEqual(read.config, config)
  assert.deepEqual(readdirSync(dirname(path)), ['pstack-models.json'], 'no temp files remain')
  assert.ok(readFileSync(path, 'utf8').endsWith('\n'))
})

test('writeConfig updates an existing file and keeps its mode', t => {
  const directory = tempDir('pstack-write-mode-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = writeTempFile(directory, serializeConfig(EMPTY_CONFIG))
  chmodSync(path, 0o600)
  const config = { version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': ROUTE } } } }
  writeConfig(path, config)
  assert.deepEqual(readConfig(path).config, config, 'the existing file holds the new content')
  assert.equal(statSync(path).mode & 0o777, 0o600, 'the existing mode stays')
  assert.deepEqual(readdirSync(directory), ['pstack-models.json'], 'no temp files remain')
})

test('writeConfig follows a symlink and updates its real target', t => {
  const directory = tempDir('pstack-write-link-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const targetDirectory = join(directory, 'dotfiles')
  mkdirSync(targetDirectory)
  const target = join(targetDirectory, 'pstack-models.json')
  writeFileSync(target, v1Text({ 'bug-fix': INHERIT_PARENT }, 'small'), { mode: 0o600 })
  const linkDirectory = join(directory, 'home', '.dsh')
  mkdirSync(linkDirectory, { recursive: true })
  const link = join(linkDirectory, 'pstack-models.json')
  symlinkSync(relative(linkDirectory, target), link)
  const config = { version: 2, activeProfile: 'default', profiles: { default: { budget: 'large', routes: { 'bug-fix': ROUTE } } } }

  writeConfig(link, config)

  assert.ok(lstatSync(link).isSymbolicLink(), 'the link stays a symlink')
  assert.equal(readConfig(target).sourceVersion, 2, 'the real target holds the new content')
  assert.deepEqual(readConfig(target).config, config, 'the target is no longer stale')
  assert.equal(statSync(target).mode & 0o777, 0o600, 'the target mode stays')
  assert.deepEqual(readdirSync(linkDirectory), ['pstack-models.json'], 'the link directory keeps only the link')
  assert.deepEqual(readdirSync(targetDirectory), ['pstack-models.json'], 'no temp files remain')
})

test('validateConfig rejects an unauthorized route', () => {
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'bug-fix': { provider: 'p', model: 'm' } } } },
  }
  const catalog = [{ provider: 'p', model: 'other', efforts: ['high'] }]
  const errors = validateConfig(config, catalog)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].profile, 'default')
  assert.equal(errors[0].role, 'bug-fix')
  assert.match(errors[0].message, /not authorized/)
  assert.deepEqual(validateConfig(config, [{ provider: 'p', model: 'm', efforts: ['high'] }]), [])
})

test('validateConfig rejects a bad effort', () => {
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'nope' } } } },
  }
  const errors = validateConfig(config, catalogFixture().routes)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].profile, 'default')
  assert.equal(errors[0].role, 'bug-fix')
  assert.match(errors[0].message, /effort "nope"/)
})

test('validateConfig rejects an array on a single role', () => {
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'bug-fix': [ROUTE, OTHER_ROUTE] } } },
  }
  const errors = validateConfig(config, catalogFixture().routes)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].profile, 'default')
  assert.equal(errors[0].role, 'bug-fix')
  assert.match(errors[0].message, /one route, not an array/)
})

test('validateConfig rejects a panel over the cap', () => {
  const catalog = catalogFixture().routes
  const over = {
    version: 2,
    activeProfile: 'default',
    profiles: {
      default: { routes: { 'arena runners': [ROUTE, ROUTE, ROUTE, ROUTE], 'arena cross-judge pool': [ROUTE, ROUTE, ROUTE] } },
    },
  }
  const errors = validateConfig(over, catalog)
  assert.equal(errors.length, 2)
  assert.equal(errors[0].profile, 'default')
  assert.equal(errors[0].role, 'arena runners')
  assert.match(errors[0].message, new RegExp(`at most ${SEAT_LIMITS['arena runners']} routes`))
  assert.equal(errors[1].profile, 'default')
  assert.equal(errors[1].role, 'arena cross-judge pool')
  assert.match(errors[1].message, new RegExp(`at most ${SEAT_LIMITS['arena cross-judge pool']} routes`))

  const atCap = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'arena runners': [ROUTE, ROUTE, ROUTE], 'arena cross-judge pool': [ROUTE, ROUTE] } } },
  }
  assert.deepEqual(validateConfig(atCap, catalog), [])
})

test('validateConfig reports the offending panel seat', () => {
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'interrogate reviewers': [ROUTE, { provider: 'p', model: 'm', reasoning_effort: 'nope' }] } } },
  }
  const errors = validateConfig(config, catalogFixture().routes)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].profile, 'default')
  assert.equal(errors[0].role, 'interrogate reviewers')
  assert.equal(errors[0].seat, 2)
  assert.match(errors[0].message, /effort "nope"/)
})

test('validateConfig accepts inherit-parent and panel roles listed in the cap table', () => {
  assert.deepEqual(PANEL_ROLES.sort(), Object.keys(SEAT_LIMITS).sort())
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: {
      default: { routes: { 'bug-fix': INHERIT_PARENT, 'arena runners': ROUTE, 'arena cross-judge pool': [ROUTE] } },
    },
  }
  assert.deepEqual(validateConfig(config, catalogFixture().routes), [])
  const inheritedSeats = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'interrogate reviewers': [INHERIT_PARENT, ROUTE, INHERIT_PARENT] } } },
  }
  assert.deepEqual(validateConfig(inheritedSeats, catalogFixture().routes), [])
  const emptyPanel = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'arena runners': [] } } },
  }
  assert.match(validateConfig(emptyPanel, catalogFixture().routes)[0].message, /at least one route/)
})

test('validateConfig ignores unknown role keys and skips catalog checks without a catalog', () => {
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'custom role': 42, 'bug-fix': { provider: 'x', model: 'y' } } } },
  }
  assert.deepEqual(validateConfig(config), [])
  const noActiveProfile = { version: 2, profiles: { default: { routes: { 'bug-fix': 42 } } } }
  assert.equal(validateConfig(noActiveProfile, catalogFixture().routes)[0].role, 'bug-fix')
})

test('validateConfig checks every profile and rejects a blank profile name', () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': ROUTE } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'retired' } } },
      '': { routes: {} },
    },
  }
  const errors = validateConfig(config, catalogFixture().routes)
  assert.deepEqual(errors.map(error => [error.profile, error.role]), [['cheap', 'bug-fix'], ['', undefined]])
  assert.match(errors[0].message, /not authorized/)
  assert.match(errors[1].message, /blank/)
})

test('a reserved profile name survives a read and fails validation', () => {
  const text = '{"version":2,"profiles":{"__proto__":{"routes":{}},"a":{"routes":{}}}}'
  const config = parseConfig(text)
  assert.deepEqual(Object.keys(config.profiles), ['__proto__', 'a'])
  assert.deepEqual(Object.keys(parseConfig(serializeConfig(config)).profiles), ['__proto__', 'a'])
  const reserved = validateConfig(config).find(error => error.profile === '__proto__')
  assert.ok(reserved !== undefined, 'the reserved name is reported')
  assert.match(reserved.message, /reserved/)
  const three = {
    version: 2,
    profiles: Object.fromEntries([
      ['__proto__', { routes: {} }],
      ['constructor', { routes: {} }],
      ['prototype', { routes: {} }],
    ]),
  }
  assert.deepEqual(validateConfig(three).map(error => error.profile), ['__proto__', 'constructor', 'prototype'])
})

test('the /pstack-profile keywords are reserved profile names', () => {
  const config = parseConfig('{"version":2,"profiles":{"off":{"routes":{}},"status":{"routes":{}},"a":{"routes":{}}}}')
  assert.deepEqual(Object.keys(config.profiles), ['off', 'status', 'a'], 'a stored keyword profile still reads')
  assert.deepEqual(validateConfig(config), [
    { profile: 'off', message: 'the profile name is reserved' },
    { profile: 'status', message: 'the profile name is reserved' },
  ])
  const spaced = parseConfig('{"version":2,"profiles":{"profile 2":{"routes":{}}}}')
  assert.deepEqual(validateConfig(spaced), [], 'a name with spaces is valid')
})

test('authorizedCatalog reads the model-selection allowlist', async () => {
  const ctx = {
    get(name) {
      if (name === 'subagentModelSelection') {
        return { allowedRoutes: () => [{ provider: 'p', model: 'm' }] }
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: 'p', name: 'P' }, { id: 'q', name: 'Q' }],
          listModels: async provider => (provider === 'p' ? [{ id: 'm', name: 'M' }, { id: 'other', name: 'O' }] : []),
          resolveModelInfo: async (provider, model) => ({
            id: model,
            name: 'M',
            reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }], defaultEffort: 'high' },
          }),
        }
      }
      return undefined
    },
  }
  const catalog = await authorizedCatalog(ctx)
  assert.deepEqual(catalog, {
    selectionEnabled: true,
    routes: [
      { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high', 'low'], defaultEffort: 'high' },
    ],
  })
})

test('authorizedCatalog falls back to the agent default route', async () => {
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'p', model: 'm', reasoningEffort: 'high' }) }
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: 'p', name: 'P' }],
          listModels: async () => [{ id: 'unrelated', name: 'U' }],
          resolveModelInfo: async (provider, model) => ({
            id: model,
            name: 'M',
            reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' },
          }),
        }
      }
      return undefined
    },
  }
  const catalog = await authorizedCatalog(ctx)
  assert.equal(catalog.selectionEnabled, false)
  assert.deepEqual(catalog.routes, [
    { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high'], defaultEffort: 'high' },
  ])
})

test('authorizedCatalog answers an empty catalog without the llm service', async () => {
  assert.deepEqual(await authorizedCatalog({ get: () => undefined }), { selectionEnabled: false, routes: [] })
  assert.deepEqual(await authorizedCatalog({}), { selectionEnabled: false, routes: [] })
  assert.deepEqual(await authorizedCatalog(undefined), { selectionEnabled: false, routes: [] })
})

test('authorizedCatalog prefers the session route over the global default', async () => {
  const ctx = {
    get(name) {
      if (name === 'subagentModelSelection') return { allowedRoutes: () => undefined }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'p', model: 'global-default', reasoningEffort: 'high' }) }
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: 'p', name: 'P' }],
          listModels: async () => [],
          resolveModelInfo: async (provider, model) => ({
            id: model,
            name: model,
            reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }], defaultEffort: 'high' },
          }),
        }
      }
      return undefined
    },
  }
  const session = await authorizedCatalog(ctx, { sessionRoute: { provider: 'p', model: 'session-model' } })
  assert.equal(session.selectionEnabled, false)
  assert.deepEqual(
    session.routes.map(route => `${route.provider}/${route.model}`),
    ['p/session-model'],
    'the session route replaces the global default, as list_subagent_models would report it',
  )
  const fallback = await authorizedCatalog(ctx)
  assert.deepEqual(
    fallback.routes.map(route => `${route.provider}/${route.model}`),
    ['p/global-default'],
    'without a session route the agent default still answers',
  )
})

test('authorizedCatalog propagates a model-selection failure', async () => {
  const ctx = {
    get: name => name === 'subagentModelSelection'
      ? { allowedRoutes: () => { throw new Error('INVALID_MODEL_SELECTION_SETTINGS') } }
      : undefined,
  }
  await assert.rejects(authorizedCatalog(ctx), /INVALID_MODEL_SELECTION_SETTINGS/)
})

function makeDeps(overrides = {}) {
  const home = tempDir('pstack-api-home-')
  const state = { written: [] }
  const deps = {
    readConfig,
    writeConfig: (path, config) => {
      state.written.push({ path, config })
      writeConfig(path, config)
    },
    catalog: catalogFixture(),
    projects: [{ path: home, title: 'home' }],
    envOverride: null,
    projectFile: project => join(project, '.dsh', 'pstack-models.json'),
    userFile: () => join(home, '.dsh', 'pstack-models.json'),
    exists: path => existsSync(path),
    isDirectory: path => {
      try {
        return statSync(path).isDirectory()
      } catch {
        return false
      }
    },
    ...overrides,
  }
  return { deps, state, home }
}

function makeProject(routes) {
  const project = tempDir('pstack-api-project-')
  mkdirSync(join(project, '.dsh'))
  if (routes !== undefined) {
    writeFileSync(join(project, '.dsh', 'pstack-models.json'), v1Text(routes, 'large'))
  }
  return project
}

const clean = (t, ...directories) => t.after(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true })
})

const getUrl = (project, scope = 'project') =>
  `/pstack/api/models?scope=${scope}${project === undefined ? '' : `&project=${encodeURIComponent(project)}`}`

test('GET answers the full document for a project file', async t => {
  const { deps, home } = makeDeps()
  const project = makeProject({ 'bug-fix': ROUTE })
  clean(t, project, home)
  const { status, body } = await handleModelsApi({ method: 'GET', url: getUrl(project) }, deps)
  assert.equal(status, 200)
  assert.equal(body.scope, 'project')
  assert.equal(body.path, join(project, '.dsh', 'pstack-models.json'))
  assert.equal(body.exists, true)
  assert.equal(body.sourceVersion, 1)
  assert.equal(body.error, null)
  assert.equal(body.envOverride, null)
  assert.deepEqual(body.effective, { scope: 'project', path: body.path })
  assert.equal(body.shadowedBy, null)
  assert.deepEqual(body.projects, [{ path: home, title: 'home' }])
  assert.equal(body.selectionEnabled, true)
  assert.deepEqual(body.routes, catalogFixture().routes)
  assert.deepEqual(body.config, {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { budget: 'large', routes: { 'bug-fix': ROUTE } } },
  })
})

test('GET reports the effective user file and shadowing', async t => {
  const { deps, home } = makeDeps()
  const project = makeProject()
  clean(t, project, home)
  const projectFile = join(project, '.dsh', 'pstack-models.json')

  let response = await handleModelsApi({ method: 'GET', url: getUrl(project) }, deps)
  assert.equal(response.body.exists, false)
  assert.equal(response.body.config, null)
  assert.equal(response.body.sourceVersion, null)
  assert.deepEqual(response.body.effective, { scope: 'user', path: join(home, '.dsh', 'pstack-models.json') })

  writeFileSync(projectFile, v1Text({ 'bug-fix': ROUTE }))
  response = await handleModelsApi({ method: 'GET', url: getUrl(project, 'user') }, deps)
  assert.equal(response.body.scope, 'user')
  assert.equal(response.body.path, join(home, '.dsh', 'pstack-models.json'))
  assert.deepEqual(response.body.effective, { scope: 'project', path: projectFile })
  assert.equal(response.body.shadowedBy, projectFile)

  response = await handleModelsApi({ method: 'GET', url: '/pstack/api/models?scope=user' }, deps)
  assert.deepEqual(response.body.effective, { scope: 'user', path: join(home, '.dsh', 'pstack-models.json') })
  assert.equal(response.body.shadowedBy, null)
})

test('GET reports the env override as the effective file', async t => {
  const { deps, home } = makeDeps({ envOverride: '/tmp/pstack-override.json' })
  const project = makeProject({ 'bug-fix': ROUTE })
  clean(t, project, home)
  const { status, body } = await handleModelsApi({ method: 'GET', url: getUrl(project) }, deps)
  assert.equal(status, 200)
  assert.equal(body.envOverride, '/tmp/pstack-override.json')
  assert.deepEqual(body.effective, { scope: 'env', path: '/tmp/pstack-override.json' })
})

test('GET without a project answers the file that wins for the first project', async t => {
  const project = makeProject()
  const { deps, home } = makeDeps({ projects: [{ path: project, title: 'proj' }] })
  clean(t, project, home)

  const missing = await handleModelsApi({ method: 'GET', url: '/pstack/api/models?scope=user' }, deps)
  assert.deepEqual(
    missing.body.effective,
    { scope: 'user', path: join(home, '.dsh', 'pstack-models.json') },
    'a missing project file leaves the user file effective',
  )

  writeFileSync(join(project, '.dsh', 'pstack-models.json'), v1Text({ 'bug-fix': ROUTE }))
  const present = await handleModelsApi({ method: 'GET', url: '/pstack/api/models?scope=user' }, deps)
  assert.deepEqual(
    present.body.effective,
    { scope: 'project', path: join(project, '.dsh', 'pstack-models.json') },
    'the project file wins when it exists, so the page can open there',
  )
  assert.equal(present.body.shadowedBy, join(project, '.dsh', 'pstack-models.json'))
})

test('GET without a project answers the session cwd workspace', async t => {
  const first = makeProject({ 'bug-fix': ROUTE })
  const session = makeProject()
  const nested = join(session, 'packages', 'app')
  const { deps, home } = makeDeps({
    projects: [{ path: first, title: 'first' }, { path: session, title: 'session' }, { path: nested, title: 'nested' }],
  })
  clean(t, first, session, home)
  const cwdUrl = cwd => `/pstack/api/models?scope=user&cwd=${encodeURIComponent(cwd)}`

  let response = await handleModelsApi({ method: 'GET', url: cwdUrl(session) }, deps)
  assert.equal(response.body.openProject, session, 'the cwd workspace is open, not the first entry')
  assert.deepEqual(
    response.body.effective,
    { scope: 'user', path: join(home, '.dsh', 'pstack-models.json') },
    'the missing session workspace file leaves the user file effective',
  )
  assert.equal(response.body.shadowedBy, null)

  writeFileSync(join(session, '.dsh', 'pstack-models.json'), v1Text({ 'bug-fix': ROUTE }))
  response = await handleModelsApi({ method: 'GET', url: cwdUrl(session) }, deps)
  assert.deepEqual(
    response.body.effective,
    { scope: 'project', path: join(session, '.dsh', 'pstack-models.json') },
    'the session workspace file wins over the first entry file',
  )
  assert.equal(response.body.shadowedBy, join(session, '.dsh', 'pstack-models.json'))

  response = await handleModelsApi({ method: 'GET', url: cwdUrl(join(nested, 'src')) }, deps)
  assert.equal(response.body.openProject, nested, 'the deepest containing workspace wins')

  response = await handleModelsApi({ method: 'GET', url: cwdUrl(join(tmpdir(), 'pstack-unmatched-cwd')) }, deps)
  assert.equal(response.body.openProject, first, 'an unmatched cwd keeps the first registry entry')

  response = await handleModelsApi({ method: 'GET', url: '/pstack/api/models?scope=user' }, deps)
  assert.equal(response.body.openProject, first, 'no cwd keeps the first registry entry')
})

test('GET resolves the catalog through the named session', async t => {
  const { deps, home } = makeDeps({
    catalog: session => ({
      selectionEnabled: false,
      routes: session === 'session-1'
        ? [{ provider: 'p', providerName: 'P', model: 'session-model', modelName: 'S', efforts: ['high'], defaultEffort: 'high' }]
        : [],
    }),
  })
  const project = makeProject()
  clean(t, project, home)
  const withSession = await handleModelsApi(
    { method: 'GET', url: `/pstack/api/models?scope=user&session=session-1` },
    deps,
  )
  assert.equal(withSession.status, 200)
  assert.deepEqual(
    withSession.body.routes.map(route => `${route.provider}/${route.model}`),
    ['p/session-model'],
    'the named session feeds the catalog',
  )
  const withoutSession = await handleModelsApi({ method: 'GET', url: '/pstack/api/models?scope=user' }, deps)
  assert.equal(withoutSession.status, 200)
  assert.deepEqual(withoutSession.body.routes, [], 'no session keeps the plain catalog')
})

test('GET rejects a bad scope and bad projects', async t => {
  const { deps, home } = makeDeps()
  const project = makeProject()
  clean(t, project, home)
  const cases = [
    { url: '/pstack/api/models?scope=team', code: 'INVALID_SCOPE' },
    { url: '/pstack/api/models', code: 'INVALID_SCOPE' },
    { url: getUrl(undefined), code: 'INVALID_PROJECT' },
    { url: getUrl('relative/dir'), code: 'INVALID_PROJECT' },
    { url: getUrl(join(tmpdir(), 'pstack-no-such-directory')), code: 'INVALID_PROJECT' },
  ]
  for (const { url, code } of cases) {
    const { status, body } = await handleModelsApi({ method: 'GET', url }, deps)
    assert.equal(status, 400, url)
    assert.equal(body.error.code, code, url)
    assert.ok(body.error.message.length > 0, url)
  }
})

test('user scope serves and saves with a stale project still selected', async t => {
  const { deps, home } = makeDeps({ projects: [{ path: join(tmpdir(), 'pstack-gone-workspace'), title: 'gone' }] })
  const project = makeProject()
  clean(t, project, home)
  const gone = join(tmpdir(), 'pstack-gone-workspace')
  const read = await handleModelsApi(
    { method: 'GET', url: `/pstack/api/models?scope=user&project=${encodeURIComponent(gone)}` },
    deps,
  )
  assert.equal(read.status, 200, 'a stale project must not fail a user-scope read')
  assert.equal(read.body.scope, 'user')
  assert.equal(read.body.path, join(home, '.dsh', 'pstack-models.json'))
  assert.equal(read.body.shadowedBy, null, 'a stale project shadows nothing')

  const write = await handleModelsApi(
    {
      method: 'PUT',
      url: '/pstack/api/models',
      body: JSON.stringify({ scope: 'user', project: gone, config: EMPTY_CONFIG }),
    },
    deps,
  )
  assert.equal(write.status, 200, 'a stale project must not fail a user-scope save')
  assert.equal(write.body.path, join(home, '.dsh', 'pstack-models.json'))
  assert.ok(existsSync(join(home, '.dsh', 'pstack-models.json')))

  const projectScope = await handleModelsApi({ method: 'GET', url: getUrl(gone) }, deps)
  assert.equal(projectScope.status, 400, 'project scope still requires a live directory')
  assert.equal(projectScope.body.error.code, 'INVALID_PROJECT')
})

test('PUT writes a valid config and answers 200', async t => {
  const { deps, state, home } = makeDeps()
  const project = makeProject()
  clean(t, project, home)
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: {
      default: {
        budget: 'large',
        routes: {
          'bug-fix': ROUTE,
          'arena runners': [OTHER_ROUTE, INHERIT_PARENT],
        },
      },
    },
  }
  const { status, body } = await handleModelsApi(
    { method: 'PUT', url: '/pstack/api/models', body: JSON.stringify({ scope: 'project', project, config }) },
    deps,
  )
  assert.equal(status, 200)
  assert.equal(body.path, join(project, '.dsh', 'pstack-models.json'))
  assert.deepEqual(body.config, config)
  assert.equal(state.written.length, 1)
  assert.deepEqual(readConfig(body.path).config, config)
  assert.deepEqual(readdirSync(join(project, '.dsh')), ['pstack-models.json'])

  const user = await handleModelsApi(
    { method: 'PUT', url: '/pstack/api/models', body: JSON.stringify({ scope: 'user', config }) },
    deps,
  )
  assert.equal(user.status, 200)
  assert.equal(user.body.path, join(home, '.dsh', 'pstack-models.json'))
  assert.deepEqual(readConfig(user.body.path).config, config)
})

test('PUT rejects a semantic failure with INVALID_CONFIG errors', async t => {
  const { deps, home } = makeDeps()
  const project = makeProject()
  clean(t, project, home)
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'x', model: 'y' } } },
    },
  }
  const { status, body } = await handleModelsApi(
    { method: 'PUT', url: '/pstack/api/models', body: JSON.stringify({ scope: 'project', project, config }) },
    deps,
  )
  assert.equal(status, 400)
  assert.equal(body.error.code, 'INVALID_CONFIG')
  assert.equal(body.error.errors[0].profile, 'large')
  assert.equal(body.error.errors[0].role, 'bug-fix')
  assert.match(body.error.errors[0].message, /not authorized/)
  assert.ok(!existsSync(join(project, '.dsh', 'pstack-models.json')), 'nothing was written')
})

test('PUT rejects a structural failure', async t => {
  const { deps, home } = makeDeps()
  const project = makeProject()
  clean(t, project, home)
  const cases = [
    { body: 'not json{', message: /not valid JSON/ },
    { body: '[]', message: /must be a JSON object/ },
    { body: JSON.stringify({ scope: 'project', project, config: { profiles: 'x' } }), message: /malformed/ },
    { body: JSON.stringify({ scope: 'project', project }), message: /malformed/ },
  ]
  for (const { body, message } of cases) {
    const { status, body: response } = await handleModelsApi(
      { method: 'PUT', url: '/pstack/api/models', body },
      deps,
    )
    assert.equal(status, 400, body)
    assert.equal(response.error.code, 'INVALID_CONFIG')
    assert.match(response.error.message, message)
    assert.ok(!existsSync(join(project, '.dsh', 'pstack-models.json')), body)
  }
})

test('PUT rejects a bad scope or project', async t => {
  const { deps, home } = makeDeps()
  const project = makeProject()
  clean(t, project, home)
  const scope = await handleModelsApi(
    { method: 'PUT', url: '/pstack/api/models', body: JSON.stringify({ scope: 'team', project, config: EMPTY_CONFIG }) },
    deps,
  )
  assert.equal(scope.status, 400)
  assert.equal(scope.body.error.code, 'INVALID_SCOPE')
  const projectMissing = await handleModelsApi(
    { method: 'PUT', url: '/pstack/api/models', body: JSON.stringify({ scope: 'project', config: EMPTY_CONFIG }) },
    deps,
  )
  assert.equal(projectMissing.status, 400)
  assert.equal(projectMissing.body.error.code, 'INVALID_PROJECT')
})

test('PUT answers WRITE_FAILED when the write fails', async t => {
  const { deps, home } = makeDeps({ writeConfig: () => { throw new Error('disk full') } })
  const project = makeProject()
  clean(t, project, home)
  const { status, body } = await handleModelsApi(
    { method: 'PUT', url: '/pstack/api/models', body: JSON.stringify({ scope: 'project', project, config: EMPTY_CONFIG }) },
    deps,
  )
  assert.equal(status, 500)
  assert.equal(body.error.code, 'WRITE_FAILED')
  assert.match(body.error.message, /disk full/)
})

test('other methods answer 405', async () => {
  const { deps } = makeDeps()
  const { status, body } = await handleModelsApi({ method: 'POST', url: '/pstack/api/models' }, deps)
  assert.equal(status, 405)
  assert.equal(body.error.code, 'METHOD_NOT_ALLOWED')
})

test('normalizeConfig honors the version key', () => {
  assert.throws(() => parseConfig('{"version":2,"activeProfile":"large"}'), /profiles must be an object/)
  assert.throws(() => parseConfig('{"version":3,"profiles":{}}'), /unsupported version 3/)
  assert.throws(() => parseConfig('{"version":"2","profiles":{}}'), /unsupported version 2/)
  assert.deepEqual(parseConfig('{"version":1,"routes":{}}'), EMPTY_CONFIG, 'version 1 reads as the default profile')
  assert.deepEqual(parseConfig('{"version":"1","routes":{}}'), EMPTY_CONFIG, 'a string "1" reads as the default profile')
  assert.deepEqual(parseConfig('{"version":null,"routes":{}}'), EMPTY_CONFIG, 'a null version reads as the default profile')
  assert.deepEqual(parseConfig('{"version":0,"routes":{}}'), EMPTY_CONFIG, 'a zero version reads as the default profile')
  assert.deepEqual(parseConfig('{"routes":{}}'), EMPTY_CONFIG, 'a versionless file reads as version 1')
  assert.deepEqual(parseConfig('{"profiles":{}}'), { version: 2, profiles: {} }, 'a profiles file reads as version 2')
})

test('serialization keeps an own __proto__ role key', () => {
  const text = serializeConfig(parseConfig('{"version":2,"profiles":{"a":{"routes":{"__proto__":"inherit-parent","custom role":"inherit-parent"}}}}'))
  const round = JSON.parse(text)
  assert.deepEqual(Object.keys(round.profiles.a.routes).sort(), ['__proto__', 'custom role'])
  assert.equal(Object.hasOwn(round.profiles.a.routes, '__proto__'), true)
})
