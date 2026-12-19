import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readConfig } from '../lib/models.js'
import { routesFile } from '../lib/routes.js'
import { handleSessionOptionsApi } from '../lib/session-options-api.js'
import { withEnv } from './helpers/env.js'

const deps = { routesFile, readConfig }

function request(url, method = 'GET') {
  return handleSessionOptionsApi({ method, url }, deps)
}

function tempHomes(t) {
  const home = mkdtempSync(join(tmpdir(), 'pstack-options-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-options-workspace-'))
  t.after(() => {
    rmSync(home, { recursive: true, force: true })
    rmSync(workspace, { recursive: true, force: true })
  })
  return { home, workspace }
}

function writeJson(path, value) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value))
}

test('GET with no cwd uses the user-wide file and reports a missing file as empty', async t => {
  const { home } = tempHomes(t)
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request('/pstack/api/session-options')
    assert.equal(response.status, 200)
    assert.deepEqual(response.body, {
      path: join(home, '.dsh', 'pstack-models.json'),
      exists: false,
      readable: false,
      readFailed: false,
      error: null,
      activeProfile: null,
      profiles: [],
    })
  })
})

test('a project file wins over the user file and exposes only addressable profile names', async t => {
  const { home, workspace } = tempHomes(t)
  const userFile = join(home, '.dsh', 'pstack-models.json')
  writeJson(userFile, {
    version: 2,
    activeProfile: 'user',
    profiles: { user: { routes: {} } },
  })
  const projectFile = join(workspace, '.dsh', 'pstack-models.json')
  mkdirSync(join(workspace, '.dsh'), { recursive: true })
  writeJson(projectFile, {
    version: 2,
    activeProfile: 'Large',
    profiles: Object.fromEntries([
      [' profile 2 ', { routes: {} }],
      ['', { routes: {} }],
      ['off', { routes: {} }],
      ['status', { routes: {} }],
      ['constructor', { routes: {} }],
      ['__proto__', { routes: {} }],
      ['prototype', { routes: {} }],
      ['Large', { routes: {} }],
      ['profile 2', { routes: {} }],
      ['small pad ', { routes: {} }],
    ]),
  })
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request(`/pstack/api/session-options?cwd=${encodeURIComponent(workspace)}`)
    assert.equal(response.status, 200)
    assert.equal(response.body.path, projectFile)
    assert.equal(response.body.exists, true)
    assert.equal(response.body.readable, true)
    assert.equal(response.body.readFailed, false)
    assert.equal(response.body.error, null)
    assert.equal(response.body.activeProfile, 'Large')
    assert.deepEqual(response.body.profiles, ['Large', 'profile 2'])
  })
})

test('a missing project file falls back to the user file', async t => {
  const { home, workspace } = tempHomes(t)
  const userFile = join(home, '.dsh', 'pstack-models.json')
  writeJson(userFile, { version: 2, activeProfile: 'small', profiles: { small: { routes: {} } } })
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request(`/pstack/api/session-options?cwd=${encodeURIComponent(workspace)}`)
    assert.equal(response.status, 200)
    assert.equal(response.body.path, userFile)
    assert.equal(response.body.exists, true)
    assert.equal(response.body.readable, true)
    assert.equal(response.body.activeProfile, 'small')
    assert.deepEqual(response.body.profiles, ['small'])
  })
})

test('an env override wins over both files, including a missing override path', async t => {
  const { home, workspace } = tempHomes(t)
  writeJson(join(home, '.dsh', 'pstack-models.json'), { version: 2, activeProfile: 'user', profiles: { user: { routes: {} } } })
  writeJson(join(workspace, '.dsh', 'pstack-models.json'), { version: 2, activeProfile: 'project', profiles: { project: { routes: {} } } })
  const override = join(workspace, 'override-models.json')
  await withEnv({ PSTACK_DSH_ROUTES: override, HOME: home }, () => {
    const missing = request(`/pstack/api/session-options?cwd=${encodeURIComponent(workspace)}`)
    assert.equal(missing.status, 200)
    assert.equal(missing.body.path, override)
    assert.equal(missing.body.exists, false)
    assert.equal(missing.body.readable, false)
    assert.equal(missing.body.error, null)
    assert.equal(missing.body.activeProfile, null)
    assert.deepEqual(missing.body.profiles, [])

    writeJson(override, { version: 2, activeProfile: 'env', profiles: { env: { routes: {} } } })
    const present = request(`/pstack/api/session-options?cwd=${encodeURIComponent(workspace)}`)
    assert.equal(present.body.path, override)
    assert.equal(present.body.exists, true)
    assert.equal(present.body.readable, true)
    assert.equal(present.body.activeProfile, 'env')
    assert.deepEqual(present.body.profiles, ['env'])
  })
})

test('a malformed file returns 200 with readFailed false and the parse error', async t => {
  const { home, workspace } = tempHomes(t)
  const projectFile = join(workspace, '.dsh', 'pstack-models.json')
  mkdirSync(join(workspace, '.dsh'), { recursive: true })
  writeFileSync(projectFile, '{not json')
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request(`/pstack/api/session-options?cwd=${encodeURIComponent(workspace)}`)
    assert.equal(response.status, 200)
    assert.equal(response.body.path, projectFile)
    assert.equal(response.body.exists, true)
    assert.equal(response.body.readable, false)
    assert.equal(response.body.readFailed, false)
    assert.match(response.body.error, /malformed pstack-models\.json/)
    assert.equal(response.body.activeProfile, null)
    assert.deepEqual(response.body.profiles, [])
  })
})

test('an unreadable existing route file returns readFailed true and keeps the read error', async t => {
  const { home, workspace } = tempHomes(t)
  const projectFile = join(workspace, '.dsh', 'pstack-models.json')
  mkdirSync(projectFile, { recursive: true })
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request(`/pstack/api/session-options?cwd=${encodeURIComponent(workspace)}`)
    assert.equal(response.status, 200)
    assert.equal(response.body.path, projectFile)
    assert.equal(response.body.exists, true)
    assert.equal(response.body.readable, false)
    assert.equal(response.body.readFailed, true)
    assert.match(response.body.error, /^cannot read file:/)
    assert.equal(response.body.activeProfile, null)
    assert.deepEqual(response.body.profiles, [])
  })
})

test('an explicit unreadable read result stays marked in the options payload', () => {
  const response = handleSessionOptionsApi(
    { method: 'GET', url: '/pstack/api/session-options' },
    {
      routesFile: () => '/work/.dsh/pstack-models.json',
      readConfig: () => ({
        exists: true,
        config: null,
        sourceVersion: null,
        error: 'cannot read file: EACCES: permission denied',
        readFailed: true,
      }),
    },
  )
  assert.equal(response.status, 200)
  assert.equal(response.body.path, '/work/.dsh/pstack-models.json')
  assert.equal(response.body.exists, true)
  assert.equal(response.body.readable, false)
  assert.equal(response.body.readFailed, true)
  assert.equal(response.body.error, 'cannot read file: EACCES: permission denied')
  assert.equal(response.body.activeProfile, null)
  assert.deepEqual(response.body.profiles, [])
})

test('activeProfile is null unless it is an own key of the parsed profiles', async t => {
  const { home } = tempHomes(t)
  const userFile = join(home, '.dsh', 'pstack-models.json')
  writeJson(userFile, { version: 2, activeProfile: 'missing', profiles: { small: { routes: {} } } })
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request('/pstack/api/session-options')
    assert.equal(response.body.activeProfile, null)
    assert.deepEqual(response.body.profiles, ['small'])
  })
  writeJson(userFile, { version: 2, profiles: { small: { routes: {} } } })
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    assert.equal(request('/pstack/api/session-options').body.activeProfile, null)
  })
  writeJson(userFile, { version: 2, activeProfile: 'off', profiles: { off: { routes: {} }, small: { routes: {} } } })
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    const response = request('/pstack/api/session-options')
    assert.equal(response.body.activeProfile, 'off', 'own stored key stays the stored active profile')
    assert.deepEqual(response.body.profiles, ['small'], 'reserved keys stay out of addressable names')
  })
})

test('rejects non-GET methods and non-absolute cwd values with 405 and 400', async t => {
  const { home } = tempHomes(t)
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const response = request('/pstack/api/session-options', method)
      assert.equal(response.status, 405)
      assert.equal(response.body.error.code, 'METHOD_NOT_ALLOWED')
    }
    for (const cwd of ['relative/path', 'file.txt', '.', '']) {
      const response = request(`/pstack/api/session-options?cwd=${encodeURIComponent(cwd)}`)
      assert.equal(response.status, 400, cwd)
      assert.equal(response.body.error.code, 'INVALID_CWD')
    }
  })
})
