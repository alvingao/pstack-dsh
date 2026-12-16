import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { discoverSkills, parseFrontmatter } from '../lib/skills.js'
import { ROLE_ORDER, readRoutes, renderRoutes, routesFile, workspaceRoutesFile } from '../lib/routes.js'
import { withEnv } from './helpers/env.js'

const root = new URL('..', import.meta.url).pathname

test('parses quoted, plain, and folded frontmatter', () => {
  const quoted = parseFrontmatter('---\nname: demo\ndescription: "a: b"\n---\nbody\n')
  assert.deepEqual(quoted.data, { name: 'demo', description: 'a: b' })
  assert.equal(quoted.body, 'body\n')

  const folded = parseFrontmatter('---\nname: demo\ndescription: >-\n  one\n  two\n---\nbody\n')
  assert.equal(folded.data.description, 'one two')
})

test('discovers all bundled pstack skills with valid invocation', () => {
  const { candidates, warnings } = discoverSkills(root)
  assert.equal(warnings.length, 0)
  assert.equal(candidates.length, 61)
  assert.equal(new Set(candidates.map(skill => skill.name)).size, 61)
  for (const skill of candidates) {
    assert.match(skill.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    assert.ok(skill.description.length > 10)
    assert.equal(skill.provider, 'pstack')
    assert.equal(skill.source, 'bundled')
    assert.equal(skill.rank, 600)
  }
  const mode = candidates.find(skill => skill.name === 'poteto-mode')
  assert.equal(mode.invocation.userInvocable, true)
  assert.equal(mode.invocation.modelInvocable, false)
  const setup = candidates.find(skill => skill.name === 'setup-pstack')
  assert.equal(setup.invocation.modelInvocable, true)
})

test('setup-pstack documents every role a bundled skill names', () => {
  const files = []
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (path.endsWith('.md')) files.push(path)
    }
  }
  walk(join(root, 'skills'))
  const consumed = new Set()
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(/`([a-z][a-z ,-]*)` role/g)) consumed.add(match[1])
  }
  const setup = readFileSync(join(root, 'skills/setup-pstack/SKILL.md'), 'utf8')
  const documented = new Set([...setup.matchAll(/^\| `([^`]+)` \|/gm)].map(match => match[1]))
  assert.deepEqual([...consumed].filter(role => !documented.has(role)), [])
  assert.deepEqual(ROLE_ORDER.filter(role => !documented.has(role)), [])
})

test('renders a fallback when the route file is absent', () => {
  const text = renderRoutes(join(tmpdir(), 'pstack-dsh-does-not-exist.json'))
  assert.match(text, /No readable/)
  assert.match(text, /inherit/)
})

test('renders role routes, panel seats, and inherit-parent', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify({
    version: 1,
    budget: 'large',
    routes: {
      'feature, refactoring': { provider: 'p', model: 'm', reasoning_effort: 'high' },
      'arena runners': [
        { provider: 'p', model: 'a', reasoning_effort: 'high' },
        { provider: 'p', model: 'b', reasoning_effort: 'low' },
      ],
      'swarm workers': 'inherit-parent',
    },
  }))
  const text = renderRoutes(file)
  assert.match(text, /feature, refactoring.*p\/m at effort high/)
  assert.match(text, /seat 2: p\/b at effort low/)
  assert.match(text, /swarm workers.*inherit-parent/)
  assert.match(text, /Budget: large/)
})

test('a workspace route file wins over a user-wide one', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const directory = mkdtempSync(join(tmpdir(), 'pstack-ws-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const expected = join(directory, '.dsh', 'pstack-models.json')
  assert.equal(workspaceRoutesFile(directory), expected)
  const userWide = join(home, '.dsh', 'pstack-models.json')
  mkdirSync(join(home, '.dsh'), { recursive: true })
  writeFileSync(userWide, '{"version":1,"routes":{}}')
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, () => {
    assert.equal(routesFile(directory), userWide)
    mkdirSync(join(directory, '.dsh'))
    writeFileSync(expected, '{"version":1,"routes":{}}')
    assert.equal(routesFile(directory), expected)
  })
})

test('malformed route files fall back without throwing', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-bad-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, '{not json')
  assert.match(renderRoutes(file), /No readable/)
})

test('version 1 reads as the default profile', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-v1-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify({
    version: 1,
    budget: 'large',
    routes: { 'swarm workers': 'inherit-parent' },
  }))
  assert.deepEqual(readRoutes(file), {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { budget: 'large', routes: { 'swarm workers': 'inherit-parent' } } },
  })
  assert.match(renderRoutes(file), /Active profile: `default`\./)
})

test('a version 1 shape without a routes object stays unreadable', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-v1-empty-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  for (const text of ['{}', '{"version":1,"budget":"large"}']) {
    writeFileSync(file, text)
    assert.equal(readRoutes(file), undefined, text)
    assert.match(renderRoutes(file), /No readable/, text)
  }
})

test('an empty version 1 routes object still reads as the default profile', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-v1-blank-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, '{"version":1,"routes":{}}')
  assert.deepEqual(readRoutes(file), {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: {} } },
  })
  assert.match(renderRoutes(file), /Active profile: `default`\./)
})

test('a non-numeric version still reads as the version-1 default profile', t => {  const directory = mkdtempSync(join(tmpdir(), 'pstack-loose-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify({
    version: '1',
    budget: 'large',
    routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } },
  }))
  const text = renderRoutes(file)
  assert.match(text, /Active profile: `default`\./)
  assert.match(text, /bug-fix.*p\/m at effort high/)
  assert.match(text, /Budget: large/)
  assert.doesNotMatch(text, /No readable/)
})

test('version 2 renders the active profile and the profile line', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-v2-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify({
    version: 2,
    activeProfile: 'small',
    profiles: {
      large: { budget: 'large', routes: { 'bug-fix': { provider: 'p', model: 'big', reasoning_effort: 'max' } } },
      small: { budget: 'small', routes: { 'bug-fix': { provider: 'p', model: 'tiny', reasoning_effort: 'low' } } },
    },
  }))
  const text = renderRoutes(file)
  assert.match(text, /Active profile: `small`\./)
  assert.match(text, /bug-fix.*p\/tiny at effort low/)
  assert.doesNotMatch(text, /p\/big/)
  assert.match(text, /Budget: small/)
  assert.doesNotMatch(text, /Budget: large/)
})

test('a missing or unknown active profile gives the no-routes body', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-inactive-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  for (const activeProfile of [undefined, 'nope']) {
    writeFileSync(file, JSON.stringify({
      version: 2,
      ...(activeProfile === undefined ? {} : { activeProfile }),
      profiles: { small: { budget: 'small', routes: { 'bug-fix': { provider: 'p', model: 'tiny', reasoning_effort: 'low' } } } },
    }))
    const text = renderRoutes(file)
    assert.match(text, /From `.+`:/)
    assert.match(text, /no profile is active, so no role routes apply\. Every role inherits this session's route and effort\./)
    assert.match(text, /Configure page/)
    assert.doesNotMatch(text, /Active profile/)
    assert.doesNotMatch(text, /p\/tiny/)
    assert.doesNotMatch(text, /Budget/)
  }
})

test('a profile named "undefined" does not become the active profile', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-undefined-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify({
    version: 2,
    profiles: { undefined: { routes: { 'bug-fix': { provider: 'p', model: 'tiny', reasoning_effort: 'low' } } } },
  }))
  const text = renderRoutes(file)
  assert.match(text, /no profile is active, so no role routes apply\. Every role inherits this session's route and effort\./)
  assert.doesNotMatch(text, /Active profile/)
  assert.doesNotMatch(text, /p\/tiny/)
})

test('a prototype-chain active profile gives the no-routes body', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-proto-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify({
    version: 2,
    activeProfile: '__proto__',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'tiny', reasoning_effort: 'low' } } } },
  }))
  const text = renderRoutes(file)
  assert.match(text, /no profile is active, so no role routes apply\. Every role inherits this session's route and effort\./)
  assert.doesNotMatch(text, /Active profile/)
  assert.doesNotMatch(text, /p\/tiny/)
})
