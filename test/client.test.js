import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { apply } from '../index.js'
import { handleModelsApi } from '../lib/models-api.js'
import { ROLE_ORDER, SEAT_LIMITS, parseConfig, readConfig, serializeConfig, validateConfig, writeConfig } from '../lib/models.js'
import { routesFile } from '../lib/routes.js'
import { mountModelsPage, selectByLabel, choose, buttonByText, createSessionStorage, FakeNode } from './helpers/models-page.js'
import { withEnv } from './helpers/env.js'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

function loadClient() {
  const loads = []
  const requires = []
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect() {
      return undefined
    },
    useMemo(factory) {
      return factory()
    },
    useCallback(factory) {
      return factory()
    },
    useRef(initial) {
      return { current: initial }
    },
    useId() {
      return 'client-test'
    },
  }
  const require = id => {
    requires.push(id)
    if (id === 'react') return React
    throw new Error(`unexpected require: ${id}`)
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: definition => loads.push(definition) } },
    require,
    console,
    fetch: () => Promise.reject(new Error('fetch must not run at load time')),
    URLSearchParams,
    confirm: () => true,
  }
  vm.runInContext(source, vm.createContext(sandbox), { filename: 'client.js' })
  assert.equal(loads.length, 1, 'expected exactly one module load')
  const definition = loads[0]
  assert.equal(definition.id, '@tanyun/pstack-dsh')
  assert.equal(typeof definition.factory, 'function')
  const module = definition.factory(require)
  assert.deepEqual(
    Array.from(module.inject),
    ['slots', 'locale', 'remote', 'remote.commands'],
    'the client needs slots, locale, and the commands remote',
  )
  assert.equal(typeof module.apply, 'function')
  return { definition, module, requires, React }
}

function applyClient(module) {
  const registrations = []
  const localeCalls = []
  const effects = []
  const registeredDicts = {}
  const ctx = {
    effect(fn) {
      effects.push(fn)
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : undefined
    },
    locale: {
      register(ns, dicts) {
        localeCalls.push({ ns, dicts })
        registeredDicts[ns] = dicts.zh
        return () => {}
      },
      bind: ns => key => registeredDicts[ns]?.[key] ?? key,
    },
    slots: {
      inject(owner, install) {
        assert.ok(
          ['plugins.row.config', 'settings.section', 'settings.section.icon', 'conversation.input.left'].includes(owner),
          `unexpected slot owner: ${owner}`,
        )
        install()
      },
      register(options, component) {
        registrations.push({ options, component })
      },
    },
  }
  module.apply(ctx)
  return { registrations, localeCalls, effects, registeredDicts }
}

function findElements(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, found)
    return found
  }
  if (predicate(node)) found.push(node)
  findElements(node.children, predicate, found)
  return found
}

test('registers the models page, the settings section, its nav icon, and the composer capsule', () => {
  const { module, requires } = loadClient()
  const { registrations, localeCalls, effects, registeredDicts } = applyClient(module)
  assert.equal(effects.length, 1)
  assert.deepEqual(localeCalls.map(call => call.ns), ['pstack.models'])
  assert.equal(registrations.length, 4)
  assert.deepEqual(plain(registrations[0].options), {
    name: 'plugins.row.config',
    key: '@tanyun/pstack-dsh#pstack-dsh',
    locale: 'pstack.models',
  })
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(registrations[1].options.name, 'settings.section')
  assert.equal(registrations[1].options.id, 'pstack-models')
  assert.equal(registrations[1].options.order, 100)
  assert.equal(registrations[1].options.locale, 'pstack.models')
  assert.equal(typeof registrations[1].options.label, 'function', 'the nav label is a locale-following thunk')
  assert.equal(registrations[1].options.label(), 'pstack 模型')
  registeredDicts['pstack.models'] = localeCalls[0].dicts.en
  assert.equal(registrations[1].options.label(), 'pstack models', 'the nav label follows a locale switch')
  assert.equal(typeof registrations[1].component, 'function')
  assert.equal(registrations[2].options.name, 'settings.section.icon')
  assert.equal(registrations[2].options.id, 'pstack-models', 'the nav icon shares the section id')
  assert.equal(typeof registrations[2].component, 'function')
  assert.deepEqual(plain(registrations[3].options), {
    name: 'conversation.input.left',
    id: 'pstack-capsule',
    order: 100,
    locale: 'pstack.models',
  })
  assert.equal(typeof registrations[3].component, 'function')
  assert.deepEqual(requires, ['react'], 'the factory must only require react')
  assert.doesNotMatch(source, /@deepseek-ai\//, 'no Harness Client package imports')
})

test('en and zh dictionaries carry identical, non-blank key sets', () => {
  const { module } = loadClient()
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.deepEqual(Object.keys(dicts).sort(), ['en', 'zh'])
  for (const [lang, dict] of Object.entries(dicts)) {
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, 'string', `${lang}.${key} must be a string`)
      assert.ok(value.length > 0, `${lang}.${key} must not be blank`)
    }
  }
  assert.deepEqual(Object.keys(dicts.en).sort(), Object.keys(dicts.zh).sort())
})

test('summary view returns one localized sentence and page view the form', () => {
  const { registrations } = applyClient(loadClient().module)
  const t = key => key
  const summary = registrations[0].component({ t, view: 'summary' })
  assert.equal(summary, 'summary')
  const page = registrations[0].component({ t, view: 'page', form: { stale: true } })
  assert.equal(typeof page.type, 'function')
  assert.equal(page.props.t, t)
  assert.equal('form' in page.props, false, 'the form prop is ignored')
})

test('profile names generate, validate, and keep their position', () => {
  const { module } = loadClient()
  const { nextProfileName, profileNameIssue, canonical } = module.helpers
  assert.equal(nextProfileName({}), 'profile')
  assert.equal(nextProfileName({ other: {} }), 'profile')
  assert.equal(nextProfileName({ profile: {} }), 'profile 2')
  assert.equal(nextProfileName({ profile: {}, 'profile 2': {} }), 'profile 3')
  assert.equal(profileNameIssue('', { a: {} }), 'nameBlank')
  assert.equal(profileNameIssue('  ', { a: {} }), 'nameBlank')
  assert.equal(profileNameIssue('a', { a: {} }), 'nameDuplicate')
  assert.equal(profileNameIssue('a', { a: {} }, 'a'), null)
  assert.equal(profileNameIssue('b', { a: {} }), null)
  assert.equal(
    canonical({ version: 2, activeProfile: undefined, profiles: {} }),
    canonical({ profiles: {}, version: 2 }),
  )
  assert.equal(canonical({ b: 1, a: 2 }), canonical({ a: 2, b: 1 }))
  assert.notEqual(canonical({ a: 1 }), canonical({ a: 2 }))
})

test('profile reducers create, copy, rename, and delete correctly', () => {
  const { module } = loadClient()
  const { withNewProfile, withDuplicatedProfile, withRenamedProfile, withDeletedProfile } = module.helpers
  const draft = {
    version: 2,
    activeProfile: 'a',
    profiles: {
      a: { budget: 'large', routes: { 'bug-fix': 'inherit-parent' } },
      b: { routes: {} },
    },
  }
  const created = withNewProfile(draft, 'c')
  assert.equal(created.activeProfile, 'c')
  assert.deepEqual(Object.keys(created.profiles), ['a', 'b', 'c'])
  assert.deepEqual(plain(created.profiles.c), { routes: {} })
  const copy = withDuplicatedProfile(created, 'd')
  assert.equal(copy.activeProfile, 'd')
  assert.deepEqual(plain(copy.profiles.d), { routes: {} })
  const budgetCopy = withDuplicatedProfile(draft, 'd')
  assert.equal(budgetCopy.profiles.d.budget, 'large')
  assert.deepEqual(plain(budgetCopy.profiles.d.routes), { 'bug-fix': 'inherit-parent' })
  const renamed = withRenamedProfile(budgetCopy, 'd', 'd2')
  assert.equal(renamed.activeProfile, 'd2')
  assert.deepEqual(Object.keys(renamed.profiles), ['a', 'b', 'd2'])
  assert.equal(renamed.profiles.d2.budget, 'large')
  assert.equal(Object.hasOwn(withRenamedProfile(renamed, 'd2', 'd2').profiles, 'd2'), true)
  const sideRename = withRenamedProfile(
    { version: 2, activeProfile: 'a', profiles: { a: { routes: {} }, c: { routes: {} } } },
    'c',
    'd',
  )
  assert.equal(sideRename.activeProfile, 'a')
  assert.deepEqual(Object.keys(sideRename.profiles), ['a', 'd'])
  const deleted = withDeletedProfile(renamed)
  assert.equal(deleted.activeProfile, undefined)
  assert.equal(Object.hasOwn(deleted.profiles, 'd2'), false)
  assert.deepEqual(Object.keys(deleted.profiles), ['a', 'b'])
})

test('reserved profile names are rejected and renames keep every profile', () => {
  const { module } = loadClient()
  const { profileNameIssue, withRenamedProfile } = module.helpers
  assert.equal(profileNameIssue('__proto__', {}, undefined), 'nameReserved')
  assert.equal(profileNameIssue('constructor', {}, undefined), 'nameReserved')
  assert.equal(profileNameIssue('prototype', {}, undefined), 'nameReserved')
  assert.equal(profileNameIssue('off', {}, undefined), 'nameReserved')
  assert.equal(profileNameIssue('status', {}, undefined), 'nameReserved')
  assert.equal(profileNameIssue('b', { a: {} }, undefined), null)
  const renamed = withRenamedProfile(
    { version: 2, activeProfile: 'a', profiles: { a: { routes: {} }, c: { routes: {} } } },
    'a',
    'b',
  )
  assert.equal(renamed.activeProfile, 'b')
  assert.deepEqual(Object.keys(renamed.profiles), ['b', 'c'])
  const reserved = withRenamedProfile(
    { version: 2, activeProfile: 'a', profiles: JSON.parse('{"a":{"routes":{}},"__proto__":{"routes":{}}}') },
    'a',
    'b',
  )
  assert.deepEqual(Object.keys(reserved.profiles), ['b', '__proto__'])
  assert.equal(Object.hasOwn(reserved.profiles, '__proto__'), true)
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.ok(dicts.en.nameReserved.length > 0, 'en carries nameReserved')
  assert.ok(dicts.zh.nameReserved.length > 0, 'zh carries nameReserved')
})

test('the server, the client, and the command give the same answer for every profile name', async t => {
  const { module } = loadClient()
  const { profileNameIssue } = module.helpers
  const table = [
    ['', false], [' ', false], ['\t', false],
    ['off', false], ['status', false], ['off ', false], [' off', false],
    ['\u00A0foo', false], ['foo\u00A0', false],
    ['__proto__', false], ['constructor', false],
    ['Off', true], ['STATUS', true],
    ['foo', true], ['foo bar', true], ['profile 2', true], ['foo  bar', true],
    ['foo\tbar', true], ['foo\nbar', true],
    ['default', true], ['0', true], ['配置', true], ['🙂', true],
  ]
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-client-parity-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'))
  const file = join(workspace, '.dsh', 'pstack-models.json')
  let handler
  apply({
    logger: { warn() {} },
    skills: { registerProvider() {} },
    inject(_names, callback) {
      callback({ commands: { register(definition) { if (definition.name === 'pstack-profile') handler = definition.handler } } })
    },
    on() {},
    get: () => undefined,
  })
  await withEnv({ PSTACK_DSH_ROUTES: undefined }, async () => {
    for (const [name, accepted] of table) {
      const label = JSON.stringify(name)
      writeFileSync(file, JSON.stringify({ version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, [name]: { routes: {} } } }))
      const server = validateConfig({ version: 2, profiles: Object.fromEntries([[name, { routes: {} }]]) }).length === 0
      const client = profileNameIssue(name, {}, undefined) === null
      const picked = await handler({ agent: { session: { header: { cwd: workspace } } }, rawInput: ` ${name}` })
      const command = picked.text === `pstack profile for this session: ${name}. New sessions still use large.`
      assert.deepEqual({ server, client, command }, { server: accepted, client: accepted, command: accepted }, `${label}: every side gives the same answer`)
    }
  })
})

test('validateConfig refuses a padded profile name with its own message', () => {
  const padded = 'the profile name must not have leading or trailing whitespace'
  assert.deepEqual(validateConfig({ version: 2, profiles: { ' foo': { routes: {} }, 'off ': { routes: {} } } }), [
    { profile: ' foo', message: padded },
    { profile: 'off ', message: padded },
  ])
  assert.deepEqual(validateConfig({ version: 2, profiles: { 'foo bar': { routes: {} }, 'foo\tbar': { routes: {} } } }), [], 'inner whitespace stays valid')
})

test('a padded profile name is refused on rename and blocks the save with a notice', () => {
  const { module } = loadClient()
  const { buildCatalog, collectIssues, profileNameIssue, saveBlocked } = module.helpers
  assert.equal(profileNameIssue(' foo', {}, undefined), 'namePadded')
  assert.equal(profileNameIssue('off ', {}, undefined), 'namePadded')
  const catalog = buildCatalog([])
  const issues = collectIssues({ version: 2, profiles: { ' foo': { routes: {} }, bar: { routes: {} } } }, catalog)
  assert.deepEqual(plain(issues.paddedNames), [' foo'], 'the padded name is reported')
  assert.deepEqual(plain(collectIssues({ version: 2, profiles: { bar: { routes: {} }, 'foo bar': { routes: {} } } }, catalog).paddedNames), [], 'an inner space is not padding')
  const open = {
    loading: false, saving: false, dirty: true, migration: false,
    activeIssues: [], hiddenIssues: false, blankName: false, reservedNames: [],
  }
  assert.equal(saveBlocked({ ...open, paddedNames: issues.paddedNames }), true, 'a padded name blocks the save')
  assert.equal(saveBlocked({ ...open, paddedNames: [] }), false, 'no padded name keeps the save open')
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.equal(dicts.en.namePaddedNotice, 'Rename or delete the profile whose name has leading or trailing whitespace:')
  assert.equal(dicts.zh.namePaddedNotice, '重命名或删除名称首尾有空白的预设：')
})

test('withBudget writes, replaces, and clears the active profile budget', () => {
  const { module } = loadClient()
  const { withBudget } = module.helpers
  const draft = {
    version: 2,
    activeProfile: 'a',
    profiles: {
      a: { budget: 'large', routes: { 'bug-fix': 'inherit-parent' } },
      b: { routes: {} },
    },
  }
  const frozen = plain(draft)
  const medium = withBudget(draft, 'medium')
  assert.equal(medium.profiles.a.budget, 'medium')
  assert.equal(Object.hasOwn(medium.profiles.b, 'budget'), false, 'other profiles keep no budget')
  assert.deepEqual(plain(draft), frozen, 'the draft is not mutated')
  assert.equal(Object.hasOwn(withBudget(draft, '').profiles.a, 'budget'), false, 'an empty pick removes the key')
  assert.equal(Object.hasOwn(withBudget(draft, undefined).profiles.a, 'budget'), false, 'undefined removes the key')
  const added = withBudget({ version: 2, activeProfile: 'b', profiles: draft.profiles }, 'small')
  assert.deepEqual(plain(added.profiles.b), { routes: {}, budget: 'small' }, 'a missing budget is added')
  const noActive = withBudget({ version: 2, profiles: { a: { routes: {} } } }, 'small')
  assert.equal(noActive.profiles.a.budget, undefined, 'no active profile leaves the draft alone')
  assert.equal(withBudget(draft, 'huge').profiles.a.budget, 'huge', 'a non-standard budget value is kept as given')
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.ok(dicts.en.budgetRowTitle.length > 0 && dicts.zh.budgetRowTitle.length > 0, 'both dictionaries carry budgetRowTitle')
})

test('withBudget leaves the draft alone when no profile is active, even one named undefined', () => {
  const { withBudget } = loadClient().module.helpers
  const draft = { version: 2, profiles: { undefined: { routes: {} } } }
  const frozen = plain(draft)
  assert.deepEqual(
    plain(withBudget(draft, 'small')),
    frozen,
    'no active profile means no profile takes a budget',
  )
  assert.deepEqual(plain(draft), frozen, 'the draft is not mutated')
})

test('route validity mirrors the authorized catalog', () => {
  const { module } = loadClient()
  const { buildCatalog, routeIssues, collectIssues } = module.helpers
  const catalog = buildCatalog([
    { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high'], defaultEffort: 'high' },
  ])
  assert.deepEqual(plain(catalog.providers), [{ id: 'p', name: 'P' }])
  assert.deepEqual(plain(routeIssues('inherit-parent', catalog)), [])
  assert.deepEqual(plain(routeIssues(undefined, catalog)), [])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm' }, catalog)), [])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm', reasoning_effort: 'high' }, catalog)), [])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm', reasoning_effort: 'low' }, catalog)), ['invalidEffort'])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'x' }, catalog)), ['invalidRoute'])
  assert.deepEqual(plain(routeIssues({ provider: 'q', model: 'm' }, catalog)), ['invalidRoute'])
  assert.deepEqual(plain(routeIssues({ provider: 'p' }, catalog)), ['modelMissing'])
  const issues = collectIssues({
    version: 2,
    activeProfile: 'a',
    profiles: {
      a: {
        routes: {
          'bug-fix': { provider: 'q', model: 'm' },
          'arena runners': [
            { provider: 'p', model: 'm' },
            { provider: 'p', model: 'm' },
            { provider: 'p', model: 'm' },
            'inherit-parent',
          ],
        },
      },
      b: { routes: { 'how explorer': 'inherit-parent' } },
    },
  }, catalog)
  assert.deepEqual(plain(issues.byProfile.get('a')), [
    { role: 'bug-fix', seat: 0, codes: ['invalidRoute'] },
    { role: 'arena runners', seat: 0, codes: ['seatLimit'] },
  ])
  assert.equal(issues.byProfile.has('b'), false)
  assert.equal(issues.hasBlankName, false)
  assert.equal(collectIssues({ version: 2, profiles: { '': { routes: {} } } }, catalog).hasBlankName, true)
})

test('an empty or non-string reasoning_effort is invalid', () => {
  const { module } = loadClient()
  const { buildCatalog, routeIssues } = module.helpers
  const catalog = buildCatalog([
    { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high'], defaultEffort: 'high' },
  ])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm', reasoning_effort: '' }, catalog)), ['invalidEffortValue'])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm', reasoning_effort: 5 }, catalog)), ['invalidEffortValue'])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm' }, catalog)), [])
  assert.deepEqual(plain(routeIssues({ provider: 'p', model: 'm', reasoning_effort: 'high' }, catalog)), [])
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.ok(dicts.en.invalidEffortValue.length > 0, 'en carries invalidEffortValue')
  assert.ok(dicts.zh.invalidEffortValue.length > 0, 'zh carries invalidEffortValue')
})

test('seat edits stay inside panels and single roles keep one route', () => {
  const { module } = loadClient()
  const { roleRows, editSeat, addSeat, removeSeat, collectIssues, buildCatalog } = module.helpers
  const catalog = buildCatalog([
    { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: [], defaultEffort: null },
  ])
  const draft = { version: 2, activeProfile: 'a', profiles: { a: { routes: {} } } }
  const chosen = editSeat(draft, 'bug-fix', 0, { provider: 'p' })
  assert.deepEqual(plain(chosen.profiles.a.routes['bug-fix']), { provider: 'p' })
  const inherited = editSeat(chosen, 'bug-fix', 0, undefined)
  assert.equal(Object.hasOwn(inherited.profiles.a.routes, 'bug-fix'), false)
  const seated = addSeat(draft, 'arena runners')
  assert.deepEqual(plain(seated.profiles.a.routes['arena runners']), ['inherit-parent', 'inherit-parent'])
  const grown = addSeat(seated, 'arena runners')
  assert.equal(grown.profiles.a.routes['arena runners'].length, 3)
  assert.deepEqual(addSeat(grown, 'arena runners'), grown)
  const collapsed = removeSeat(grown, 'arena runners', 2)
  assert.equal(collapsed.profiles.a.routes['arena runners'].length, 2)
  const single = removeSeat(collapsed, 'arena runners', 1)
  assert.deepEqual(plain(single.profiles.a.routes['arena runners']), 'inherit-parent')
  assert.deepEqual(roleRows('arena runners', ['a', 'b']).map(row => row.seatRow), [true, true])
  assert.deepEqual(plain(roleRows('bug-fix', 'a')), [{ seatIndex: 0, value: 'a', seatRow: false, removable: false }])
  const shaped = collectIssues({
    version: 2,
    profiles: { a: { routes: { 'bug-fix': [{ provider: 'p', model: 'm' }] } } },
  }, catalog)
  assert.deepEqual(plain(shaped.byProfile.get('a')), [{ role: 'bug-fix', seat: 0, codes: ['invalidShape'] }])
  const emptySeats = collectIssues({
    version: 2,
    profiles: { a: { routes: { 'arena runners': [] } } },
  }, catalog)
  assert.deepEqual(plain(emptySeats.byProfile.get('a')), [{ role: 'arena runners', seat: 0, codes: ['invalidShape'] }])
  assert.deepEqual(plain(roleRows('arena runners', [])), [{ seatIndex: 0, seatRow: false, removable: false }])
})

test('save is blocked while a load is in flight and enabled for a version-1 migration', () => {
  const { module } = loadClient()
  const { saveBlocked } = module.helpers
  const base = { loading: false, saving: false, dirty: true, migration: false, activeIssues: [], hiddenIssues: false, blankName: false }
  assert.equal(saveBlocked({ ...base, loading: true }), true, 'a load in flight blocks the save')
  assert.equal(saveBlocked(base), false, 'a dirty draft saves')
  assert.equal(saveBlocked({ ...base, saving: true }), true)
  assert.equal(saveBlocked({ ...base, activeIssues: [{ role: 'bug-fix' }] }), true)
  assert.equal(saveBlocked({ ...base, hiddenIssues: true }), true)
  assert.equal(saveBlocked({ ...base, blankName: true }), true)
  assert.equal(saveBlocked({ ...base, dirty: false, migration: false }), true, 'a clean version-2 draft does not save')
  assert.equal(saveBlocked({ ...base, dirty: false, migration: true }), false, 'a version-1 file migrates without an edit')
  assert.equal(saveBlocked({ ...base, sessionMismatch: true }), true, 'a document the view left its session for does not save')
})

test('client role constants stay in parity with the format module', () => {
  const { module } = loadClient()
  assert.deepEqual(plain(module.helpers.ROLE_ORDER), ROLE_ORDER)
  assert.deepEqual(plain(module.helpers.SEAT_LIMITS), SEAT_LIMITS)
})

test('a profile switch keeps every profile edit and changes the active profile', () => {
  const { module } = loadClient()
  const { withSwitchedProfile } = module.helpers
  const draft = {
    version: 2,
    activeProfile: 'a',
    profiles: {
      a: { routes: { 'bug-fix': { provider: 'p', model: 'm' } } },
      b: { routes: { 'bug-fix': 'inherit-parent' } },
    },
  }
  const frozen = plain(draft)
  const switched = withSwitchedProfile(draft, 'b')
  assert.equal(switched.activeProfile, 'b', 'the chosen profile becomes active')
  assert.deepEqual(plain(switched.profiles), plain(draft.profiles), 'every profile keeps its edits')
  const cleared = withSwitchedProfile(draft, null)
  assert.equal(Object.hasOwn(cleared, 'activeProfile'), false, 'a non-string name removes the pointer key')
  assert.deepEqual(plain(cleared.profiles), plain(draft.profiles), 'removing the pointer keeps every profile edit')
  assert.deepEqual(plain(draft), frozen, 'the draft is not mutated')
})

test('one editors fieldset disables every editing control while a save runs', async () => {
  const fetch = heldPutFetch({ config: TWO_ROLE_CONFIG })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  const fieldsets = findElements(page.tree(), node => node.type === 'fieldset')
  assert.equal(fieldsets.length, 1, 'exactly one fieldset wraps the editors')
  assert.equal(fieldsets[0].props.className, 'pstack-models-editors')
  assert.equal(fieldsets[0].props.disabled, true, 'the fieldset is disabled while a save runs')
  assert.deepEqual(
    fieldsets[0].children.map(child => child.type),
    ['section', 'section'],
    'the fieldset wraps the profile and roles editors',
  )
  const reset = source.match(/\.pstack-models-editors\{[^}]*\}/)?.[0] ?? ''
  for (const declaration of ['margin:0', 'padding:0', 'border:0', 'min-width:0']) {
    assert.ok(reset.includes(declaration), `the fieldset reset sets ${declaration}`)
  }
  fetch.releasePut()
  await page.settle()
  assert.equal(
    findElements(page.tree(), node => node.type === 'fieldset')[0].props.disabled,
    false,
    'the fieldset is enabled when no save runs',
  )
  page.unmount()
})

test('a load in flight makes every editing control read-only', async () => {
  const routes = Object.fromEntries(ROLE_ORDER.map(role => [role, { provider: 'p', model: 'm' }]))
  const fetch = userFileFetch({
    config: { version: 2, activeProfile: 'a', profiles: { a: { routes } } },
    projects: [{ path: '/proj', title: 'proj' }],
  })
  let session = { id: 'session-a' }
  const held = { get: null }
  const impl = async (url, init = {}) => {
    const response = await fetch.impl(url, init)
    if ((init.method ?? 'GET') === 'GET' && String(url).includes('session=session-b')) {
      const body = await response.json()
      return await new Promise(resolve => {
        held.get = { release: () => resolve({ ok: response.ok, status: response.status, json: async () => body }) }
      })
    }
    return response
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => true, useSessions: () => session })
  await page.settle()
  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.ok(held.get, 'the session change load is in flight')
  const controls = () => {
    const bar = findElements(page.tree(), node => node.type === 'button'
      && String(node.props.className ?? '').includes('pstack-models-scopeButton'))
    const byLabel = label => bar.find(button => button.children.join('') === label)
    return {
      scopeProject: byLabel('scopeProject'),
      scopeUser: byLabel('scopeUser'),
      projectSelect: findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0],
      fieldset: findElements(page.tree(), node => node.type === 'fieldset')[0],
      chips: findElements(page.tree(), node => node.type === 'button'
        && String(node.props.className ?? '').includes('pstack-models-profile')),
      selects: findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] !== undefined),
    }
  }
  const during = controls()
  assert.equal(during.scopeProject.props.disabled, true, 'the project scope button is disabled while loading')
  assert.equal(during.scopeUser.props.disabled, true, 'the user scope button is disabled while loading')
  assert.equal(during.projectSelect.props.disabled, true, 'the project select is disabled while loading')
  assert.equal(during.fieldset.props.disabled, true, 'the editors fieldset is disabled while loading')
  assert.equal(during.chips.length, 1, 'the profile chip renders')
  assert.equal(during.chips[0].props.disabled, true, 'the profile chip is disabled while loading')
  assert.equal(during.selects.length, ROLE_ORDER.length * 3, 'three selects render for every role')
  for (const select of during.selects) {
    assert.equal(select.props.disabled, true, 'a role select is disabled while loading')
  }
  held.get.release()
  await page.settle()
  const idle = controls()
  assert.equal(idle.scopeProject.props.disabled, false, 'the project scope button is enabled when idle')
  assert.equal(idle.scopeUser.props.disabled, false, 'the user scope button is enabled when idle')
  assert.equal(idle.projectSelect.props.disabled, false, 'the project select is enabled when idle')
  assert.equal(idle.fieldset.props.disabled, false, 'the editors fieldset is enabled when idle')
  assert.equal(idle.chips[0].props.disabled, false, 'the profile chip is enabled when idle')
  for (const select of idle.selects) {
    assert.equal(select.props.disabled, false, 'a role select is enabled when idle')
  }
})

test('a reserved profile name from the loaded file blocks the save with a notice', () => {
  const { module } = loadClient()
  const { buildCatalog, collectIssues, saveBlocked } = module.helpers
  const catalog = buildCatalog([])
  const issues = collectIssues(
    { version: 2, profiles: JSON.parse('{"__proto__":{"routes":{}},"a":{"routes":{}}}') },
    catalog,
  )
  assert.deepEqual(plain(issues.reservedNames), ['__proto__'], 'the reserved name is reported')
  assert.deepEqual(plain(collectIssues({ version: 2, profiles: { a: { routes: {} } } }, catalog).reservedNames), [])
  assert.deepEqual(plain(collectIssues({ version: 2, profiles: { a: { routes: {} }, off: { routes: {} }, status: { routes: {} } } }, catalog).reservedNames), ['off', 'status'], 'the keywords are reported')
  const open = {
    loading: false, saving: false, dirty: true, migration: false,
    activeIssues: [], hiddenIssues: false, blankName: false,
  }
  assert.equal(saveBlocked({ ...open, reservedNames: ['__proto__'] }), true, 'a reserved name blocks the save')
  assert.equal(saveBlocked({ ...open, reservedNames: [] }), false, 'no reserved name keeps the save open')
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.equal(dicts.en.nameReservedNotice, 'Rename or delete the reserved profile:')
  assert.equal(dicts.zh.nameReservedNotice, '重命名或删除保留名称的预设：')
})

test('a user-scope project change keeps the draft and asks nothing', async () => {
  const fetch = userFileFetch({ projects: [{ path: '/one', title: 'one' }, { path: '/two', title: 'two' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  const confirmsBefore = page.confirmCalls.length
  const projectSelect = findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0]
  choose(projectSelect, '/two')
  await page.settle()
  assert.equal(page.confirmCalls.length, confirmsBefore, 'the user-scope project pick asks nothing')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn')?.props.value, 'low', 'the draft survives the project change')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays dirty',
  )
  page.unmount()
})

test('reconcileProject moves a vanished project to a live selection', () => {
  const { module } = loadClient()
  const { reconcileProject } = module.helpers
  const projects = [{ path: '/a', title: 'A' }, { path: '/b', title: 'B' }]
  assert.equal(reconcileProject('/a', 'project', projects), undefined, 'a present project returns undefined')
  assert.deepEqual(plain(reconcileProject('/gone', 'project', projects)), { project: '/a', scope: 'project' }, 'a missing project with other projects returns the first')
  assert.deepEqual(plain(reconcileProject('/gone', 'project', [])), { project: null, scope: 'user' }, 'a missing project with none in project scope drops to user')
  assert.deepEqual(plain(reconcileProject('/gone', 'user', [])), { project: null, scope: 'user' }, 'a missing project with none in user scope clears the project')
  assert.match(
    source,
    /const change = reconcileProject\(project, scope, body\.projects\)\n\s*if \(change !== undefined\) \{[\s\S]{0,120}?setProject\(change\.project\)[\s\S]{0,60}?setScope\(change\.scope\)[\s\S]{0,20}?return/,
    'refresh reconciles the project before it applies the loaded document',
  )
})

test('the hidden notice names each profile and a blank name gets a notice', () => {
  const { module } = loadClient()
  const { buildCatalog, collectIssues, describeHiddenIssues } = module.helpers
  const catalog = buildCatalog([{ provider: 'p', providerName: 'P', model: 'm', efforts: ['high'] }])
  const issues = collectIssues({
    version: 2,
    activeProfile: 'a',
    profiles: {
      a: { routes: {} },
      cheap: {
        routes: {
          'bug-fix': { provider: 'q', model: 'm' },
          'arena runners': [{ provider: 'p', model: 'm' }, { provider: 'p', model: 'm' }, { provider: 'q', model: 'm' }],
        },
      },
      older: { routes: { hillclimb: 'x' } },
    },
  }, catalog)
  assert.equal(describeHiddenIssues(issues, 'a'), 'cheap (bug-fix, arena runners, seat 3); older (hillclimb).')
  assert.equal(describeHiddenIssues(issues, 'cheap'), 'older (hillclimb).', 'the active profile is skipped')
  assert.equal(
    describeHiddenIssues(collectIssues({ version: 2, activeProfile: 'a', profiles: { a: { routes: {} } } }, catalog), 'a'),
    null,
    'no hidden issue gives no line',
  )
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.equal(dicts.en.nameBlankNotice, 'A profile has a blank name. Rename it.')
  assert.equal(dicts.zh.nameBlankNotice, '有一个预设名称为空，请重命名。')
})

test('the project scope button is disabled when no project is open', async () => {
  const scopeButtons = page => {
    const rendered = findElements(page.tree(), node => node.type === 'button'
      && String(node.props.className ?? '').includes('pstack-models-scopeButton'))
    const byLabel = label => rendered.find(button => button.children.join('') === label)
    return { project: byLabel('scopeProject'), user: byLabel('scopeUser') }
  }
  const empty = mountModelsPage({ fetch: userFileFetch({ projects: [] }).impl, confirm: () => true })
  await empty.settle()
  const emptyButtons = scopeButtons(empty)
  assert.equal(emptyButtons.project.props.disabled, true, 'no project disables the project button')
  assert.equal(emptyButtons.project.props.title, 'noProjects', 'the title explains the disabled state')
  assert.equal(emptyButtons.user.props.disabled, false, 'the user button stays enabled')
  empty.unmount()
  const open = mountModelsPage({ fetch: userFileFetch({ projects: [{ path: '/proj', title: 'proj' }] }).impl, confirm: () => true })
  await open.settle()
  const openButtons = scopeButtons(open)
  assert.equal(openButtons.project.props.disabled, false, 'an open project keeps the button enabled')
  open.unmount()
})

test('every role renders once as a card row with its raw slug', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'a', profiles: { a: { routes: {} } } } })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  const slugs = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-roleSlug'))
    .map(node => node.children.join(''))
  assert.equal(slugs.length, ROLE_ORDER.length)
  assert.deepEqual([...slugs].sort(), [...ROLE_ORDER].sort())
  page.unmount()
})

const CATALOG_ROUTE = { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high', 'low'], defaultEffort: 'high' }
const USER_CONFIG = {
  version: 2,
  activeProfile: 'large',
  profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
}

function userFileFetch({ config = USER_CONFIG, projects = [], failProject, routes = [CATALOG_ROUTE], sourceVersion = 2 } = {}) {
  const requests = []
  const puts = []
  let disk = config
  const userDocument = () => ({
    scope: 'user',
    path: '/home/.dsh/pstack-models.json',
    exists: true,
    config: disk,
    sourceVersion,
    error: null,
    envOverride: null,
    effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
    shadowedBy: null,
    openProject: projects.length > 0 ? projects[0].path : null,
    projects,
    selectionEnabled: true,
    routes,
  })
  return {
    requests,
    puts,
    impl: async (url, init = {}) => {
      requests.push(`${init.method ?? 'GET'} ${url}`)
      if ((init.method ?? 'GET') === 'PUT') {
        puts.push(JSON.parse(init.body))
        disk = JSON.parse(init.body).config
        return { ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: disk }) }
      }
      const params = new URL(url, 'http://x').searchParams
      if (failProject !== undefined && params.get('project') === failProject) {
        return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
      }
      if (params.get('scope') === 'project') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...userDocument(),
            scope: 'project',
            path: `${params.get('project')}/.dsh/pstack-models.json`,
            openProject: params.get('project'),
            exists: false,
            config: null,
            sourceVersion: null,
            effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
          }),
        }
      }
      return { ok: true, status: 200, json: async () => userDocument() }
    },
  }
}

test('a session switch with no host click keeps the dirty draft', async () => {
  const fetch = userFileFetch()
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the edit is in the draft')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()

  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the edit stays after the main view switched sessions')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays dirty',
  )
  assert.deepEqual(page.confirmCalls, [], 'the silent session switch prompts nothing')
  assert.ok(
    fetch.requests.some(request => request.includes('session=session-b')),
    'the page still refreshes the catalog for the new session',
  )
  page.unmount()
})

const PROJECT_CONFIG = {
  version: 2,
  activeProfile: 'proj',
  profiles: { proj: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
}

function editEffort(page, value) {
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), value)
}

function effortValue(page) {
  return selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value
}

function restoreNotice(page) {
  return findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-notice')
    && node.children.join('') === 'draftRestored')[0]
}

function reloadButton(page) {
  return findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'reload')[0]
}

test('a dirty draft survives an unmount with no click and restores on remount', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  page.unmount()
  assert.equal(page.confirmCalls.length, 0, 'the unmount asks nothing')
  assert.equal(storage.length, 1, 'the edit wrote one stored draft')

  const next = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await next.settle()
  assert.equal(effortValue(next), 'low', 'the stored draft is back')
  assert.ok(restoreNotice(next), 'the restore notice is visible')
  assert.ok(
    findElements(next.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the restored draft is dirty',
  )
  assert.equal(next.confirmCalls.length, 0, 'the restore asks nothing')
  next.unmount()
})

test('a different file path restores no draft and a stored draft waits for its path', async () => {
  const storage = createSessionStorage()
  const project = projectFileFetch({ config: PROJECT_CONFIG })
  const first = mountModelsPage({ fetch: project.impl, confirm: () => true, sessionStorage: storage })
  await first.settle()
  editEffort(first, 'low')
  await first.settle()
  first.unmount()
  assert.equal(storage.length, 1, 'the project path keeps one stored draft')

  const fetch = userFileFetch({ projects: [{ path: '/proj', title: 'proj' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  assert.equal(effortValue(page), 'high', 'the user file loads without the project draft')
  assert.equal(restoreNotice(page), undefined, 'a draft for another path is not offered')
  assert.equal(pagePath(page), '/home/.dsh/pstack-models.json', 'the page opens on the effective file, not the left scope')

  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeProject')[0].props.onClick()
  await page.settle()
  assert.equal(pagePath(page), '/proj/.dsh/pstack-models.json', 'the stored draft is waited for its own path')
  assert.equal(effortValue(page), 'low', 'the project path restores its own stored draft')
  assert.ok(restoreNotice(page), 'the restore notice is visible')
  page.unmount()
})

test('a different session id for the same path restores the draft', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const first = mountModelsPage({
    fetch: fetch.impl, confirm: () => false, sessionStorage: storage, useSessions: () => ({ id: 'session-a' }),
  })
  await first.settle()
  editEffort(first, 'low')
  await first.settle()
  first.unmount()

  const second = mountModelsPage({
    fetch: fetch.impl, confirm: () => false, sessionStorage: storage, useSessions: () => ({ id: 'session-b' }),
  })
  await second.settle()
  assert.equal(effortValue(second), 'low', 'a draft made before the new session is back')
  assert.ok(restoreNotice(second), 'the restore notice is visible')
  assert.ok(
    fetch.requests.some(request => request.includes('session=session-b')),
    'the remount asks the new session for the catalog',
  )
  second.unmount()
})

test('a restore keeps the stored pointer and overwrites a moved disk silently', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }
  const inner = mutableDiskFetch(config)
  const storage = createSessionStorage()
  const first = mountModelsPage({ fetch: inner.impl, confirm: () => true, sessionStorage: storage })
  await first.settle()
  clickProfile(first, 'cheap')
  await first.settle()
  assert.equal(activeProfileName(first), 'cheap', 'the clean switch moved the pointer on its write')
  editEffort(first, 'low')
  await first.settle()
  assert.equal(storage.length, 1, 'the dirty draft keeps its stored mirror')
  first.unmount()

  inner.setDisk({
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'q', model: 'm2', reasoning_effort: 'high' } } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  })
  const second = mountModelsPage({ fetch: inner.impl, confirm: () => false, sessionStorage: storage })
  await second.settle()
  assert.equal(activeProfileName(second), 'cheap', 'the restore keeps the stored pointer')
  assert.equal(effortValue(second), 'low', 'the restore keeps the content edit')
  assert.ok(restoreNotice(second), 'the restored draft shows the notice')
  assert.equal(second.confirmCalls.length, 0, 'the restore asks nothing')

  saveButton(second).props.onClick()
  await second.settle()
  assert.deepEqual(second.confirmCalls, [], 'the save over the moved disk asks nothing')
  assert.equal(inner.puts.length, 2, 'the switch write and the save are the only writes')
  assert.equal(inner.puts[1].config.activeProfile, 'cheap', 'the save lands the stored pointer')
  assert.equal(inner.puts[1].config.profiles.cheap.routes['bug-fix'].reasoning_effort, 'low', 'the save lands the content edit')
  assert.deepEqual(statusTexts(second), ['saveSuccess'], 'the save completes')
  assert.equal(storage.length, 0, 'the save clears the stored draft')
  second.unmount()
})

test('a restored draft overwrites an external change silently', async () => {
  const external = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'q', model: 'm2', reasoning_effort: 'high' } } } },
  }
  const fetch = mutableDiskFetch(USER_CONFIG)
  const storage = createSessionStorage()
  const first = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await first.settle()
  editEffort(first, 'low')
  await first.settle()
  first.unmount()
  assert.equal(storage.length, 1, 'the edit stored its draft')

  fetch.setDisk(external)
  const second = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await second.settle()
  assert.equal(effortValue(second), 'low', 'the stored draft restores')
  assert.ok(restoreNotice(second), 'the restore notice is visible')
  assert.equal(second.confirmCalls.length, 0, 'the restore asks nothing')

  saveButton(second).props.onClick()
  await second.settle()
  assert.deepEqual(second.confirmCalls, [], 'the save over the external change asks nothing')
  assert.equal(fetch.puts.length, 1, 'the save writes the draft without a check request')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the save lands the stored edit')
  assert.equal(storage.length, 0, 'the save clears the stored draft')
  second.unmount()
})

test('a restored draft saves silently when the file is unchanged', async () => {
  const fetch = mutableDiskFetch(USER_CONFIG)
  const storage = createSessionStorage()
  const first = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await first.settle()
  editEffort(first, 'low')
  await first.settle()
  first.unmount()

  const second = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await second.settle()
  assert.equal(effortValue(second), 'low', 'the stored draft restores')
  saveButton(second).props.onClick()
  await second.settle()
  assert.deepEqual(second.confirmCalls, [], 'an unchanged file saves silently')
  assert.equal(fetch.puts.length, 1, 'the save writes the draft')
  assert.equal(storage.length, 0, 'the save clears the stored draft')
  second.unmount()
})

test('an in-place same-file project change shows no restore notice and keeps the editing state', async () => {
  const fetch = userFileFetch({ projects: [{ path: '/one', title: 'one' }, { path: '/two', title: 'two' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  choose(projectSelect(page), '/two')
  await page.settle()
  assert.equal(restoreNotice(page), undefined, 'a same-file project change presents no restored draft')
  assert.equal(effortValue(page), 'low', 'the draft survives the project change')
  assert.equal(
    findElements(page.tree(), node => node.type === 'input')[0].props.value,
    'cheap',
    'the typed name survives the project change',
  )
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays dirty',
  )
  assert.deepEqual(page.confirmCalls, [], 'the same-file project change asks nothing')

  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save reports success')

  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  choose(projectSelect(page), '/one')
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the saved status survives the next project change')
  assert.equal(
    findElements(page.tree(), node => node.type === 'input')[0].props.value,
    'cheap',
    'the typed name survives the next project change',
  )
  assert.equal(restoreNotice(page), undefined, 'no restore notice appears after the save')
  page.unmount()
})

test('a session change on the mounted page shows no restore notice', async () => {
  const fetch = userFileFetch()
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, useSessions: () => session })
  await page.settle()
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'y' } })
  await page.settle()
  assert.equal(restoreNotice(page), undefined, 'a session change on the mounted page presents no restored draft')
  assert.equal(effortValue(page), 'low', 'the draft survives the session change')
  assert.equal(
    findElements(page.tree(), node => node.type === 'input')[0].props.value,
    'y',
    'the typed name survives the session change',
  )
  assert.ok(
    fetch.requests.some(request => request.includes('session=session-b')),
    'the page still refreshes the catalog for the new session',
  )
  page.unmount()
})

test('a same-path refresh keeps the dirty draft and a save overwrites the external change', async () => {
  const fetch = mutableDiskFetch(USER_CONFIG)
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  const external = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'q', model: 'm2', reasoning_effort: 'high' } } } },
  }
  fetch.setDisk(external)
  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(effortValue(page), 'low', 'the refresh keeps the draft')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the refresh keeps the draft dirty',
  )

  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the save over the external change asks nothing')
  assert.equal(fetch.puts.length, 1, 'the save writes the draft without a check request')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the save overwrites the external edit')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page is clean after the save',
  )
  page.unmount()
})

test('a successful save clears the stored draft', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(storage.length, 0, 'the save removes the stored draft')

  const next = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await next.settle()
  assert.equal(effortValue(next), 'low', 'the saved value comes from the file')
  assert.equal(restoreNotice(next), undefined, 'no draft is offered back after a save')
  next.unmount()
})

const TWO_ROLE_CONFIG = {
  version: 2,
  activeProfile: 'a',
  profiles: {
    a: {
      routes: {
        'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' },
        'swarm workers': { provider: 'p', model: 'm', reasoning_effort: 'high' },
      },
    },
  },
}

function heldPutFetch({ config }) {
  const fetch = userFileFetch({ config })
  let releasePut
  const gate = new Promise(resolve => { releasePut = resolve })
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const response = await fetch.impl(url, init)
      await gate
      return response
    }
    return fetch.impl(url, init)
  }
  return { requests: fetch.requests, puts: fetch.puts, impl, releasePut: () => releasePut() }
}

test('a session change during a save keeps the form read-only and the newer draft', async () => {
  const storage = createSessionStorage()
  const fetch = heldPutFetch({ config: TWO_ROLE_CONFIG })
  let session = { id: 'session-a' }
  const page = mountModelsPage({
    fetch: fetch.impl, confirm: () => true, sessionStorage: storage, useSessions: () => session,
  })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saving'], 'the PUT is pending')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(
    selectByLabel(page.tree(), 'swarm workers: effortColumn').props.disabled,
    true,
    'a session change does not re-enable editing during the save',
  )
  assert.equal(
    findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'saving')[0].props.disabled,
    true,
    'the save stays pending',
  )

  choose(selectByLabel(page.tree(), 'swarm workers: effortColumn'), 'low')
  await page.settle()
  assert.equal(storage.length, 1, 'the newer draft is stored')

  fetch.releasePut()
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save completes')
  assert.equal(selectByLabel(page.tree(), 'swarm workers: effortColumn').props.value, 'high', 'the page shows the saved values')
  assert.equal(
    fetch.puts[0].config.profiles.a.routes['swarm workers'].reasoning_effort,
    'high',
    'the save wrote the values the page held at save time',
  )
  assert.equal(storage.length, 1, 'the save completion keeps the newer stored draft')

  page.unmount()
  const next = mountModelsPage({
    fetch: fetch.impl, confirm: () => true, sessionStorage: storage, useSessions: () => session,
  })
  await next.settle()
  assert.equal(selectByLabel(next.tree(), 'swarm workers: effortColumn').props.value, 'low', 'the remount offers the newer draft back')
  assert.ok(restoreNotice(next), 'the newer draft is restored with a notice')
  next.unmount()
})

test('a save that completes after an unmount keeps the newer page draft', async () => {
  const storage = createSessionStorage()
  const fetch = heldPutFetch({ config: TWO_ROLE_CONFIG })
  const first = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await first.settle()
  choose(selectByLabel(first.tree(), 'bug-fix: effortColumn'), 'low')
  await first.settle()
  saveButton(first).props.onClick()
  await first.settle()
  first.unmount()

  const second = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await second.settle()
  choose(selectByLabel(second.tree(), 'swarm workers: effortColumn'), 'low')
  await second.settle()
  assert.equal(storage.length, 1, 'the newer page keeps its stored draft')
  assert.equal(selectByLabel(second.tree(), 'swarm workers: effortColumn').props.value, 'low', 'the newer page shows its draft')

  fetch.releasePut()
  await second.settle()
  assert.equal(storage.length, 1, 'the old save completion does not delete the newer draft')
  assert.equal(selectByLabel(second.tree(), 'swarm workers: effortColumn').props.value, 'low', 'the newer page keeps showing its draft')
  second.unmount()

  const third = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await third.settle()
  assert.equal(selectByLabel(third.tree(), 'swarm workers: effortColumn').props.value, 'low', 'the newer draft is offered back on the next open')
  third.unmount()
})

test('a failed switch after an unmount keeps the newer page draft', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }
  const inner = mutableDiskFetch(config)
  let failPut = false
  let releasePut = null
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const verdict = await new Promise(resolve => { releasePut = () => resolve(failPut ? 'fail' : 'pass') })
      if (verdict === 'fail') {
        return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
      }
    }
    return inner.impl(url, init)
  }
  const storage = createSessionStorage()
  const first = mountModelsPage({ fetch: impl, confirm: () => false, sessionStorage: storage })
  await first.settle()
  clickProfile(first, 'cheap')
  await first.settle()
  assert.equal(activeProfileName(first), 'large', 'the page keeps the file pointer while the write is in flight')
  assert.equal(storage.length, 0, 'a clean switch stores no draft while the write is in flight')
  first.unmount()

  const second = mountModelsPage({ fetch: impl, confirm: () => false, sessionStorage: storage })
  await second.settle()
  editEffort(second, 'low')
  await second.settle()
  assert.equal(storage.length, 1, 'the newer page stored its draft')

  failPut = true
  releasePut()
  await second.settle()
  assert.equal(storage.length, 1, 'the stale revert does not delete the newer stored draft')
  assert.deepEqual(JSON.parse(storage.getItem(storage.key(0))).config, {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'low' } } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }, 'the stored draft keeps the newer edit')

  const third = mountModelsPage({ fetch: impl, confirm: () => false, sessionStorage: storage })
  await third.settle()
  assert.equal(effortValue(third), 'low', 'the newer draft is offered back')
  assert.equal(activeProfileName(third), 'large', 'the newer draft restores with the unswitched pointer')
  third.unmount()
})

test('a cancelled reload keeps the stored draft', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  reloadButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['reloadConfirm'], 'the reload asks before it discards')
  assert.equal(effortValue(page), 'low', 'the cancel keeps the draft')
  assert.equal(storage.length, 1, 'the cancel keeps the stored draft')
  page.unmount()

  const next = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await next.settle()
  assert.equal(effortValue(next), 'low', 'the kept draft is offered back')
  assert.ok(restoreNotice(next), 'the restore notice is visible')
  next.unmount()
})

test('a confirmed reload clears the stored draft before the load', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  assert.equal(storage.length, 1, 'the edit wrote one stored draft')
  reloadButton(page).props.onClick()
  await page.settle()
  assert.equal(effortValue(page), 'high', 'the reload returns the page to the file')
  assert.equal(restoreNotice(page), undefined, 'the cleared draft does not restore over the reload')
  assert.equal(storage.length, 0, 'the confirmed discard removes the stored draft')
  page.unmount()
})

test('a confirmed scope change discards the old draft and another path restores its own', async () => {
  const storage = createSessionStorage()
  const project = projectFileFetch({ config: PROJECT_CONFIG })
  const first = mountModelsPage({ fetch: project.impl, confirm: () => true, sessionStorage: storage })
  await first.settle()
  editEffort(first, 'low')
  await first.settle()
  first.unmount()

  const fetch = userFileFetch({ projects: [{ path: '/proj', title: 'proj' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  assert.equal(storage.length, 2, 'each path keeps its own stored draft')

  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeProject')[0].props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the scope switch asks before it discards')
  assert.equal(pagePath(page), '/proj/.dsh/pstack-models.json', 'the project file is loaded')
  assert.equal(effortValue(page), 'low', 'the project path restores its own stored draft')
  assert.ok(restoreNotice(page), 'the restored draft shows the notice')
  assert.equal(storage.length, 1, 'the discarded user draft is gone')

  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeUser')[0].props.onClick()
  await page.settle()
  assert.equal(pagePath(page), '/home/.dsh/pstack-models.json')
  assert.equal(effortValue(page), 'high', 'the user file reloads without its discarded draft')
  assert.equal(restoreNotice(page), undefined, 'no notice for the discarded draft')
  assert.equal(storage.length, 0, 'the confirmed switch back discards the project draft too')
  page.unmount()
})

test('a cancelled scope switch keeps the draft and the selection', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch({ projects: [{ path: '/proj', title: 'proj' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeProject')[0].props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the scope switch asks before it discards')
  assert.equal(pagePath(page), '/home/.dsh/pstack-models.json', 'the cancelled switch keeps the selection')
  assert.equal(effortValue(page), 'low', 'the cancelled switch keeps the draft')
  assert.equal(storage.length, 1, 'the cancelled switch keeps the stored draft')
  page.unmount()

  const next = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await next.settle()
  assert.ok(restoreNotice(next), 'the kept draft is offered back')
  next.unmount()
})

test('a clean draft does not restore', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  editEffort(page, 'high')
  await page.settle()
  assert.equal(storage.length, 0, 'a draft equal to the file is not kept')
  page.unmount()

  const next = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await next.settle()
  assert.equal(effortValue(next), 'high', 'the file value loads')
  assert.equal(restoreNotice(next), undefined, 'no notice for a clean draft')
  next.unmount()
})

test('corrupted stored JSON is ignored and removed', async () => {
  const storage = createSessionStorage()
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  page.unmount()

  storage.setItem(storage.key(0), '{oops')
  const broken = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await broken.settle()
  assert.equal(effortValue(broken), 'high', 'the invalid value is ignored')
  assert.equal(restoreNotice(broken), undefined, 'the invalid value shows no notice')
  assert.equal(storage.length, 0, 'the invalid value is removed')
  broken.unmount()

  const seeded = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await seeded.settle()
  editEffort(seeded, 'low')
  await seeded.settle()
  seeded.unmount()
  storage.setItem(storage.key(0), JSON.stringify({ version: 99, config: USER_CONFIG }))
  const unknown = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await unknown.settle()
  assert.equal(effortValue(unknown), 'high', 'an unknown envelope version is ignored')
  assert.equal(storage.length, 0, 'the unknown envelope is removed')
  unknown.unmount()
})

test('a throwing storage never breaks the page', async () => {
  const blocked = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
    removeItem() { throw new Error('blocked') },
  }
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: blocked })
  await page.settle()
  assert.equal(effortValue(page), 'high', 'the page loads without storage')
  editEffort(page, 'low')
  await page.settle()
  assert.equal(effortValue(page), 'low', 'the edit still lands')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft is dirty',
  )
  assert.equal(restoreNotice(page), undefined, 'no restore happens without storage')
  page.unmount()
})

test('a user-scope project change keeps the in-memory draft without storage', async () => {
  const blocked = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
    removeItem() { throw new Error('blocked') },
  }
  const fetch = userFileFetch({ projects: [{ path: '/one', title: 'one' }, { path: '/two', title: 'two' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: blocked })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  choose(projectSelect(page), '/two')
  await page.settle()
  assert.equal(effortValue(page), 'low', 'the dirty in-memory draft survives the same-file project change')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays dirty without storage',
  )
  assert.deepEqual(page.confirmCalls, [], 'the same-file project change asks nothing')
  page.unmount()
})

test('a restored draft is validated against the current session catalog', async () => {
  const storage = createSessionStorage()
  const wide = userFileFetch({
    routes: [
      CATALOG_ROUTE,
      { provider: 'q', providerName: 'Q', model: 'qm', modelName: 'QM', efforts: ['low'], defaultEffort: 'low' },
    ],
  })
  const page = mountModelsPage({ fetch: wide.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  choose(providerSelect(page, 'bug-fix'), 'q')
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: modelColumn'), 'qm')
  await page.settle()
  page.unmount()

  const narrow = userFileFetch()
  const next = mountModelsPage({ fetch: narrow.impl, confirm: () => true, sessionStorage: storage })
  await next.settle()
  assert.equal(providerSelect(next, 'bug-fix').props.value, 'q', 'the restored draft keeps its route')
  assert.equal(saveButton(next).props.disabled, true, 'an unauthorized restored route blocks the save')
  assert.ok(
    findElements(next.tree(), node => String(node.props.className ?? '').includes('pstack-models-tagError')
      && node.children.join('') === 'invalidRoute')[0],
    'the restored route is marked invalid',
  )
  next.unmount()
})

test('no document leave listener runs, even with a dirty draft', async () => {
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  assert.equal(page.documentListeners.has('click'), false, 'a clean draft installs no click listener')
  assert.equal(page.windowListeners.has('beforeunload'), false, 'a clean draft installs no beforeunload listener')

  editEffort(page, 'low')
  await page.settle()
  assert.equal(page.documentListeners.has('click'), false, 'a dirty draft installs no document click guard')
  assert.equal(page.documentListeners.has('keydown'), false, 'a dirty draft installs no document keydown guard')
  assert.equal(typeof page.windowListeners.get('beforeunload'), 'function', 'a dirty draft still warns on a tab close')

  page.unmount()
  assert.equal(page.windowListeners.has('beforeunload'), false, 'unmount removes the beforeunload listener')
})

test('the restore notice is localized in both dictionaries', () => {
  const { module } = loadClient()
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.equal(dicts.en.draftRestored, 'An earlier draft of this file was restored.')
  assert.equal(dicts.zh.draftRestored, '已恢复该文件的早期草稿。')
})

test('the page asks for the catalog of the session the main view retains', async () => {
  const fetch = userFileFetch()
  const useSessions = selector => selector({
    byId: {
      'session-1': { id: 'session-1', retainedBy: { mainView: 1 } },
      'session-2': { id: 'session-2', retainedBy: {} },
    },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, useSessions })
  await page.settle()
  assert.ok(
    fetch.requests.length > 0 && fetch.requests.every(request => request.includes('session=session-1')),
    'every GET names the session the main view retains',
  )

  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'save')[0].props.onClick()
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'the save left the page')
  assert.equal(fetch.puts[0].session, 'session-1', 'the save validates against the same session catalog')
  page.unmount()
})

test('a page without a session seat requests no session catalog', async () => {
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  assert.ok(
    fetch.requests.length > 0 && fetch.requests.every(request => !request.includes('session=')),
    'a host without the useSessions seat keeps working without a session',
  )
  page.unmount()
})

test('the page opens on the existing user file when the project file is missing', async () => {
  const fetch = userFileFetch({ projects: [{ path: '/proj', title: 'proj' }] })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  const pressedScope = findElements(page.tree(), node => node.type === 'button'
    && String(node.props.className ?? '').includes('pstack-models-scopeButton'))
    .filter(button => button.props['aria-pressed'] === true)
    .map(button => button.children.join(''))
  assert.deepEqual(pressedScope, ['scopeUser'], 'the page opens on the user file the response calls effective')
  assert.deepEqual(profileNames(page), ['large'], 'the loaded user profiles are visible without a scope click')
  assert.equal(pagePath(page), '/home/.dsh/pstack-models.json')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'high')

  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeProject')[0].props.onClick()
  await page.settle()
  assert.deepEqual(profileNames(page), [], 'the missing project file shows the empty state when the user selects it')
  assert.equal(pagePath(page), '/proj/.dsh/pstack-models.json')
  page.unmount()
})

test('the page opens on the project file when that file wins', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'proj', profiles: { proj: { routes: { 'bug-fix': 'inherit-parent' } } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  const pressedScope = findElements(page.tree(), node => node.type === 'button'
    && String(node.props.className ?? '').includes('pstack-models-scopeButton'))
    .filter(button => button.props['aria-pressed'] === true)
    .map(button => button.children.join(''))
  assert.deepEqual(pressedScope, ['scopeProject'], 'the page opens on the project file when it is effective')
  assert.deepEqual(profileNames(page), ['proj'])
  assert.equal(pagePath(page), '/proj/.dsh/pstack-models.json')
  page.unmount()
})

function sessionCwdDeps({ projects, userFile }) {
  return {
    readConfig,
    writeConfig,
    catalog: { selectionEnabled: true, routes: [CATALOG_ROUTE] },
    projects,
    envOverride: () => null,
    projectFile: project => join(project, '.dsh', 'pstack-models.json'),
    userFile,
    exists: path => existsSync(path),
    isDirectory: path => {
      try {
        return statSync(path).isDirectory()
      } catch {
        return false
      }
    },
  }
}

test('the page opens on the session cwd workspace, not the first registry entry', async t => {
  await withEnv({ PSTACK_DSH_ROUTES: undefined }, async () => {
    const cases = [
      ['both workspaces hold a project file', true],
      ['only the session workspace holds a project file', false],
    ]
    for (const [label, firstWorkspaceHasFile] of cases) {
      const root = mkdtempSync(join(tmpdir(), 'pstack-session-cwd-'))
      t.after(() => rmSync(root, { recursive: true, force: true }))
      const first = join(root, 'workspace-A')
      const session = join(root, 'workspace-B')
      const home = join(root, 'home')
      for (const directory of [first, session, home]) mkdirSync(join(directory, '.dsh'), { recursive: true })
      if (firstWorkspaceHasFile) {
        writeFileSync(join(first, '.dsh', 'pstack-models.json'), JSON.stringify({
          version: 2, activeProfile: 'from-a', profiles: { 'from-a': { routes: {} } },
        }))
      }
      writeFileSync(join(session, '.dsh', 'pstack-models.json'), JSON.stringify({
        version: 2, activeProfile: 'from-b', profiles: { 'from-b': { routes: {} } },
      }))
      const requests = []
      const deps = sessionCwdDeps({
        projects: [{ path: first, title: 'workspace-A' }, { path: session, title: 'workspace-B' }],
        userFile: () => join(home, '.dsh', 'pstack-models.json'),
      })
      const fetch = async (url, init = {}) => {
        requests.push(`${init.method ?? 'GET'} ${url}`)
        const { status, body } = await handleModelsApi({ method: init.method ?? 'GET', url, body: init.body }, deps)
        return { ok: status >= 200 && status < 300, status, json: async () => body }
      }
      const useSessions = selector => selector({
        byId: { 'session-b': { id: 'session-b', cwd: session, retainedBy: { mainView: 1 } } },
      })
      const page = mountModelsPage({ fetch, confirm: () => true, useSessions })
      await page.settle()

      assert.ok(
        requests.length > 0 && requests[0].includes(`cwd=${encodeURIComponent(session)}`),
        `${label}: the first request names the session cwd`,
      )
      assert.ok(
        requests.every(request => !request.includes(encodeURIComponent(first))),
        `${label}: no request asks for the first registry workspace`,
      )
      assert.equal(pagePath(page), routesFile(session), `${label}: the page opens on the file the skill loader reads`)
      assert.deepEqual(pressedScopes(page), ['scopeProject'], `${label}: the project scope is pressed`)
      page.unmount()
    }
  })
})

function statusTexts(page) {
  return findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-statusLine'))
    .map(node => node.children.join(''))
}

test('a new edit clears the saved status', async () => {
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'save')[0].props.onClick()
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save reports success')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the saved draft is clean',
  )

  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'high')
  await page.settle()
  assert.deepEqual(statusTexts(page), [], 'the footer no longer claims the current draft is saved')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the new edit marks the draft dirty',
  )
  page.unmount()
})

test('a failed refresh keeps the draft, the picked project, and the error', async () => {
  const fetch = userFileFetch({
    projects: [{ path: '/live', title: 'live' }, { path: '/gone', title: 'gone' }],
    failProject: '/gone',
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeUser')[0].props.onClick()
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the user-scope edit is in the draft')

  const confirmsBefore = page.confirmCalls.length
  const projectSelect = findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0]
  choose(projectSelect, '/gone')
  await page.settle()

  assert.equal(page.confirmCalls.length, confirmsBefore, 'the no-confirm project switch asks nothing')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn')?.props.value, 'low', 'the failed refresh keeps the draft')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays dirty',
  )
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-statusError'))[0],
    'the load error stays visible',
  )
  assert.equal(
    findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0].props.value,
    '/gone',
    'the page keeps the picked project instead of reverting',
  )
  page.unmount()
})

function pressedScopes(page) {
  return findElements(page.tree(), node => node.type === 'button'
    && String(node.props.className ?? '').includes('pstack-models-scopeButton'))
    .filter(button => button.props['aria-pressed'] === true)
    .map(button => button.children.join(''))
}

function projectSelect(page) {
  return findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0]
}

test('a failed project load reverts the pick and never writes the other file', async () => {
  const projectA = '/proj-a'
  const projectB = '/proj-b'
  const fileA = `${projectA}/.dsh/pstack-models.json`
  const fileB = `${projectB}/.dsh/pstack-models.json`
  const configA = { version: 2, activeProfile: 'a', profiles: { a: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } } }
  const configB = { version: 2, activeProfile: 'b', profiles: { b: { routes: { 'bug-fix': 'inherit-parent' } } } }
  const projects = [{ path: projectA, title: 'a' }, { path: projectB, title: 'b' }]
  const puts = []
  let diskB = plain(configB)
  let failProjectB = false
  const doc = (scope, path, config, exists) => ({
    scope, path, exists, config, sourceVersion: exists ? 2 : null, error: null, envOverride: null,
    effective: { scope: 'project', path: fileA },
    shadowedBy: null, openProject: projectA, projects, selectionEnabled: true, routes: [CATALOG_ROUTE],
  })
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      if (body.project === projectB) diskB = body.config
      return { ok: true, status: 200, json: async () => ({ path: body.project === projectB ? fileB : fileA, config: body.config }) }
    }
    const params = new URL(url, 'http://x').searchParams
    if (params.get('scope') === 'project') {
      const project = params.get('project')
      if (project === projectB) {
        if (failProjectB) return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
        return { ok: true, status: 200, json: async () => doc('project', fileB, configB, true) }
      }
      return { ok: true, status: 200, json: async () => doc('project', fileA, configA, true) }
    }
    return { ok: true, status: 200, json: async () => doc('user', '/home/.dsh/pstack-models.json', null, false) }
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => true })
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the page opens on project a')
  editEffort(page, 'low')
  await page.settle()

  failProjectB = true
  choose(projectSelect(page), projectB)
  await page.settle()

  assert.equal(projectSelect(page).props.value, projectA, 'the failed load reverts the pick')
  assert.equal(pagePath(page), fileA, 'the footer keeps the loaded file')
  assert.equal(effortValue(page), 'high', 'the confirmed discard does not leave a live draft')

  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'only the switch asked anything')
  assert.equal(puts.length, 0, 'no save leaves the page')
  assert.deepEqual(diskB, plain(configB), 'project b keeps its own config')
  page.unmount()
})

test('a failed scope switch reverts the scope and saves nothing into the other file', async () => {
  const fileA = '/proj/.dsh/pstack-models.json'
  const configA = { version: 2, activeProfile: 'a', profiles: { a: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } } }
  const projects = [{ path: '/proj', title: 'proj' }]
  const puts = []
  let failUserGet = false
  const doc = (scope, path, config, exists) => ({
    scope, path, exists, config, sourceVersion: exists ? 2 : null, error: null, envOverride: null,
    effective: { scope: 'project', path: fileA },
    shadowedBy: null, openProject: '/proj', projects, selectionEnabled: true, routes: [CATALOG_ROUTE],
  })
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      return { ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: body.config }) }
    }
    const params = new URL(url, 'http://x').searchParams
    if (params.get('scope') === 'user') {
      if (failUserGet) return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
      return { ok: true, status: 200, json: async () => doc('user', '/home/.dsh/pstack-models.json', null, false) }
    }
    return { ok: true, status: 200, json: async () => doc('project', fileA, configA, true) }
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => true })
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the page opens on the project file')
  editEffort(page, 'low')
  await page.settle()

  failUserGet = true
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'scopeUser')[0].props.onClick()
  await page.settle()

  assert.deepEqual(pressedScopes(page), ['scopeProject'], 'the failed switch reverts the scope')
  assert.equal(pagePath(page), fileA, 'the footer keeps the loaded file')
  assert.equal(effortValue(page), 'high', 'the confirmed discard does not leave a live draft')

  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'only the switch asked anything')
  assert.equal(puts.length, 0, 'no save leaves the page')
  page.unmount()
})

test('a vanished project keeps the user-scope draft through the redirect', async () => {
  let projects = [{ path: '/live', title: 'live' }, { path: '/gone', title: 'gone' }]
  const requests = []
  let gets = 0
  const fetchImpl = async (url, init = {}) => {
    requests.push(`${init.method ?? 'GET'} ${url}`)
    gets += 1
    if (gets === 3) projects = [{ path: '/live', title: 'live' }]
    return {
      ok: true,
      status: 200,
      json: async () => ({
        scope: 'user',
        path: '/home/.dsh/pstack-models.json',
        exists: true,
        config: USER_CONFIG,
        sourceVersion: 2,
        error: null,
        envOverride: null,
        effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
        shadowedBy: null,
        openProject: projects[0].path,
        projects,
        selectionEnabled: true,
        routes: [CATALOG_ROUTE],
      }),
    }
  }
  const page = mountModelsPage({ fetch: fetchImpl, confirm: () => true })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the user-scope edit is in the draft')

  const confirmsBefore = page.confirmCalls.length
  const projectSelect = findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0]
  choose(projectSelect, '/gone')
  await page.settle()

  assert.equal(page.confirmCalls.length, confirmsBefore, 'the keep-draft pick asks nothing')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn')?.props.value, 'low', 'the redirect keeps the edit')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays dirty',
  )
  assert.equal(
    findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === undefined)[0].props.value,
    '/live',
    'the page lands on a live project',
  )
  assert.ok(
    requests.some(request => request.includes('project=%2Fgone')) && requests.some(request => request.endsWith('project=%2Flive')),
    'the stale pick redirects to a live project',
  )
  page.unmount()
})

function registryLoopFetch({ disk, puts, requests }) {
  const projectOld = '/proj-old'
  const projectNew = '/proj-new'
  const fileOld = `${projectOld}/.dsh/pstack-models.json`
  let registry = [{ path: projectOld, title: 'old' }, { path: projectNew, title: 'new' }]
  const doc = () => ({
    scope: 'project', path: fileOld, exists: true, config: disk(), sourceVersion: 2, error: null,
    envOverride: null, effective: { scope: 'project', path: fileOld }, shadowedBy: null, openProject: projectOld,
    projects: registry, selectionEnabled: true, routes: [CATALOG_ROUTE],
  })
  return {
    projectOld,
    projectNew,
    fileOld,
    dropOld: () => { registry = [{ path: projectNew, title: 'new' }] },
    impl: async (url, init = {}) => {
      requests.push(`${init.method ?? 'GET'} ${url}`)
      if (requests.length > 25) return new Promise(() => {})
      if ((init.method ?? 'GET') === 'PUT') {
        const body = JSON.parse(init.body)
        puts.push(body)
        return { ok: true, status: 200, json: async () => ({ path: fileOld, config: body.config }) }
      }
      const params = new URL(url, 'http://x').searchParams
      if (params.get('scope') === 'project') {
        if (params.get('project') === projectNew) {
          return { ok: false, status: 400, json: async () => ({ error: { code: 'INVALID_PROJECT', message: 'project must be an existing directory' } }) }
        }
        return { ok: true, status: 200, json: async () => doc() }
      }
      return { ok: true, status: 200, json: async () => ({ ...doc(), scope: 'user', path: '/home/.dsh/pstack-models.json', exists: false, config: null, sourceVersion: null }) }
    },
  }
}

test('a failed load after a reconcile settles on the loaded file instead of looping', async () => {
  const requests = []
  const fetch = registryLoopFetch({
    disk: () => ({ version: 2, activeProfile: 'old', profiles: { old: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } } }),
    puts: [],
    requests,
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  assert.equal(pagePath(page), fetch.fileOld, 'the page opens on the old project')
  const loaded = requests.length

  fetch.dropOld()
  reloadButton(page).props.onClick()
  await page.settle()
  const afterFailure = requests.length
  await page.settle()
  assert.equal(requests.length, afterFailure, 'the failed load is the last request')
  assert.equal(afterFailure - loaded, 2, 'the reload tries the old pick, then the reconciled new pick, once each')
  assert.ok(requests[afterFailure - 2].endsWith(`project=${encodeURIComponent(fetch.projectOld)}`), 'the reload starts at the picked old project')
  assert.ok(requests[afterFailure - 1].endsWith(`project=${encodeURIComponent(fetch.projectNew)}`), 'the reconcile tries the new project once')

  assert.equal(projectSelect(page).props.value, fetch.projectOld, 'the settle keeps the loaded project selected')
  assert.equal(pagePath(page), fetch.fileOld, 'the footer keeps the loaded file')
  assert.deepEqual(profileNames(page), ['old'], 'the page keeps the loaded file content')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-statusError'))[0],
    'the failed load leaves a visible error',
  )
  assert.equal(
    findElements(page.tree(), node => node.props.className === 'pstack-models-status').length,
    0,
    'the page does not stay at loading',
  )
  page.unmount()
})

test('the state settled after the loop saves into the loaded file only', async () => {
  const requests = []
  const puts = []
  const configOld = { version: 2, activeProfile: 'old', profiles: { old: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } } }
  let disk = plain(configOld)
  const fetch = registryLoopFetch({ disk: () => disk, puts, requests })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  fetch.dropOld()
  reloadButton(page).props.onClick()
  await page.settle()
  assert.equal(projectSelect(page).props.value, fetch.projectOld, 'the settle keeps the loaded project selected')

  editEffort(page, 'low')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the unchanged file saves without a confirm')
  assert.equal(puts.length, 1, 'one save leaves the page')
  assert.equal(puts[0].scope, 'project')
  assert.equal(puts[0].project, fetch.projectOld, 'the save writes the loaded project, not the failed pick')
  assert.equal(puts[0].config.profiles.old.routes['bug-fix'].reasoning_effort, 'low', 'the save writes the page draft')
  page.unmount()
})

function projectFileFetch({ config, routes = [CATALOG_ROUTE] } = {}) {
  const requests = []
  let disk = config
  const document = () => ({
    scope: 'project',
    path: '/proj/.dsh/pstack-models.json',
    exists: true,
    config: disk,
    sourceVersion: 2,
    error: null,
    envOverride: null,
    effective: { scope: 'project', path: '/proj/.dsh/pstack-models.json' },
    shadowedBy: null,
    openProject: '/proj',
    projects: [{ path: '/proj', title: 'proj' }],
    selectionEnabled: true,
    routes,
  })
  return {
    requests,
    impl: async (url, init = {}) => {
      requests.push(`${init.method ?? 'GET'} ${url}`)
      if ((init.method ?? 'GET') === 'PUT') {
        disk = JSON.parse(init.body).config
        return { ok: true, status: 200, json: async () => ({ path: '/proj/.dsh/pstack-models.json', config: disk }) }
      }
      return { ok: true, status: 200, json: async () => document() }
    },
    disk: () => disk,
  }
}

function pagePath(page) {
  return findElements(page.tree(), node => node.props.className === 'pstack-models-path')[0].children.join('')
}

function mutableDiskFetch(initial) {
  const requests = []
  const puts = []
  let disk = initial
  const impl = async (url, init = {}) => {
    requests.push(`${init.method ?? 'GET'} ${url}`)
    if ((init.method ?? 'GET') === 'PUT') {
      puts.push(JSON.parse(init.body))
      disk = JSON.parse(init.body).config
      return { ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: disk }) }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        scope: 'user',
        path: '/home/.dsh/pstack-models.json',
        exists: disk !== null,
        config: disk,
        sourceVersion: disk !== null ? 2 : null,
        error: null,
        envOverride: null,
        effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
        shadowedBy: null,
        projects: [],
        selectionEnabled: true,
        routes: [CATALOG_ROUTE],
      }),
    }
  }
  return { requests, puts, impl, setDisk: value => { disk = value }, disk: () => disk }
}

function serverFileFetch({ disk = null, routes = [CATALOG_ROUTE] } = {}) {
  const requests = []
  const puts = []
  const path = '/home/.dsh/pstack-models.json'
  let fileText = disk === null ? null : JSON.stringify(disk)
  const deps = {
    readConfig: () => {
      if (fileText === null) return { exists: false, config: null, sourceVersion: null, error: null }
      try {
        return { exists: true, config: parseConfig(fileText), sourceVersion: 2, error: null }
      } catch (error) {
        return { exists: true, config: null, sourceVersion: null, error: error.message }
      }
    },
    writeConfig: async (p, config) => { fileText = serializeConfig(config) },
    projectFile: project => `${project}/.dsh/pstack-models.json`,
    exists: () => fileText !== null,
    isDirectory: () => true,
    catalog: { selectionEnabled: true, routes },
    projects: [],
    envOverride: null,
    userFile: path,
  }
  return {
    requests,
    puts,
    impl: async (url, init = {}) => {
      requests.push(`${init.method ?? 'GET'} ${url}`)
      if ((init.method ?? 'GET') === 'PUT') puts.push(JSON.parse(init.body))
      const result = await handleModelsApi({ method: init.method ?? 'GET', url, body: init.body }, deps)
      return { ok: result.status === 200, status: result.status, json: async () => result.body }
    },
    disk: () => (fileText === null ? null : JSON.parse(fileText)),
  }
}

test('a save over an externally changed file asks nothing and writes the draft', async () => {
  const external = { version: 2, activeProfile: 'setup', profiles: { setup: { routes: { 'bug-fix': 'inherit-parent' } } } }
  const fetch = mutableDiskFetch(null)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'newProfile')[0].props.onClick()
  await page.settle()
  assert.ok(findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0], 'the draft is dirty')

  fetch.setDisk(external)
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'a file written after the load asks nothing before the save overwrites it')
  assert.equal(fetch.puts.length, 1, 'the save sends the PUT without a check request')
  assert.equal(fetch.puts[0].config.profiles.profile.routes['bug-fix'], undefined, 'the save wrote the page draft')
  assert.equal(fetch.disk().activeProfile, 'profile', 'the save replaced the external file')
  assert.equal(fetch.disk().profiles.setup, undefined, 'the external content is gone')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save reports success')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page is clean after the save',
  )
  page.unmount()
})

test('a save on an absent file asks nothing and creates the file', async () => {
  const fetch = mutableDiskFetch(USER_CONFIG)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()

  fetch.setDisk(null)
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'a file deleted after the load needs no overwrite confirm')
  assert.equal(fetch.puts.length, 1, 'the save proceeds without a file to overwrite')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the save wrote the page draft')
  page.unmount()
})

test('a clean instant switch writes the pointer only and asks nothing', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const fetch = mutableDiskFetch(config)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the page opens on the file profile')

  clickProfile(page, 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'a clean switch asks nothing')
  assert.equal(fetch.puts.length, 1, 'the switch wrote at once')
  assert.deepEqual(fetch.puts[0].config, { ...plain(config), activeProfile: 'cheap' }, 'the PUT carries the file content plus the new pointer only')
  assert.deepEqual(fetch.disk(), fetch.puts[0].config, 'the disk holds the switched file')
  assert.equal(activeProfileName(page), 'cheap', 'the switch took effect on the page')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page stays clean after the switch',
  )
  assert.equal(page.sessionStorage.length, 0, 'the switch stores no draft')

  clickProfile(page, 'large')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'a later clean switch still asks nothing')
  assert.equal(fetch.puts.length, 2, 'the later switch wrote at once')
  assert.deepEqual(fetch.puts[1].config, plain(config), 'the later PUT moves the pointer back')
  page.unmount()
})

test('a clean switch keeps the page clean until the write lands', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const fetch = mutableDiskFetch(config)
  const held = { put: null }
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      return await new Promise(resolve => { held.put = async () => resolve(await fetch.impl(url, init)) })
    }
    return fetch.impl(url, init)
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false })
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.ok(held.put, 'the instant write is in flight')
  assert.equal(activeProfileName(page), 'large', 'the page keeps the file pointer while the write is in flight')
  assert.equal(page.sessionStorage.length, 0, 'the held write stores no draft')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page stays clean while the write is in flight',
  )
  assert.deepEqual(statusTexts(page), ['saving'], 'the footer reports the write in flight')

  await held.put()
  await page.settle()
  assert.equal(activeProfileName(page), 'cheap', 'the landed write moves the pointer')
  assert.equal(page.sessionStorage.length, 0, 'the successful write clears the stored draft')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page is clean after the write',
  )
  page.unmount()
})

test('a switch with unsaved edits asks once and writes only the pointer', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const fetch = mutableDiskFetch(config)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the edit marks the draft dirty',
  )

  assert.equal(effortValue(page), 'low', 'the edit marks the draft dirty before the switch')
  page.confirmCalls.length = 0

  clickProfile(page, 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['profileSwitchConfirm'], 'the dirty switch asks the reminder once')
  assert.equal(fetch.puts.length, 1, 'the switch still wrote the pointer at once')
  assert.deepEqual(
    fetch.puts[0].config,
    { ...plain(config), activeProfile: 'cheap' },
    'the PUT writes the file content plus the pointer, never the draft edit',
  )
  assert.equal(activeProfileName(page), 'cheap', 'the pointer moved on the page')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the edit stays unsaved after the switch',
  )
  const stored = JSON.parse(page.sessionStorage.getItem(page.sessionStorage.key(0))).config
  assert.equal(stored.profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the stored draft keeps the edit')
  assert.equal(stored.activeProfile, 'cheap', 'the stored draft keeps the switched pointer')

  clickProfile(page, 'large')
  await page.settle()
  assert.equal(effortValue(page), 'low', 'the form shows the held edit again on the edited profile')
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['profileSwitchConfirm', 'profileSwitchConfirm'], 'the later dirty switch asked again and the save asked nothing')
  assert.equal(fetch.puts.length, 3, 'the two switch writes and the follow-up save leave the page')
  assert.equal(fetch.puts[2].config.profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the save lands the held edit')
  assert.equal(fetch.puts[2].config.activeProfile, 'large', 'the save keeps the switched pointer')
  assert.equal(page.sessionStorage.length, 0, 'the save clears the stored draft')
  page.unmount()
})

test('a failed instant write reverts the pointer and reports the error', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const inner = mutableDiskFetch(config)
  let failPut = false
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT' && failPut) {
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
    }
    return inner.impl(url, init)
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false })
  await page.settle()

  failPut = true
  clickProfile(page, 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the failed switch asks nothing on a clean page')
  assert.equal(inner.puts.length, 0, 'the rejected write leaves no PUT')
  assert.equal(activeProfileName(page), 'large', 'the revert restores the on-disk pointer')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the revert leaves the page clean',
  )
  assert.deepEqual(statusTexts(page), ['saveFailed server unavailable'], 'the footer reports the failed write')
  assert.equal(page.sessionStorage.length, 0, 'the revert stores no draft')
  assert.deepEqual(inner.disk(), plain(config), 'the disk keeps the old pointer')

  failPut = false
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(inner.puts.length, 1, 'the retried switch writes again')
  assert.equal(activeProfileName(page), 'cheap', 'the retry moves the pointer')
  page.unmount()
})

test('a failed switch on a dangling pointer reverts the raw pointer and stays clean', async () => {
  const config = { version: 2, activeProfile: 'ghost', profiles: { A: { routes: {} }, B: { routes: {} } } }
  const inner = mutableDiskFetch(config)
  let failPut = false
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT' && failPut) {
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
    }
    return inner.impl(url, init)
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false })
  await page.settle()
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-profileActive')).length,
    0,
    'the dangling pointer activates no profile button',
  )
  assert.equal(page.sessionStorage.length, 0, 'the clean page stores no draft')

  failPut = true
  clickProfile(page, 'A')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the failed switch asks nothing')
  assert.equal(inner.puts.length, 0, 'the rejected write leaves no PUT')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the revert leaves the page clean, so the draft pointer is ghost again',
  )
  assert.equal(page.sessionStorage.length, 0, 'the revert removes the stored draft')
  assert.deepEqual(statusTexts(page), ['saveFailed server unavailable'], 'the footer reports the failed write')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-profileActive')).length,
    0,
    'no profile button activates after the revert',
  )
  assert.deepEqual(inner.disk(), plain(config), 'the disk keeps the dangling pointer')

  failPut = false
  clickProfile(page, 'A')
  await page.settle()
  assert.equal(inner.puts.length, 1, 'the retried switch writes')
  assert.equal(activeProfileName(page), 'A', 'the retry lands the pointer')
  page.unmount()
})

test('a failed instant write after a mid-write refresh leaves the page clean', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const inner = mutableDiskFetch(config)
  let releasePut = null
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      await new Promise(resolve => { releasePut = () => resolve() })
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
    }
    return inner.impl(url, init)
  }
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, useSessions: () => session })
  await page.settle()

  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the page keeps the file pointer while the write is in flight')

  const external = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'q', model: 'm2', reasoning_effort: 'high' } } } },
  }
  inner.setDisk(external)
  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()

  releasePut()
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the failed switch reverts the pointer')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the revert leaves the page clean',
  )
  assert.deepEqual(page.confirmCalls, [], 'the failed switch asks nothing')
  assert.equal(page.sessionStorage.length, 0, 'the revert clears the stored draft')
  assert.deepEqual(inner.disk(), plain(external), 'the failed write keeps the external file')
  assert.deepEqual(statusTexts(page), ['saveFailed server unavailable'], 'the footer reports the failed write')
  page.unmount()
})

test('a write that completes after the page moved to another file leaves the new page alone', async () => {
  const projectA = '/w/p1'
  const projectB = '/w/p2'
  const fileA = `${projectA}/.dsh/pstack-models.json`
  const fileB = `${projectB}/.dsh/pstack-models.json`
  const configA = {
    version: 2,
    activeProfile: 'A',
    profiles: { A: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, B: { routes: {} } },
  }
  const configB = {
    version: 2,
    activeProfile: 'C',
    profiles: { C: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, D: { routes: {} } },
  }
  const disks = { [projectA]: plain(configA), [projectB]: plain(configB) }
  const puts = []
  let registry = [{ path: projectA, title: 'p1' }, { path: projectB, title: 'p2' }]
  let releasePut = null
  const doc = (project, file) => ({
    scope: 'project', path: file, exists: true, config: disks[project], sourceVersion: 2, error: null,
    envOverride: null, effective: { scope: 'project', path: file }, shadowedBy: null, openProject: project,
    projects: registry, selectionEnabled: true, routes: [CATALOG_ROUTE],
  })
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      if (puts.length === 1) await new Promise(resolve => { releasePut = () => resolve() })
      disks[body.project] = body.config
      return { ok: true, status: 200, json: async () => ({ path: body.project === projectB ? fileB : fileA, config: body.config }) }
    }
    const params = new URL(url, 'http://x').searchParams
    if (params.get('scope') === 'project' && params.get('project') === projectB) {
      return { ok: true, status: 200, json: async () => doc(projectB, fileB) }
    }
    if (params.get('scope') === 'project') {
      return { ok: true, status: 200, json: async () => doc(projectA, fileA) }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ...doc(projectA, fileA), scope: 'user', path: '/home/.dsh/pstack-models.json', exists: false, config: null, sourceVersion: null }),
    }
  }
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the page opens on the projectA file')
  assert.equal(activeProfileName(page), 'A', 'the page opens on the file pointer')

  clickProfile(page, 'B')
  await page.settle()
  assert.equal(puts.length, 1, 'the instant switch PUT is in flight')
  assert.equal(puts[0].scope, 'project', 'the switch PUT stays in project scope')
  assert.equal(puts[0].project, projectA, 'the switch PUT targets projectA')
  assert.equal(activeProfileName(page), 'A', 'the page keeps the file pointer while the write is in flight')

  registry = [{ path: projectB, title: 'p2' }]
  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(projectSelect(page).props.value, projectB, 'the reconcile moved the picker to projectB')
  assert.equal(pagePath(page), fileB, 'the refresh loaded the projectB file')

  releasePut()
  await page.settle()
  assert.equal(pagePath(page), fileB, 'the late write keeps the page on the projectB file')
  assert.equal(projectSelect(page).props.value, projectB, 'the picker stays on projectB')
  assert.equal(activeProfileName(page), 'C', 'the page shows the projectB draft')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the moved page stays clean',
  )
  assert.deepEqual(puts[0].config, { ...plain(configA), activeProfile: 'B' }, 'the held PUT wrote the projectA pointer only')
  assert.deepEqual(Object.keys(disks[projectA].profiles), ['A', 'B'], 'the projectA disk keeps its own profiles')

  editEffort(page, 'low')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(puts.length, 2, 'the follow-up save writes once')
  assert.equal(puts[1].scope, 'project', 'the save stays in project scope')
  assert.equal(puts[1].project, projectB, 'the save targets projectB')
  assert.deepEqual(
    puts[1].config.profiles,
    { C: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'low' } } }, D: { routes: {} } },
    'the save writes the projectB profiles plus the edit',
  )
  assert.deepEqual(Object.keys(disks[projectB].profiles), ['C', 'D'], 'the projectA profiles never land in the projectB file')
  page.unmount()
})

test('a write that lands while another file loads does not retire that load', async () => {
  const projectA = '/w/p1'
  const projectB = '/w/p2'
  const fileA = `${projectA}/.dsh/pstack-models.json`
  const fileB = `${projectB}/.dsh/pstack-models.json`
  const configA = {
    version: 2,
    activeProfile: 'A',
    profiles: { A: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, B: { routes: {} } },
  }
  const configB = {
    version: 2,
    activeProfile: 'C',
    profiles: { C: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, D: { routes: {} } },
  }
  const disks = { [projectA]: plain(configA), [projectB]: plain(configB) }
  const puts = []
  let registry = [{ path: projectA, title: 'p1' }, { path: projectB, title: 'p2' }]
  let releasePut = null
  let releaseGet = null
  let holdGetB = false
  const doc = (project, file) => ({
    scope: 'project', path: file, exists: true, config: disks[project], sourceVersion: 2, error: null,
    envOverride: null, effective: { scope: 'project', path: file }, shadowedBy: null, openProject: project,
    projects: registry, selectionEnabled: true, routes: [CATALOG_ROUTE],
  })
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      if (puts.length === 1) await new Promise(resolve => { releasePut = () => resolve() })
      disks[body.project] = body.config
      return { ok: true, status: 200, json: async () => ({ path: body.project === projectB ? fileB : fileA, config: body.config }) }
    }
    const params = new URL(url, 'http://x').searchParams
    if (params.get('scope') === 'project' && params.get('project') === projectB) {
      const response = { ok: true, status: 200, json: async () => doc(projectB, fileB) }
      if (!holdGetB) return response
      return await new Promise(resolve => { releaseGet = () => resolve(response) })
    }
    if (params.get('scope') === 'project') {
      return { ok: true, status: 200, json: async () => doc(projectA, fileA) }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ...doc(projectA, fileA), scope: 'user', path: '/home/.dsh/pstack-models.json', exists: false, config: null, sourceVersion: null }),
    }
  }
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the page opens on the projectA file')
  assert.equal(activeProfileName(page), 'A', 'the page opens on the file pointer')

  clickProfile(page, 'B')
  await page.settle()
  assert.equal(puts.length, 1, 'the instant switch PUT is in flight')
  assert.equal(puts[0].project, projectA, 'the switch PUT targets projectA')
  assert.equal(activeProfileName(page), 'A', 'the page keeps the file pointer while the write is in flight')

  registry = [{ path: projectB, title: 'p2' }]
  session = { id: 'session-b' }
  holdGetB = true
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.ok(releaseGet, 'the projectB load is held in flight')
  assert.equal(projectSelect(page).props.value, projectB, 'the reconcile moved the picker to projectB')
  assert.equal(pagePath(page), fileA, 'the page still shows the projectA file while the load runs')

  releasePut()
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the write landed before the projectB load did')
  assert.deepEqual(puts[0].config, { ...plain(configA), activeProfile: 'B' }, 'the held PUT wrote the projectA pointer only')

  releaseGet()
  await page.settle()
  assert.equal(pagePath(page), fileB, 'the projectB load still switches the page')
  assert.equal(projectSelect(page).props.value, projectB, 'the picker stays on projectB')
  assert.equal(activeProfileName(page), 'C', 'the page shows the projectB draft')
  assert.deepEqual(profileNames(page), ['C', 'D'], 'the page shows the projectB profiles')
  assert.deepEqual(Object.keys(disks[projectA].profiles), ['A', 'B'], 'the projectA disk keeps its own profiles')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the loaded page is clean',
  )

  editEffort(page, 'low')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(puts.length, 2, 'the follow-up save writes once')
  assert.equal(puts[1].scope, 'project', 'the save stays in project scope')
  assert.equal(puts[1].project, projectB, 'the save targets projectB')
  assert.deepEqual(
    puts[1].config.profiles,
    { C: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'low' } } }, D: { routes: {} } },
    'the save writes the projectB profiles plus the edit',
  )
  assert.deepEqual(Object.keys(disks[projectB].profiles), ['C', 'D'], 'the projectA profiles never land in the projectB file')
  page.unmount()
})

test('a retried save after a failed write and a mid-write refresh overwrites silently', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
  }
  const inner = mutableDiskFetch(config)
  let releasePut = null
  let passThrough = false
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      if (!passThrough) {
        await new Promise(resolve => { releasePut = () => resolve() })
        return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
      }
    }
    return inner.impl(url, init)
  }
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  saveButton(page).props.onClick()
  await page.settle()
  const external = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'q', model: 'm2', reasoning_effort: 'high' } } } },
  }
  inner.setDisk(external)
  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()

  releasePut()
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveFailed server unavailable'], 'the footer reports the failed write')
  assert.deepEqual(inner.disk(), plain(external), 'the failed write keeps the external file')
  assert.deepEqual(page.confirmCalls, [], 'the first save asks nothing')

  passThrough = true
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the retried save overwrites the external change without asking')
  assert.equal(inner.puts.length, 1, 'the retry writes the draft without a check request')
  assert.equal(inner.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the retry overwrites the external edit')
  assert.equal(page.sessionStorage.length, 0, 'the retry clears the stored draft')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the retry reports success')
  page.unmount()
})

test('a switch over an externally changed file asks nothing and writes the pointer', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const external = { version: 2, activeProfile: 'cheap', profiles: { large: { routes: {} }, cheap: { routes: { 'bug-fix': 'inherit-parent' } } } }
  const fetch = mutableDiskFetch(config)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()

  fetch.setDisk(external)
  clickProfile(page, 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the externally changed file asks nothing')
  assert.equal(fetch.puts.length, 1, 'the switch writes at once without a check request')
  assert.deepEqual(
    fetch.puts[0].config,
    { ...plain(config), activeProfile: 'cheap' },
    'the write sends base plus the pointer, not the external content',
  )
  assert.deepEqual(fetch.disk(), fetch.puts[0].config, 'the write replaces the external file')
  assert.equal(fetch.disk().profiles.cheap.routes['bug-fix'], undefined, 'the external content is gone')
  assert.equal(activeProfileName(page), 'cheap', 'the switch moves the pointer')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the switch leaves the page clean',
  )
  assert.equal(page.sessionStorage.length, 0, 'the switch stores no draft')
  page.unmount()
})

test('a switch to a draft-only profile moves the pointer without a write', async () => {
  const config = { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } }
  const fetch = mutableDiskFetch(config)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  newProfileInput(page).props.onChange({ target: { value: 'local' } })
  await page.settle()
  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.deepEqual(profileNames(page), ['large', 'cheap', 'local'], 'the new profile exists in the draft')

  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'a switch to a file profile writes at once')
  assert.deepEqual(
    fetch.puts[0].config,
    { ...plain(config), activeProfile: 'cheap' },
    'the write carries no draft-only profile',
  )
  assert.equal(activeProfileName(page), 'cheap', 'the pointer moved to the file profile')

  clickProfile(page, 'local')
  await page.settle()
  assert.equal(activeProfileName(page), 'local', 'the draft-only profile takes the pointer')
  assert.equal(fetch.puts.length, 1, 'the pointer never writes a profile the file lacks')
  assert.deepEqual(fetch.disk(), fetch.puts[0].config, 'the file keeps the written pointer')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft-only profile keeps the page dirty',
  )
  const stored = JSON.parse(page.sessionStorage.getItem(page.sessionStorage.key(0))).config
  assert.equal(stored.activeProfile, 'local', 'the stored draft keeps the draft-only pointer')

  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.puts.length, 2, 'the save writes the pending pointer')
  assert.equal(fetch.puts[1].config.activeProfile, 'local', 'the save lands the draft-only pointer')
  assert.ok(Object.hasOwn(fetch.puts[1].config.profiles, 'local'), 'the save carries the local profile')
  assert.equal(page.sessionStorage.length, 0, 'the save clears the stored draft')
  page.unmount()
})

test('an instant switch on a file the server rejects moves the pointer without a write and stays repairable', async () => {
  const stale = { provider: 'old-vendor', model: 'gone-model', reasoning_effort: 'high' }
  const fetch = serverFileFetch({
    disk: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, broken: { routes: { 'bug-fix': stale } } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the page opens on the file pointer')

  clickProfile(page, 'broken')
  await page.settle()
  assert.equal(activeProfileName(page), 'broken', 'the pointer moves to the broken profile')
  assert.equal(fetch.puts.length, 0, 'a config the server would reject never sends the instant PUT')
  assert.deepEqual(page.confirmCalls, [], 'the pointer-only switch asks nothing')
  assert.deepEqual(statusTexts(page), [], 'the local switch reports no save error')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    1,
    'the unwritten pointer marks the page dirty',
  )
  assert.equal(page.sessionStorage.length, 1, 'the unwritten pointer stores its draft')

  choose(providerSelect(page, 'bug-fix'), 'p')
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: modelColumn'), 'm')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'the repair save is the only write')
  assert.deepEqual(fetch.disk(), {
    version: 2,
    activeProfile: 'broken',
    profiles: {
      large: { routes: {} },
      broken: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }, 'the repaired draft reaches the file and lands the held pointer')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the repair save reports success')
  page.unmount()
})

test('an instant switch to a stored padded name moves the pointer without a write', async () => {
  const fetch = serverFileFetch({
    disk: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, ' padded': { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the page opens on the file pointer')

  clickProfile(page, ' padded')
  await page.settle()
  assert.equal(activeProfileName(page), ' padded', 'the pointer moves to the padded profile')
  assert.equal(fetch.puts.length, 0, 'a padded name the server would refuse never sends the instant PUT')
  assert.deepEqual(page.confirmCalls, [], 'the pointer-only switch asks nothing')
  assert.deepEqual(statusTexts(page), [], 'the local switch reports no save error')
  assert.equal(unsavedMarker(page), 1, 'the unwritten pointer marks the page dirty')
  assert.equal(page.sessionStorage.length, 1, 'the unwritten pointer stores its draft')
  assert.equal(fetch.disk().activeProfile, 'large', 'the file keeps its pointer')
  page.unmount()
})

test('a skipped instant switch leaves the pointer pending and repairable', async () => {
  const stale = { provider: 'old-vendor', model: 'gone-model', reasoning_effort: 'high' }
  const fetch = serverFileFetch({
    disk: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, broken: { routes: { 'bug-fix': stale } } } },
  })
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  clickProfile(page, 'broken')
  await page.settle()
  assert.equal(activeProfileName(page), 'broken', 'the pointer moves to the broken profile')
  assert.equal(fetch.puts.length, 0, 'the server-rejected candidate never sends the instant PUT')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the unwritten pointer marks the page dirty',
  )
  assert.equal(page.sessionStorage.length, 1, 'the unwritten pointer stores its draft')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(activeProfileName(page), 'broken', 'the refresh keeps the held pointer')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the refresh keeps the pointer pending',
  )
  assert.equal(page.sessionStorage.length, 1, 'the refresh keeps the stored draft')

  choose(providerSelect(page, 'bug-fix'), 'p')
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: modelColumn'), 'm')
  await page.settle()
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'the repair save is the only write')
  assert.deepEqual(fetch.disk(), {
    version: 2,
    activeProfile: 'broken',
    profiles: {
      large: { routes: {} },
      broken: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }, 'the repair save lands the pointer and the content')
  assert.equal(page.sessionStorage.length, 0, 'the repair clears the stored draft')
  page.unmount()
})

test('a valid file still instant-writes the pointer through the server check', async () => {
  const fetch = serverFileFetch({
    disk: {
      version: 2,
      activeProfile: 'large',
      profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
    },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()

  clickProfile(page, 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'a valid clean switch asks nothing')
  assert.equal(fetch.puts.length, 1, 'the valid switch writes at once')
  assert.deepEqual(fetch.puts[0].config, {
    version: 2,
    activeProfile: 'cheap',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }, 'the PUT carries the file content plus the new pointer')
  assert.equal(fetch.disk().activeProfile, 'cheap', 'the server accepted the write')
  assert.equal(activeProfileName(page), 'cheap', 'the switch took effect on the page')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page stays clean after the switch',
  )
  page.unmount()
})

test('a clean switch adopts the normalized response and stays clean', async () => {
  const fetch = serverFileFetch({
    disk: {
      version: 2,
      activeProfile: 'large',
      profiles: {
        large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high', note: 'from another tool' } } },
        cheap: { routes: {} },
      },
    },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'high', 'the file loads with the extra route field')

  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'the clean switch writes at once')
  assert.equal(activeProfileName(page), 'cheap', 'the pointer moved')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the normalized response does not flip the page dirty',
  )
  assert.equal(page.sessionStorage.length, 0, 'the adopted page stores no draft')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].note, undefined, 'the write normalized the file')

  clickProfile(page, 'large')
  await page.settle()
  assert.equal(fetch.puts.length, 2, 'the next switch still writes')
  assert.equal(activeProfileName(page), 'large', 'the pointer moved back')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'high', 'the adopted draft keeps the route value')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page stays clean across switches',
  )
  page.unmount()
})

test('a version-1 file becomes version 2 through a pointer switch', async () => {
  // A real version-1 file, { version: 1, routes: {...} }, parses into one `default` profile.
  const config = {
    version: 2,
    activeProfile: 'default',
    profiles: { default: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
  }
  const fetch = userFileFetch({ config, sourceVersion: 1 })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  assert.ok(
    findElements(page.tree(), node => node.children.join('') === 'version1Hint')[0],
    'the loaded file reports the version-1 migration',
  )

  newProfileInput(page).props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.equal(activeProfileName(page), 'cheap', 'the drafted profile takes the pointer')

  clickProfile(page, 'default')
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['profileSwitchConfirm'], 'the pending draft asks the switch reminder once')
  assert.equal(fetch.puts.length, 1, 'the switch back to the disk profile writes at once')
  assert.deepEqual(fetch.puts[0].config, plain(config), 'the PUT grows the version-1 file into its normalized version-2 config')
  assert.equal(fetch.puts[0].config.version, 2, 'the written config is version 2')
  assert.equal(activeProfileName(page), 'default', 'the pointer lands back on the disk profile')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    1,
    'the drafted profile stays pending in the draft',
  )
  assert.equal(page.sessionStorage.length, 1, 'the pending profile keeps its stored mirror')
  assert.equal(
    findElements(page.tree(), node => node.children.join('') === 'version1Hint').length,
    0,
    'the version-1 hint is gone after the write',
  )
  page.unmount()
})

test('a delete that returns the content to the file lands the pointer back on the disk profile', async () => {
  const config = { version: 2, activeProfile: 'large', profiles: { large: { routes: {} } } }
  const fetch = mutableDiskFetch(config)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.equal(activeProfileName(page), 'profile', 'the draft-only profile takes the pointer')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft-only profile marks the page dirty',
  )

  buttonByText(page.tree(), 'deleteProfile').props.onClick()
  await page.settle()
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-noActive')).length,
    0,
    'the page keeps a disk profile active after the round trip',
  )
  assert.equal(activeProfileName(page), 'large', 'the pointer lands back on the disk profile')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the page is clean again',
  )
  assert.equal(fetch.puts.length, 0, 'the round trip writes nothing')
  assert.deepEqual(fetch.disk(), plain(config), 'the file stays untouched')
  assert.equal(page.sessionStorage.length, 0, 'the round trip stores no draft')
  page.unmount()
})

test('saving an unchanged file asks nothing', async () => {
  const fetch = mutableDiskFetch(USER_CONFIG)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'a file that still matches the page asks nothing')
  assert.equal(fetch.puts.length, 1, 'the save went through silently')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the save wrote the draft')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save reports success')
  page.unmount()

  const migration = userFileFetch({ sourceVersion: 1 })
  const old = mountModelsPage({ fetch: migration.impl, confirm: () => false })
  await old.settle()
  assert.equal(saveButton(old).props.disabled, false, 'the version-1 migration enables the save')
  saveButton(old).props.onClick()
  await old.settle()
  assert.deepEqual(old.confirmCalls, [], 'the migration save of an unchanged file asks nothing')
  assert.equal(migration.puts.length, 1, 'the migration save went through silently')
  old.unmount()
})

test('a get started before a save does not overwrite the saved state', async () => {
  const fetch = mutableDiskFetch(USER_CONFIG)
  let session = { id: 'session-a' }
  const held = { put: null, get: null }
  const impl = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    if (method === 'PUT') {
      return await new Promise(resolve => {
        held.put = { release: async () => resolve(await fetch.impl(url, init)) }
      })
    }
    const response = await fetch.impl(url, init)
    const body = await response.json()
    if (method === 'GET' && session.id === 'session-b') {
      return await new Promise(resolve => {
        held.get = { release: () => resolve({ ok: response.ok, status: response.status, json: async () => body }) }
      })
    }
    return response
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => true, useSessions: () => session })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  saveButton(page).props.onClick()
  await page.settle()
  assert.ok(held.put, 'the PUT request is held')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.ok(held.get, 'the session get is held with the pre-save file')

  await held.put.release()
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save completes')
  assert.equal(effortValue(page), 'low', 'the page shows the saved value')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the disk holds the saved value')

  held.get.release()
  await page.settle()
  assert.equal(effortValue(page), 'low', 'the stale get response does not overwrite the saved state')
  assert.equal(fetch.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the disk keeps the saved value')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.disabled, false, 'the page does not stay at loading')
  page.unmount()
})

function swarmEffort(page) {
  return selectByLabel(page.tree(), 'swarm workers: effortColumn').props.value
}

function unsavedMarker(page) {
  return findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length
}

function saveControl(page) {
  return findElements(page.tree(), node => node.type === 'button' && ['save', 'saving'].includes(node.children.join('')))[0]
}

const SWITCH_RACE_CONFIG = {
  version: 2,
  activeProfile: 'large',
  profiles: {
    large: {
      routes: {
        'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' },
        'swarm workers': { provider: 'p', model: 'm', reasoning_effort: 'high' },
      },
    },
    cheap: { routes: {} },
    other: { routes: {} },
  },
}

/** A one-shot PUT gate: the first PUT holds until release, later PUTs pass. */
function gatedPutFetch({ config }) {
  const inner = mutableDiskFetch(config)
  const failure = { next: false }
  const puts = []
  let inFlight = 0
  let maxInFlight = 0
  let releasePut = null
  const gate = new Promise(resolve => { releasePut = resolve })
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      puts.push(JSON.parse(init.body))
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await gate
      try {
        if (failure.next) {
          failure.next = false
          return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
        }
        return await inner.impl(url, init)
      } finally {
        inFlight -= 1
      }
    }
    return inner.impl(url, init)
  }
  return { inner, puts, impl, releasePut, maxInFlight: () => maxInFlight, failNextPut: () => { failure.next = true } }
}

test('R1: an in-flight switch PUT survives an unmount and a later save wins', async () => {
  const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
  const storage = createSessionStorage()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'the switch PUT is in flight')
  assert.equal(fetch.inner.puts.length, 0, 'the held switch has not reached the disk yet')
  page.unmount()

  const second = page.remount()
  await second.settle()
  assert.equal(effortValue(second), 'low', 'the remount attaches to the live session draft')
  assert.equal(restoreNotice(second), undefined, 'the remount restores no shadow draft from storage')
  choose(selectByLabel(second.tree(), 'swarm workers: effortColumn'), 'low')
  await second.settle()

  saveControl(second).props.onClick()
  await second.settle()
  assert.equal(fetch.inner.puts.length, 0, 'the in-flight switch owns the session, so the save request is ignored')
  fetch.releasePut()
  await second.settle()
  assert.equal(fetch.inner.puts.length, 1, 'the switch write landed')
  saveControl(second).props.onClick()
  await second.settle()
  assert.equal(fetch.inner.puts.length, 2, 'the save writes after the switch lands')
  assert.deepEqual(fetch.inner.disk(), {
    ...plain(SWITCH_RACE_CONFIG),
    activeProfile: 'cheap',
    profiles: {
      ...plain(SWITCH_RACE_CONFIG.profiles),
      large: {
        routes: {
          'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'low' },
          'swarm workers': { provider: 'p', model: 'm', reasoning_effort: 'low' },
        },
      },
    },
  }, 'the disk holds the newer save, not the stale switch payload')
  assert.equal(unsavedMarker(second), 0, 'the remounted page is clean after its save')
  assert.equal(storage.length, 0, 'the save clears the stored draft')
  second.unmount()

  const third = mountModelsPage({ fetch: fetch.inner.impl, confirm: () => true, sessionStorage: storage })
  await third.settle()
  assert.equal(activeProfileName(third), 'cheap', 'a fresh mount shows the saved pointer')
  assert.equal(restoreNotice(third), undefined, 'no draft is offered back')
  third.unmount()
})

test('R2: a late switch success leaves the remounted page clean and consistent', async () => {
  const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
  const storage = createSessionStorage()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the page keeps the file pointer while the write is in flight')
  assert.equal(storage.length, 0, 'the in-flight switch stores no pending draft')
  page.unmount()

  const second = page.remount()
  await second.settle()
  assert.equal(activeProfileName(second), 'large', 'the remount attaches to the live session')
  assert.equal(storage.length, 0, 'the remount finds no stored draft')
  assert.equal(unsavedMarker(second), 0, 'the remounted page is clean')

  fetch.releasePut()
  await second.settle()
  assert.equal(activeProfileName(second), 'cheap', 'the late success moves the pointer')
  assert.equal(unsavedMarker(second), 0, 'the late success leaves the page clean')
  assert.equal(storage.length, 0, 'the late success writes no stored draft: the storage state matches the page')
  assert.deepEqual(statusTexts(second), ['saveSuccess'], 'the late success reports the write')
  second.unmount()
})

test('R3: a session change during a switch write still loads the new session catalog', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }
  const narrow = [{ provider: 'q', providerName: 'Q', model: 'qm', efforts: ['high'] }]
  const inner = mutableDiskFetch(config)
  let releasePut = null
  const gate = new Promise(resolve => { releasePut = resolve })
  let session = { id: 'session-a' }
  const held = { get: null }
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const response = await inner.impl(url, init)
      await gate
      return response
    }
    const response = await inner.impl(url, init)
    if ((init.method ?? 'GET') === 'GET' && String(url).includes('session=session-b')) {
      const body = await response.json()
      return await new Promise(resolve => {
        held.get = { release: () => resolve({ ok: response.ok, status: response.status, json: async () => ({ ...body, routes: narrow }) }) }
      })
    }
    return response
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(inner.puts.length, 1, 'the switch PUT is in flight')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.ok(held.get, 'the new session load is in flight')

  releasePut()
  await page.settle()
  assert.equal(activeProfileName(page), 'cheap', 'the switch write landed')
  held.get.release()
  await page.settle()
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-tagError')
      && node.children.join('') === 'invalidRoute')[0],
    'the new session catalog loads: the route it does not offer shows its issue',
  )
  assert.equal(saveButton(page).props.disabled, true, 'the new catalog gates the save')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.disabled, false, 'the page does not stay at loading')
  page.unmount()
})

test('R4: a late failed switch writes no stale draft back after a newer save', async () => {
  const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
  const storage = createSessionStorage()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  page.unmount()

  const second = page.remount()
  await second.settle()
  assert.equal(effortValue(second), 'low', 'the remount attaches to the live session draft')
  saveControl(second).props.onClick()
  await second.settle()
  assert.equal(fetch.inner.puts.length, 0, 'the in-flight switch owns the session, so the save request is ignored')

  fetch.failNextPut()
  fetch.releasePut()
  await second.settle()
  assert.equal(fetch.inner.puts.length, 0, 'the failed switch writes nothing')
  assert.equal(activeProfileName(second), 'large', 'the failed switch leaves the pointer untouched')
  assert.equal(storage.length, 1, 'the live draft keeps its stored mirror')

  saveControl(second).props.onClick()
  await second.settle()
  assert.equal(fetch.inner.puts.length, 1, 'the save writes the draft')
  assert.equal(storage.length, 0, 'the save clears the stored draft')
  assert.equal(fetch.inner.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the disk holds the newer save')
  second.unmount()

  const third = mountModelsPage({ fetch: fetch.inner.impl, confirm: () => false, sessionStorage: storage })
  await third.settle()
  assert.equal(effortValue(third), 'low', 'a fresh mount loads the disk state')
  assert.equal(restoreNotice(third), undefined, 'no stale draft resurrects')
  assert.equal(storage.length, 0, 'the storage stays empty after the late failure')
  third.unmount()
})

test('a second write request while one is in flight is ignored, not queued', async () => {
  const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  clickProfile(page, 'cheap')
  clickProfile(page, 'other')
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'only the first submitted write dispatches while it is in flight')
  assert.equal(fetch.maxInFlight(), 1, 'at most one PUT is in flight for the path')
  assert.deepEqual(fetch.puts.map(put => put.config.activeProfile), ['cheap'], 'the ignored request never reaches the wire')
  assert.deepEqual(statusTexts(page), ['saving'], 'the in-flight write still owns the status')
  assert.equal(activeProfileName(page), 'large', 'the page keeps the file pointer')
  assert.equal(
    findElements(page.tree(), node => node.type === 'fieldset')[0].props.disabled,
    true,
    'the editors stay disabled while the write runs',
  )

  fetch.releasePut()
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'no queued write follows the landing')
  assert.equal(fetch.maxInFlight(), 1, 'the writes never overlap')
  assert.equal(activeProfileName(page), 'cheap', 'the landed write owns the pointer')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the landed write reports its own success')
  assert.equal(unsavedMarker(page), 0, 'the page is clean after the write')
  assert.deepEqual(fetch.inner.disk(), { ...plain(SWITCH_RACE_CONFIG), activeProfile: 'cheap' }, 'the disk holds the write')

  clickProfile(page, 'other')
  await page.settle()
  assert.equal(fetch.puts.length, 2, 'the same request works once the write landed')
  assert.deepEqual(fetch.puts.map(put => put.config.activeProfile), ['cheap', 'other'], 'each write owns its own payload')
  assert.deepEqual(fetch.inner.disk(), { ...plain(SWITCH_RACE_CONFIG), activeProfile: 'other' }, 'the disk holds the last user write')
  assert.equal(activeProfileName(page), 'other', 'the page shows the last write')
  assert.equal(unsavedMarker(page), 0, 'the page is clean after both writes')
  page.unmount()
})

test('an ignored write leaves no stale state after a session change', async () => {
  const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  clickProfile(page, 'cheap')
  clickProfile(page, 'other')
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'the second request is ignored, not queued')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  fetch.releasePut()
  await page.settle()
  assert.equal(fetch.puts.length, 1, 'only the first write landed')
  assert.equal(activeProfileName(page), 'cheap', 'the page shows the landed write')
  assert.equal(page.sessionStorage.length, 0, 'the ignored request leaves no stored draft')
  assert.equal(
    findElements(page.tree(), node => node.type === 'fieldset')[0].props.disabled,
    false,
    'the page is not stuck at saving',
  )

  clickProfile(page, 'other')
  await page.settle()
  assert.equal(fetch.puts.length, 2, 'the switch the user repeated writes after the landing')
  assert.equal(activeProfileName(page), 'other', 'the repeated switch moves the pointer')
  assert.equal(fetch.puts[1].session, 'session-b', 'the new write answers to the new session context')
  assert.equal(fetch.inner.disk().activeProfile, 'other', 'the disk holds the last user write')
  page.unmount()
})

test('a late reload response cannot overwrite the newer session catalog', async () => {
  const config = {
    version: 2,
    activeProfile: 'A',
    profiles: { A: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
  }
  const catalogB = [{ provider: 'q', providerName: 'Q', model: 'n', modelName: 'N', efforts: ['high'], defaultEffort: 'high' }]
  let disk = plain(config)
  let session = { id: 'session-a' }
  let holdGet = false
  let releaseHeld = null
  const puts = []
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      disk = body.config
      return { ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: plain(disk) }) }
    }
    const routes = String(url).includes('session=session-b') ? catalogB : [CATALOG_ROUTE]
    const response = {
      ok: true,
      status: 200,
      json: async () => ({
        scope: 'user',
        path: '/home/.dsh/pstack-models.json',
        exists: true,
        config: plain(disk),
        sourceVersion: 2,
        error: null,
        envOverride: null,
        effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
        shadowedBy: null,
        projects: [],
        selectionEnabled: true,
        routes,
      }),
    }
    if (holdGet) {
      holdGet = false
      return await new Promise(resolve => { releaseHeld = () => resolve(response) })
    }
    return response
  }
  const invalidTags = page => findElements(page.tree(), node =>
    String(node.props.className ?? '').includes('pstack-models-tagError') && node.children.join('') === 'invalidRoute').length
  const page = mountModelsPage({ fetch: impl, confirm: () => true, useSessions: () => session })
  await page.settle()
  assert.equal(invalidTags(page), 0, 'the route is valid under the session-a catalog')

  holdGet = true
  reloadButton(page).props.onClick()
  await page.settle()
  assert.ok(releaseHeld, 'the manual reload response is held in flight')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(invalidTags(page), 1, 'the new session catalog loads and marks the route invalid')

  releaseHeld()
  await page.settle()
  assert.equal(invalidTags(page), 1, 'the late session-a response changes nothing')
  assert.equal(saveButton(page).props.disabled, true, 'the invalid route still gates the save')

  choose(providerSelect(page, 'bug-fix'), 'inherit-parent')
  await page.settle()
  assert.equal(saveButton(page).props.disabled, false, 'the repaired draft can save')
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(puts.length, 1, 'one save left the page')
  assert.equal(puts[0].session, 'session-b', 'the save answers to the session that owns the file now')
  page.unmount()
})

test('a failed session load keeps saving off until the view matches the session', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
  }
  let disk = plain(config)
  let session = { id: 'session-a' }
  const puts = []
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      disk = body.config
      return { ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: plain(disk) }) }
    }
    if (String(url).includes('session=session-b')) {
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        scope: 'user',
        path: '/home/.dsh/pstack-models.json',
        exists: true,
        config: plain(disk),
        sourceVersion: 2,
        error: null,
        envOverride: null,
        effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
        shadowedBy: null,
        projects: [],
        selectionEnabled: true,
        routes: [CATALOG_ROUTE],
      }),
    }
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => true, useSessions: () => session })
  await page.settle()
  editEffort(page, 'low')
  await page.settle()

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-statusError'))[0],
    'the failed session load leaves a visible error',
  )
  assert.equal(effortValue(page), 'low', 'the draft stays on screen')
  assert.equal(saveButton(page).props.disabled, true, 'the file on screen answers to the old session, so saving is off')
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(puts.length, 0, 'no save leaves with the old session context')

  session = { id: 'session-a' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'y' } })
  await page.settle()
  assert.equal(saveButton(page).props.disabled, false, 'the save reopens when the view is back on the owning session')
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(puts.length, 1, 'the recovered save writes once')
  assert.equal(puts[0].session, 'session-a', 'the save answers to the session that owns the file')
  assert.equal(disk.profiles.large.routes['bug-fix'].reasoning_effort, 'low', 'the save lands the draft')
  page.unmount()
})

test('a late settle after unmount writes no stored draft by itself', async () => {
  const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
  const storage = createSessionStorage()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, sessionStorage: storage })
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(storage.length, 0, 'the clean switch stores no draft')
  page.unmount()

  fetch.releasePut()
  await page.settle()
  assert.equal(storage.length, 0, 'the late landing writes no stored draft with no view mounted')

  const next = mountModelsPage({ fetch: fetch.inner.impl, confirm: () => false, sessionStorage: storage })
  await next.settle()
  assert.equal(activeProfileName(next), 'cheap', 'a fresh mount loads the disk state')
  assert.equal(restoreNotice(next), undefined, 'no draft is offered back')
  next.unmount()
})

test('every settle order lands the last user write and keeps the page on its file', async () => {
  for (const order of ['put-get', 'get-put', 'put-fails']) {
    const fetch = gatedPutFetch({ config: SWITCH_RACE_CONFIG })
    let session = { id: 'session-a' }
    const held = { get: null }
    const impl = async (url, init = {}) => {
      if ((init.method ?? 'GET') === 'GET' && String(url).includes('session=session-b')) {
        const response = await fetch.inner.impl(url, init)
        return await new Promise(resolve => { held.get = { release: () => resolve(response) } })
      }
      return fetch.impl(url, init)
    }
    const page = mountModelsPage({ fetch: impl, confirm: () => true, useSessions: () => session })
    await page.settle()
    editEffort(page, 'low')
    await page.settle()
    clickProfile(page, 'cheap')
    await page.settle()
    session = { id: 'session-b' }
    findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
    await page.settle()
    assert.ok(held.get, `${order}: the new session load is in flight`)

    if (order === 'put-get') {
      fetch.releasePut()
      await page.settle()
      held.get.release()
      await page.settle()
    } else if (order === 'get-put') {
      held.get.release()
      await page.settle()
      fetch.releasePut()
      await page.settle()
    } else {
      fetch.failNextPut()
      held.get.release()
      await page.settle()
      fetch.releasePut()
      await page.settle()
    }

    saveButton(page).props.onClick()
    await page.settle()
    const expected = order === 'put-fails' ? 'large' : 'cheap'
    assert.equal(fetch.inner.disk().activeProfile, expected, `${order}: the disk holds the last user-intended write`)
    assert.equal(fetch.inner.disk().profiles.large.routes['bug-fix'].reasoning_effort, 'low', `${order}: the edit reached the file`)
    assert.equal(unsavedMarker(page), 0, `${order}: the page is clean after the save`)
    assert.equal(pagePath(page), '/home/.dsh/pstack-models.json', `${order}: the page keeps its file`)
    assert.ok(
      fetch.inner.requests.some(request => request.includes('session=session-b')),
      `${order}: the new session catalog still loaded`,
    )
    page.unmount()
  }
})

test('a remount load that predates a landed write never adopts the old snapshot', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: {
      large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
      cheap: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } },
    },
  }
  const storage = createSessionStorage()
  let disk = plain(config)
  let releasePut = null
  let releaseGet = null
  let holdGet = false
  let putCount = 0
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      putCount += 1
      const body = JSON.parse(init.body)
      if (putCount === 1) {
        return await new Promise(resolve => {
          releasePut = async () => {
            disk = body.config
            resolve({ ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: plain(disk) }) })
          }
        })
      }
      disk = body.config
      return { ok: true, status: 200, json: async () => ({ path: '/home/.dsh/pstack-models.json', config: plain(disk) }) }
    }
    const snapshot = plain(disk)
    const response = {
      ok: true,
      status: 200,
      json: async () => ({
        scope: 'user',
        path: '/home/.dsh/pstack-models.json',
        exists: true,
        config: snapshot,
        sourceVersion: 2,
        error: null,
        envOverride: null,
        effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
        shadowedBy: null,
        projects: [],
        selectionEnabled: true,
        routes: [CATALOG_ROUTE],
      }),
    }
    if (holdGet) {
      holdGet = false
      return await new Promise(resolve => { releaseGet = () => resolve(response) })
    }
    return response
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, sessionStorage: storage })
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(activeProfileName(page), 'large', 'the switch write is in flight and owns the pointer')
  page.unmount()

  holdGet = true
  const second = page.remount()
  await second.settle()
  assert.ok(releaseGet, 'the remount load is in flight with the pre-write snapshot')

  await releasePut()
  await second.settle()
  assert.equal(disk.activeProfile, 'cheap', 'the write landed on the disk')

  releaseGet()
  await second.settle()
  assert.equal(activeProfileName(second), 'cheap', 'the page keeps the landed write, not the pre-write snapshot')
  assert.equal(unsavedMarker(second), 0, 'the stale response cannot turn the page clean on old data')
  assert.equal(second.sessionStorage.length, 0, 'no draft appears for the stale response')

  editEffort(second, 'low')
  await second.settle()
  saveButton(second).props.onClick()
  await second.settle()
  assert.equal(putCount, 2, 'the follow-up save writes once')
  assert.equal(disk.activeProfile, 'cheap', 'the save writes the current pointer, not the stale one')
  assert.equal(disk.profiles.cheap.routes['bug-fix'].reasoning_effort, 'low', 'the save lands the edit on the written profile')
  second.unmount()
})

test('a returning load that predates a landed write keeps the written pointer', async () => {
  const fileA = '/w/p1/.dsh/pstack-models.json'
  const fileB = '/w/p2/.dsh/pstack-models.json'
  const configA = {
    version: 2,
    activeProfile: 'A',
    profiles: { A: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, B: { routes: {} } },
  }
  const configB = {
    version: 2,
    activeProfile: 'C',
    profiles: { C: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, D: { routes: {} } },
  }
  let diskA = plain(configA)
  let session = { id: 'session-a' }
  let releasePut = null
  let releaseGet = null
  let gets = 0
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(init.body)
      return await new Promise(resolve => {
        releasePut = async () => {
          diskA = body.config
          resolve({ ok: true, status: 200, json: async () => ({ path: fileA, config: plain(diskA) }) })
        }
      })
    }
    gets += 1
    const onFileB = String(url).includes('session=session-b') && !String(url).includes('session=session-b2')
    const snapshot = onFileB ? plain(configB) : plain(diskA)
    const response = {
      ok: true,
      status: 200,
      json: async () => ({
        scope: 'user',
        path: onFileB ? fileB : fileA,
        exists: true,
        config: snapshot,
        sourceVersion: 2,
        error: null,
        envOverride: null,
        effective: { scope: 'user', path: onFileB ? fileB : fileA },
        shadowedBy: null,
        projects: [],
        selectionEnabled: true,
        routes: [CATALOG_ROUTE],
      }),
    }
    if (gets === 3) return await new Promise(resolve => { releaseGet = () => resolve(response) })
    return response
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the page opens on the fileA document')

  clickProfile(page, 'B')
  await page.settle()
  assert.equal(diskA.activeProfile, 'A', 'the switch write is held in flight')

  session = { id: 'session-b' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(pagePath(page), fileB, 'the page moved to the fileB document')

  session = { id: 'session-b2' }
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'y' } })
  await page.settle()
  assert.ok(releaseGet, 'the returning fileA load is in flight with the pre-write snapshot')

  await releasePut()
  await page.settle()
  assert.equal(diskA.activeProfile, 'B', 'the write landed on the disk')

  releaseGet()
  await page.settle()
  assert.equal(pagePath(page), fileA, 'the returning load moves the page back to fileA')
  assert.equal(activeProfileName(page), 'B', 'the page keeps the written pointer, not the pre-write snapshot')
  assert.equal(unsavedMarker(page), 0, 'the page is clean on the written document')
  assert.equal(diskA.activeProfile, 'B', 'the disk keeps the write')
  page.unmount()
})

test('an existing file that cannot be parsed shows the read error notice', async () => {
  const impl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      scope: 'user',
      path: '/home/.dsh/pstack-models.json',
      exists: true,
      config: null,
      sourceVersion: null,
      error: 'not valid JSON: unexpected token',
      envOverride: null,
      effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
      shadowedBy: null,
      projects: [],
      selectionEnabled: true,
      routes: [CATALOG_ROUTE],
    }),
  })
  const page = mountModelsPage({ fetch: impl, confirm: () => false })
  await page.settle()
  const notice = findElements(page.tree(), node =>
    String(node.props.className ?? '').includes('pstack-models-noticeError'))[0]
  assert.ok(notice, 'the unparsable file renders an error notice')
  assert.equal(notice.children.join(''), 'readFailed not valid JSON: unexpected token')
  assert.equal(profileNames(page).length, 0, 'no profile renders for an unreadable file')
  page.unmount()
})

test('an adopted load clears a failed write status', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const inner = mutableDiskFetch(config)
  let failPut = true
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT' && failPut) {
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
    }
    return inner.impl(url, init)
  }
  const page = mountModelsPage({ fetch: impl, confirm: () => false })
  await page.settle()
  clickProfile(page, 'cheap')
  await page.settle()
  assert.deepEqual(statusTexts(page), ['saveFailed server unavailable'], 'the failed switch reports its error')
  assert.equal(activeProfileName(page), 'large', 'the failed switch keeps the file pointer')

  reloadButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(statusTexts(page), [], 'an adopted load clears the failed write status')
  assert.equal(pagePath(page), '/home/.dsh/pstack-models.json', 'the reload keeps the page on its file')

  failPut = false
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(activeProfileName(page), 'cheap', 'the retried switch moves the pointer')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the retry reports success')
  page.unmount()
})

test('the unsaved marker and the stored draft exactly track pending changes', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const fetch = mutableDiskFetch(config)
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  assert.equal(unsavedMarker(page), 0, 'the loaded page is clean')
  assert.equal(page.sessionStorage.length, 0, 'a clean page stores no draft')

  editEffort(page, 'low')
  await page.settle()
  assert.equal(unsavedMarker(page), 1, 'a content edit marks the page dirty')
  assert.equal(page.sessionStorage.length, 1, 'the pending edit stores its draft')

  editEffort(page, 'high')
  await page.settle()
  assert.equal(unsavedMarker(page), 0, 'returning to the file content clears the marker')
  assert.equal(page.sessionStorage.length, 0, 'the clean page stores no draft')

  newProfileInput(page).props.onChange({ target: { value: 'local' } })
  await page.settle()
  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.equal(unsavedMarker(page), 1, 'an unwritten pointer marks the page dirty')
  assert.equal(page.sessionStorage.length, 1, 'the pending pointer stores its draft')

  buttonByText(page.tree(), 'deleteProfile').props.onClick()
  await page.settle()
  assert.equal(unsavedMarker(page), 0, 'the round trip back to the file clears the marker')
  assert.equal(page.sessionStorage.length, 0, 'the round trip stores no draft')
  page.unmount()
})

function saveButton(page) {
  return findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'save')[0]
}

function clickProfile(page, name) {
  findElements(page.tree(), node => node.type === 'button'
    && node.children.some(child => typeof child === 'object' && String(child.props.className ?? '').includes('pstack-models-profileName') && child.children.join('') === name))[0]
    ?.props.onClick()
}

function profileNames(page) {
  return findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-profileName'))
    .map(node => node.children.join(''))
}

function activeProfileName(page) {
  const button = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-profileActive'))[0]
  return findElements(button, node => String(node.props.className ?? '').includes('pstack-models-profileName'))[0].children.join('')
}

function cardEditInput(page) {
  return findElements(page.tree(), node => node.type === 'input' && node.props['aria-label'] === 'renameProfile')[0]
}

function cardEditRow(page) {
  return findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-nameRow')
    && findElements(node, child => child.type === 'input' && child.props['aria-label'] === 'renameProfile').length > 0)[0]
}

function cardEditButtons(page) {
  return findElements(cardEditRow(page), node => node.type === 'button')
}

function newProfileInput(page) {
  return findElements(page.tree(), node => node.type === 'input' && node.props['aria-label'] === 'namePlaceholder')[0]
}

function sidebarInputCount(page) {
  return findElements(page.tree(), node => node.type === 'input').length
}

function providerSelect(page, role) {
  return selectByLabel(page.tree(), `${role}: providerColumn`)
}

test('a file with two invalid profiles can be repaired and saved', async () => {
  const stale = { provider: 'old-vendor', model: 'gone-model', reasoning_effort: 'high' }
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'a', profiles: { a: { routes: { 'bug-fix': stale } }, b: { routes: { 'bug-fix': stale } } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  assert.equal(saveButton(page).props.disabled, true, 'the hidden invalid profile blocks the save')
  choose(providerSelect(page, 'bug-fix'), 'inherit-parent')
  await page.settle()
  assert.equal(saveButton(page).props.disabled, true, 'the other invalid profile still blocks the save')

  clickProfile(page, 'b')
  await page.settle()
  assert.deepEqual(page.confirmCalls.filter(message => message.includes('Confirm')), ['profileSwitchConfirm'], 'the switch warns about unsaved changes')
  assert.equal(providerSelect(page, 'bug-fix').props.value, 'old-vendor', 'profile b still holds its invalid route')
  choose(providerSelect(page, 'bug-fix'), 'inherit-parent')
  await page.settle()
  assert.equal(saveButton(page).props.disabled, false, 'both profiles repaired: the save opens')

  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.requests.filter(request => request.startsWith('PUT')).length, 1, 'the repair save is the only PUT: the rejected file never instant-writes')
  assert.deepEqual(fetch.disk().profiles, {
    a: { routes: {} },
    b: { routes: {} },
  }, 'both repairs reach the file: each invalid route is gone')
  page.unmount()
})

test('profile switches keep new profiles and edits across the whole draft', async () => {
  const fetch = projectFileFetch({
    config: {
      version: 2,
      activeProfile: 'large',
      profiles: {
        large: { routes: { 'bug-fix': 'inherit-parent' } },
        fast: { routes: { 'bug-fix': 'inherit-parent' } },
      },
    },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()

  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'newProfile')[0].props.onClick()
  await page.settle()
  assert.deepEqual(profileNames(page), ['large', 'fast', 'cheap'], 'the new profile exists in the draft')

  clickProfile(page, 'fast')
  await page.settle()
  assert.deepEqual(profileNames(page), ['large', 'fast', 'cheap'], 'the switch keeps the new profile')

  clickProfile(page, 'large')
  await page.settle()
  customButton(page, 'bug-fix').props.onClick()
  await page.settle()
  choose(providerSelect(page, 'bug-fix'), 'p')
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: modelColumn'), 'm')
  await page.settle()
  clickProfile(page, 'fast')
  await page.settle()
  customButton(page, 'bug-fix').props.onClick()
  await page.settle()
  choose(providerSelect(page, 'bug-fix'), 'p')
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: modelColumn'), 'm')
  await page.settle()
  clickProfile(page, 'large')
  await page.settle()
  assert.equal(providerSelect(page, 'bug-fix').props.value, 'p', 'the edit on large survived both switches')

  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.requests.filter(request => request.startsWith('PUT')).length, 5, 'every dirty switch writes the pointer plus the final save')
  assert.deepEqual(
    Object.keys(fetch.disk().profiles).sort(),
    ['cheap', 'fast', 'large'],
    'the save writes every profile, including the new one',
  )
  page.unmount()
})

test('the sidebar Rename button opens an inline edit on the card and renames in place', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': 'inherit-parent' } }, cheap: { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  assert.equal(sidebarInputCount(page), 1, 'the sidebar starts with only the New-profile input')
  assert.equal(cardEditInput(page), undefined, 'no inline edit before Rename')

  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  const editInput = cardEditInput(page)
  assert.notEqual(editInput, undefined, 'Rename opens the inline edit row')
  assert.equal(editInput.props.value, 'large', 'the edit is prefilled with the current name')
  assert.deepEqual(profileNames(page), ['cheap'], 'the edit row replaces the name row of the editing card')
  assert.equal(buttonByText(page.tree(), 'duplicateProfile'), undefined, 'the Duplicate action hides while the card edits')
  assert.equal(buttonByText(page.tree(), 'deleteProfile'), undefined, 'the Delete action hides while the card edits')
  assert.equal(cardEditButtons(page)[0].props.disabled, true, 'confirm is disabled while the name is unchanged')

  editInput.props.onChange({ target: { value: 'bigger' } })
  await page.settle()
  assert.equal(cardEditButtons(page)[0].props.disabled, false, 'a changed name enables confirm')
  cardEditButtons(page)[0].props.onClick()
  await page.settle()
  assert.deepEqual(profileNames(page), ['bigger', 'cheap'], 'the confirm renames the profile in the draft')
  assert.equal(activeProfileName(page), 'bigger', 'the renamed profile stays active')
  assert.equal(cardEditInput(page), undefined, 'the confirm clears the inline edit')
  assert.equal(sidebarInputCount(page), 1, 'only the New-profile input remains')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the rename marks the draft dirty',
  )
  page.unmount()
})

test('the sidebar inline edit shows the live issue and cannot commit a duplicate name', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(cardEditInput(page).props.value, 'large', 'the edit starts from the current name')

  cardEditInput(page).props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  const alert = findElements(page.tree(), node => node.props.role === 'alert'
    && String(node.props.className ?? '').includes('pstack-models-nameIssue'))[0]
  assert.equal(alert.children.join(''), 'nameDuplicate', 'the duplicate name shows its live issue under the edit row')
  assert.equal(cardEditButtons(page)[0].props.disabled, true, 'the confirm cannot commit a duplicate name')
  cardEditButtons(page)[0].props.onClick()
  await page.settle()
  assert.equal(cardEditInput(page).props.value, 'cheap', 'the refused confirm keeps the typed edit draft')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the refused confirm changes no draft',
  )
  assert.notEqual(cardEditInput(page), undefined, 'the edit stays open after the refused confirm')
  cardEditInput(page).props.onKeyDown({ key: 'Escape' })
  await page.settle()
  assert.deepEqual(profileNames(page), ['large', 'cheap'], 'the draft kept the old name')
  page.unmount()
})

test('the sidebar inline edit cancels with Escape and closes when another profile is picked', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  cardEditInput(page).props.onChange({ target: { value: 'renamed' } })
  await page.settle()
  cardEditInput(page).props.onKeyDown({ key: 'Escape' })
  await page.settle()
  assert.equal(cardEditInput(page), undefined, 'Escape closes the inline edit')
  assert.deepEqual(profileNames(page), ['large', 'cheap'], 'Escape keeps the draft unchanged')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'Escape leaves no unsaved change',
  )

  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(cardEditInput(page).props.value, 'large', 'a reopened edit prefills the current name again')
  clickProfile(page, 'cheap')
  await page.settle()
  assert.equal(cardEditInput(page), undefined, 'picking another profile closes the inline edit')
  assert.equal(activeProfileName(page), 'cheap', 'the pick switches the profile')
  assert.deepEqual(profileNames(page), ['large', 'cheap'], 'the closed edit renamed nothing')
  page.unmount()
})

test('a clean same-path refresh closes the inline edit so a later New cannot reopen it as an edit', async () => {
  const fetch = mutableDiskFetch({ version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': 'inherit-parent' } }, cheap: { routes: {} } } })
  let session = { id: 'session-a' }
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, useSessions: () => session })
  await page.settle()
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  cardEditInput(page).props.onChange({ target: { value: 'bigger' } })
  await page.settle()

  fetch.setDisk({ version: 2, activeProfile: 'cheap', profiles: { cheap: { routes: { 'bug-fix': 'inherit-parent' } } } })
  session = { id: 'session-b' }
  newProfileInput(page).props.onChange({ target: { value: 'x' } })
  await page.settle()
  assert.equal(cardEditInput(page), undefined, 'the clean same-path refresh closes the inline edit')
  assert.deepEqual(profileNames(page), ['cheap'], 'the clean same-path refresh follows the disk')

  newProfileInput(page).props.onChange({ target: { value: 'large' } })
  await page.settle()
  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.deepEqual(profileNames(page), ['cheap', 'large'], 'the later New still creates the profile')
  assert.equal(cardEditInput(page), undefined, 'the stale edit target does not render the new card as an edit')
  assert.notEqual(buttonByText(page.tree(), 'duplicateProfile'), undefined, 'the card actions stay visible on the new card')
  assert.equal(activeProfileName(page), 'large', 'the new profile is active with its actions visible')
  page.unmount()
})

test('the unchanged Enter keeps the inline edit open and leaves the New-profile input untouched', async () => {
  const fetch = mutableDiskFetch({ version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': 'inherit-parent' } }, cheap: { routes: {} } } })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  newProfileInput(page).props.onChange({ target: { value: 'typed' } })
  await page.settle()
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(cardEditInput(page).props.value, 'large', 'the edit starts from the current name')

  cardEditInput(page).props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.notEqual(cardEditInput(page), undefined, 'the unchanged Enter keeps the inline edit open')
  assert.equal(cardEditInput(page).props.value, 'large', 'the unchanged Enter keeps the edit draft')
  assert.equal(newProfileInput(page).props.value, 'typed', 'the unchanged Enter leaves the New-profile input untouched')
  assert.deepEqual(profileNames(page), ['cheap'], 'the unchanged Enter renames nothing and keeps the edit row')
  assert.equal(cardEditButtons(page)[0].props.disabled, true, 'Enter obeys the same gate as the disabled confirm')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
    0,
    'the unchanged Enter changes no draft',
  )
  page.unmount()
})

test('composing Enter and Escape leave the sidebar inline edit untouched', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  cardEditInput(page).props.onChange({ target: { value: '大模型1' } })
  await page.settle()

  cardEditInput(page).props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true, keyCode: 229 }, preventDefault() {} })
  await page.settle()
  assert.notEqual(cardEditInput(page), undefined, 'a composing Enter keeps the inline edit open')
  assert.equal(cardEditInput(page).props.value, '大模型1', 'a composing Enter keeps the composition text')
  assert.deepEqual(profileNames(page), ['cheap'], 'a composing Enter renames nothing')

  cardEditInput(page).props.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: true, keyCode: 229 } })
  await page.settle()
  assert.notEqual(cardEditInput(page), undefined, 'a composing Escape keeps the inline edit open')
  assert.equal(cardEditInput(page).props.value, '大模型1', 'a composing Escape keeps the composition text')

  cardEditInput(page).props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 }, preventDefault() {} })
  await page.settle()
  assert.notEqual(cardEditInput(page), undefined, 'a Safari-shape Enter keeps the inline edit open')
  assert.equal(cardEditInput(page).props.value, '大模型1', 'a Safari-shape Enter keeps the composition text')
  assert.deepEqual(profileNames(page), ['cheap'], 'a Safari-shape Enter renames nothing')

  cardEditInput(page).props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.equal(cardEditInput(page), undefined, 'the plain Enter commits the rename')
  assert.deepEqual(profileNames(page), ['大模型1', 'cheap'], 'the plain Enter renames the profile')
  assert.equal(activeProfileName(page), '大模型1', 'the renamed profile stays active')
  page.unmount()
})

test('a successful New closes the inline edit while an invalid New leaves it untouched', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  cardEditInput(page).props.onChange({ target: { value: 'renamed' } })
  await page.settle()

  newProfileInput(page).props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.notEqual(cardEditInput(page), undefined, 'the invalid New leaves the inline edit untouched')
  assert.equal(cardEditInput(page).props.value, 'renamed', 'the invalid New keeps the typed edit draft')
  assert.deepEqual(profileNames(page), ['cheap'], 'the invalid New renames nothing')

  newProfileInput(page).props.onChange({ target: { value: 'new1' } })
  await page.settle()
  buttonByText(page.tree(), 'newProfile').props.onClick()
  await page.settle()
  assert.equal(cardEditInput(page), undefined, 'the successful New closes the inline edit')
  assert.equal(sidebarInputCount(page), 1, 'no card renders an edit row after the New')
  assert.deepEqual(profileNames(page), ['large', 'cheap', 'new1'], 'the successful New creates the profile and renames nothing')
  assert.equal(activeProfileName(page), 'new1', 'the created profile is active')
  page.unmount()
})

test('a successful Duplicate closes the inline edit', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  const duplicate = buttonByText(page.tree(), 'duplicateProfile')
  buttonByText(page.tree(), 'renameProfile').props.onClick()
  await page.settle()
  cardEditInput(page).props.onChange({ target: { value: 'renamed' } })
  await page.settle()
  assert.notEqual(duplicate, undefined, 'the active card offers Duplicate before the edit opens')

  duplicate.props.onClick()
  await page.settle()
  assert.equal(cardEditInput(page), undefined, 'the successful Duplicate closes the inline edit')
  assert.equal(sidebarInputCount(page), 1, 'no card renders an edit row after the Duplicate')
  assert.deepEqual(profileNames(page), ['large', 'cheap', 'profile'], 'the successful Duplicate copies the profile and renames nothing')
  assert.equal(activeProfileName(page), 'profile', 'the copied profile is active')
  page.unmount()
})

function customButton(page, role) {
  const card = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-roleCard'))
    .find(node => findElements(node, child => String(child.props.className ?? '').includes('pstack-models-roleSlug')
      && child.children.join('') === role).length > 0)
  return findElements(card, node => node.type === 'button' && node.children.join('') === 'customRoute')[0]
}

test('an inherited row hides its selects until Custom opens a blank route', async () => {
  const fetch = projectFileFetch({
    config: { version: 2, activeProfile: 'a', profiles: { a: { routes: { 'bug-fix': 'inherit-parent' } } } },
  })
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true })
  await page.settle()
  assert.equal(providerSelect(page, 'bug-fix'), undefined, 'an inherited row renders no provider select')
  customButton(page, 'bug-fix').props.onClick()
  await page.settle()
  assert.equal(providerSelect(page, 'bug-fix').props.value, '', 'the Custom click opens the blank provider route')
  choose(providerSelect(page, 'bug-fix'), 'inherit-parent')
  await page.settle()
  assert.equal(providerSelect(page, 'bug-fix'), undefined, 'inherit-parent returns the row to inherited mode')
  page.unmount()
})

test('a custom-then-inherit round trip stays clean for both inherited forms', async () => {
  const cases = [
    ['explicit inherit markers', { 'bug-fix': 'inherit-parent', hillclimb: 'inherit-parent' }],
    ['missing route keys', {}],
  ]
  for (const [label, routes] of cases) {
    const storage = createSessionStorage()
    const fetch = projectFileFetch({
      config: { version: 2, activeProfile: 'a', profiles: { a: { routes } } },
    })
    const page = mountModelsPage({ fetch: fetch.impl, confirm: () => true, sessionStorage: storage })
    await page.settle()
    assert.equal(
      findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
      0,
      `${label}: the loaded file starts clean`,
    )
    assert.equal(saveButton(page).props.disabled, true, `${label}: the save starts disabled`)

    customButton(page, 'bug-fix').props.onClick()
    await page.settle()
    choose(providerSelect(page, 'bug-fix'), 'inherit-parent')
    await page.settle()
    assert.equal(providerSelect(page, 'bug-fix'), undefined, `${label}: the round trip returns the row to inherited mode`)
    assert.equal(
      findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved')).length,
      0,
      `${label}: the round trip reports no unsaved change`,
    )
    assert.equal(saveButton(page).props.disabled, true, `${label}: the round trip keeps the save disabled`)
    assert.equal(storage.length, 0, `${label}: the round trip stores no draft`)

    customButton(page, 'hillclimb').props.onClick()
    await page.settle()
    choose(providerSelect(page, 'hillclimb'), 'p')
    await page.settle()
    choose(selectByLabel(page.tree(), 'hillclimb: modelColumn'), 'm')
    await page.settle()
    assert.ok(
      findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
      `${label}: a real route change still marks the draft dirty`,
    )
    assert.equal(saveButton(page).props.disabled, false, `${label}: a real route change still enables the save`)
    assert.equal(storage.length, 1, `${label}: a real route change still stores its draft`)
    page.unmount()
  }
})

const COMPACT_CONFIG = {
  version: 2,
  activeProfile: 'large',
  profiles: {
    large: {
      budget: 'large',
      routes: {
        'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' },
        'arena runners': [
          { provider: 'p', model: 'm', reasoning_effort: 'high' },
          { provider: 'p', model: 'm' },
          'inherit-parent',
        ],
        'how explorer': 'inherit-parent',
      },
    },
  },
}

function mountCompact(fetch, stubs = {}) {
  return mountModelsPage({ fetch: fetch.impl, confirm: () => true, surface: 'settings', ...stubs })
}

function roleHead(page, role) {
  return findElements(page.tree(), node => node.type === 'button' && typeof node.props['aria-expanded'] === 'boolean')
    .find(node => findElements(node, child => String(child.props.className ?? '').includes('pstack-models-cRoleSlug')
      && child.children.join('') === role).length > 0)
}

function openRoleHeads(page) {
  return findElements(page.tree(), node => node.type === 'button' && node.props['aria-expanded'] === true)
}

function budgetSelect(page) {
  return selectByLabel(page.tree(), 'budgetRowTitle')
}

function activeProfileSelect(page) {
  return selectByLabel(page.tree(), 'activeProfileRowTitle')
}

function compactPath(page) {
  return findElements(page.tree(), node => node.props.className === 'pstack-models-footPath')[0].children.join('')
}

function manageTrigger(page, label) {
  const set = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-cBtnSet'))[0]
  return findElements(set, node => node.type === 'button' && node.children.join('') === label)[0]
}

function manageRowButtons(page) {
  const row = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-cManageRow'))[0]
  return findElements(row, node => node.type === 'button')
}

function compactChips(page) {
  return findElements(page.tree(), node => String(node.props.className ?? '').split(/\s+/).includes('pstack-models-cChip'))
}

function compactCssBlock() {
  const marker = 'const CSS = `'
  const start = source.indexOf(marker) + marker.length
  assert.ok(start > marker.length, 'client.js carries the CSS template')
  return source.slice(start, source.indexOf('\n`', start))
}

function cssDeclarations(css, selector) {
  const pattern = new RegExp(`${selector.replace(/\./g, '\\.')}(?![\\w-])\\{([^}]*)\\}`)
  const match = css.match(pattern)
  assert.ok(match, `the stylesheet defines ${selector}`)
  return Object.fromEntries(match[1].split(';').filter(Boolean).map(decl => {
    const [name, ...value] = decl.split(':')
    return [name.trim(), value.join(':').trim()]
  }))
}

test('the compact view renders the profile card and every role row with seat chips', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG })
  const page = mountCompact(fetch)
  await page.settle()
  assert.equal(
    findElements(page.tree(), node => node.props.className === 'pstack-models-pageTitle' && node.children.join('') === 'settingsNav').length,
    1,
    'the compact page carries the settings heading',
  )
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-scopeButton')).length,
    0,
    'the compact view renders no scope bar',
  )
  assert.equal(activeProfileSelect(page).props.value, 'large')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large'])
  assert.equal(budgetSelect(page).props.value, 'large')
  for (const label of ['newProfile', 'renameProfile', 'deleteProfile']) {
    assert.ok(manageTrigger(page, label), `the ${label} trigger renders`)
  }
  const heads = findElements(page.tree(), node => typeof node.props['aria-expanded'] === 'boolean')
  assert.equal(heads.length, ROLE_ORDER.length, 'one expandable row per role')
  assert.equal(openRoleHeads(page).length, 0, 'every row starts collapsed')
  const badges = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-cSeatsBadge'))
    .map(node => node.children.join(''))
  assert.deepEqual(badges, ['3 seatCount', '1 seatCount', '1 seatCount'], 'every panel role carries a seat badge')
  const numbered = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-cChipNo'))
    .map(node => node.children.join(''))
  assert.deepEqual(numbered, ['1', '2', '3', '1', '1'], 'panel seats render numbered chips, all three arena seats included')
  assert.ok(
    compactChips(page).some(node => node.children.join('') === 'm · high'),
    'a route chip shows model and effort',
  )
  assert.ok(
    compactChips(page).some(node => node.children.join('') === 'inheritRoute'),
    'an inherited route shows the inherit chip',
  )
  assert.equal(
    compactChips(page).find(node => node.children.join('') === 'inheritRoute').props.className,
    'pstack-models-cChip pstack-models-cChipInherit',
    'the inherit chip carries the inherit style',
  )
  assert.equal(
    compactChips(page).find(node => node.children.join('') === 'm · high').props.className,
    'pstack-models-cChip',
    'a plain route chip stays unmodified',
  )
  assert.equal(compactPath(page), '/home/.dsh/pstack-models.json', 'the footer shows the file path')
  const idleActions = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-footActions'))[0]
  assert.ok(String(idleActions.props.className).includes('pstack-models-footIdle'), 'the clean footer mutes its buttons')
  assert.equal(buttonByText(page.tree(), 'restoreButton').props.disabled, false)
  assert.equal(buttonByText(page.tree(), 'save').props.disabled, true, 'a clean draft cannot save')
  page.unmount()

  const malformed = userFileFetch({
    config: { ...COMPACT_CONFIG, profiles: { large: { ...COMPACT_CONFIG.profiles.large, routes: { ...COMPACT_CONFIG.profiles.large.routes, 'swarm workers': 5 } } } },
  })
  const brokenPage = mountCompact(malformed)
  await brokenPage.settle()
  assert.ok(
    compactChips(brokenPage).some(node => String(node.props.className).includes('pstack-models-cChipMuted')
      && node.children.join('') === 'invalidRoute'),
    'a malformed route falls back to a muted chip',
  )
  brokenPage.unmount()
})

test('a collapsed compact role row surfaces the validation tags of its active-profile routes', async () => {
  const broken = userFileFetch({
    config: { version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'gone' } } } } },
  })
  const page = mountCompact(broken)
  await page.settle()
  assert.equal(openRoleHeads(page).length, 0, 'every row starts collapsed')
  assert.equal(
    findElements(page.tree(), node => node.props.className === 'pstack-models-cBody').length,
    0,
    'no expanded body hides the feedback',
  )
  assert.equal(buttonByText(page.tree(), 'save').props.disabled, true, 'the invalid active route disables the save')
  const tags = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-tagError'))
    .map(node => node.children.join(''))
  assert.ok(tags.includes('invalidRoute'), 'the collapsed row shows the issue tag near the row')
  page.unmount()

  const okPage = mountCompact(userFileFetch())
  await okPage.settle()
  assert.equal(
    findElements(okPage.tree(), node => String(node.props.className ?? '').includes('pstack-models-tagError')).length,
    0,
    'a valid active profile shows no issue tag',
  )
  okPage.unmount()
})

test('a version-1 migration file renders an enabled save without the idle mute', async () => {
  const page = mountCompact(userFileFetch({ sourceVersion: 1 }))
  await page.settle()
  assert.equal(buttonByText(page.tree(), 'save').props.disabled, false, 'the migration state enables the save')
  const actions = findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-footActions'))[0]
  assert.ok(
    !String(actions.props.className).includes('pstack-models-footIdle'),
    'an enabled save drops the idle mute',
  )
  page.unmount()
})

test('the compact role name column flexes so the seat badge never clips', () => {
  const css = compactCssBlock()
  const text = cssDeclarations(css, '.pstack-models-cRoleText')
  assert.equal(text.flex, '0 1 auto', 'the name column sizes to its content and shrinks when squeezed')
  assert.equal(text.width, undefined, 'the name column carries no fixed width that clips the badge')
  assert.equal(text['min-width'], '0', 'the name column may give up space to the route column')
  const name = cssDeclarations(css, '.pstack-models-cRoleName')
  assert.equal(name.overflow, undefined, 'the name row itself never clips its badge')
  assert.equal(name['white-space'], 'nowrap', 'the name stays on one line')
  const nameText = cssDeclarations(css, '.pstack-models-cRoleNameText')
  assert.equal(nameText.overflow, 'hidden', 'only the name text clips')
  assert.equal(nameText['text-overflow'], 'ellipsis', 'the clipped name text shows an ellipsis')
  assert.equal(nameText['min-width'], '0', 'the name text absorbs the squeeze before the badge does')
  assert.equal(cssDeclarations(css, '.pstack-models-cSeatsBadge').flex, 'none', 'the badge never shrinks')
  assert.equal(cssDeclarations(css, '.pstack-models-cRoute').flex, 'none', 'the route column keeps its full size')
})

test('the compact role head renders the badge as a sibling of the wrapped name text', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG })
  const page = mountCompact(fetch)
  await page.settle()
  const heads = findElements(page.tree(), node => node.type === 'button' && typeof node.props['aria-expanded'] === 'boolean')
  assert.equal(heads.length, ROLE_ORDER.length, 'one name row per role')
  const panelRoles = new Set(['arena runners', 'arena cross-judge pool', 'interrogate reviewers'])
  for (const head of heads) {
    const slug = findElements(head, node => String(node.props.className ?? '').includes('pstack-models-cRoleSlug'))[0].children.join('')
    const row = findElements(head, node => String(node.props.className ?? '').split(/\s+/).includes('pstack-models-cRoleName'))[0]
    const [text, badge] = row.children
    assert.equal(text.props.className, 'pstack-models-cRoleNameText', `the ${slug} name text is a shrinkable item`)
    assert.equal(
      badge === null ? null : badge.props.className,
      panelRoles.has(slug) ? 'pstack-models-cSeatsBadge' : null,
      `the ${slug} badge sits beside the name text`,
    )
  }
  page.unmount()
})

test('the sticky footer consumes the scroll padding and bleeds only the column padding', () => {
  const css = compactCssBlock()
  assert.equal(
    cssDeclarations(css, '.pstack-models-compact')['margin-bottom'],
    '-24px',
    'the compact root extends into the scroll container bottom padding',
  )
  const foot = cssDeclarations(css, '.pstack-models-foot')
  assert.equal(foot.position, 'sticky', 'the footer sticks above the scrolled content')
  assert.equal(foot.bottom, '-24px', 'the sticky inset cancels the scroll padding so the footer pins flush')
  const media = css.slice(css.indexOf('@media (max-width:767px)'))
  assert.ok(media.startsWith('@media (max-width:767px)'), 'the narrow layout block exists')
  const narrow = cssDeclarations(media, '.pstack-models-foot')
  assert.equal(narrow['margin-inline'], '-16px', 'the narrow settings column bleeds its own 16px padding')
  assert.equal(narrow['padding-inline'], '16px', 'the narrow footer padding matches the column padding')
})

test('a role row expands its editor, a second click collapses it, and one row stays open', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG })
  const page = mountCompact(fetch)
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: providerColumn'), undefined, 'collapsed rows hide their editors')
  roleHead(page, 'bug-fix').props.onClick()
  await page.settle()
  assert.equal(roleHead(page, 'bug-fix').props['aria-expanded'], true)
  assert.equal(selectByLabel(page.tree(), 'bug-fix: providerColumn').props.value, 'p')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: modelColumn').props.value, 'm')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'high')
  assert.equal(openRoleHeads(page).length, 1)

  roleHead(page, 'arena runners').props.onClick()
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: providerColumn'), undefined, 'opening a second role closes the first')
  assert.equal(selectByLabel(page.tree(), 'arena runners: providerColumn').props.value, 'p', 'seat 1 keeps the accessible name of the wide page')
  assert.equal(selectByLabel(page.tree(), 'seatLabel 2: providerColumn').props.value, 'p', 'seat 2 renders its own editor')
  assert.equal(selectByLabel(page.tree(), 'seatLabel 3: providerColumn'), undefined, 'an inherited seat hides its selects')
  assert.ok(
    findElements(page.tree(), node => node.type === 'button' && node.props['aria-label'] === 'seatLabel 3: customRoute')[0],
    'an inherited seat offers the Custom button',
  )
  assert.ok(
    findElements(page.tree(), node => node.type === 'button' && node.props['aria-label'] === 'seatLabel 2: removeSeat')[0],
    'panel seats offer their remove button',
  )
  const addSeat = findElements(page.tree(), node => node.type === 'button' && node.children.join('') === '＋ addSeat')[0]
  assert.equal(addSeat.props.disabled, true, 'the seat limit disables the add-seat button')
  assert.equal(addSeat.props.title, 'seatLimitTitle')

  roleHead(page, 'arena runners').props.onClick()
  await page.settle()
  assert.equal(openRoleHeads(page).length, 0, 'the second click collapses the row')
  assert.equal(selectByLabel(page.tree(), 'arena runners: providerColumn'), undefined)
  page.unmount()
})

test('a budget change marks the draft dirty and the save PUTs the new budget', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG })
  const page = mountCompact(fetch)
  await page.settle()
  choose(budgetSelect(page), 'medium')
  await page.settle()
  assert.equal(budgetSelect(page).props.value, 'medium')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-footDirty'))[0],
    'the budget edit marks the draft dirty',
  )
  assert.equal(
    String(findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-footActions'))[0].props.className)
      .includes('pstack-models-footIdle'),
    false,
    'the dirty footer unmutes its buttons',
  )
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.puts.length, 1)
  assert.equal(fetch.puts[0].scope, 'user', 'the compact save always writes user scope')
  assert.equal(fetch.puts[0].project, undefined)
  assert.equal(fetch.puts[0].config.profiles.large.budget, 'medium')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the save reports success')

  choose(budgetSelect(page), '')
  await page.settle()
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-footDirty')).length,
    1,
    'clearing the budget marks the draft dirty again',
  )
  saveButton(page).props.onClick()
  await page.settle()
  assert.equal(fetch.puts.length, 2)
  assert.equal(Object.hasOwn(fetch.puts[1].config.profiles.large, 'budget'), false, 'the unset pick removes the key')
  assert.equal(saveButton(page).props.disabled, true, 'the saved draft is clean again')
  page.unmount()
})

test('the compact budget select disables while no profile is active and enables when one is', async () => {
  const fetch = userFileFetch({ config: { version: 2, profiles: { large: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  const { NO_ACTIVE_PROFILE } = page.module.helpers
  assert.equal(activeProfileSelect(page).props.value, NO_ACTIVE_PROFILE, 'no profile is active on load')
  assert.equal(budgetSelect(page).props.disabled, true, 'the budget select disables without an active profile')
  page.unmount()

  const activePage = mountCompact(userFileFetch({ config: COMPACT_CONFIG }))
  await activePage.settle()
  assert.equal(activeProfileSelect(activePage).props.value, 'large', 'a profile is active on load')
  assert.equal(budgetSelect(activePage).props.disabled, false, 'the budget select enables with an active profile')
  activePage.unmount()
})

test('the compact active-profile select renders a truthful disabled placeholder when no profile is active', async () => {
  const fetch = userFileFetch({ config: { version: 2, profiles: { large: { routes: {} }, cheap: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  const { NO_ACTIVE_PROFILE } = page.module.helpers
  const select = activeProfileSelect(page)
  assert.equal(select.props.value, NO_ACTIVE_PROFILE, 'the select value carries the sentinel without an active profile')
  const [placeholder, ...profiles] = select.children
  assert.equal(placeholder.props.value, select.props.value, 'the select value matches the selected placeholder option')
  assert.equal(placeholder.props.value, NO_ACTIVE_PROFILE, 'the placeholder value is a sentinel no real name can collide with')
  assert.equal(placeholder.props.disabled, true, 'the placeholder option is disabled')
  assert.equal(placeholder.children.join(''), 'noActiveProfile', 'the placeholder shows the localized no-active message')
  assert.deepEqual(profiles.map(option => option.props.value), ['large', 'cheap'], 'the real profiles follow the placeholder')

  choose(select, NO_ACTIVE_PROFILE)
  await page.settle()
  assert.equal(activeProfileSelect(page).props.value, NO_ACTIVE_PROFILE, 'the placeholder value never switches the profile')
  choose(activeProfileSelect(page), 'gone')
  await page.settle()
  assert.equal(activeProfileSelect(page).props.value, NO_ACTIVE_PROFILE, 'a name outside the profiles never switches the profile')

  choose(activeProfileSelect(page), 'cheap')
  await page.settle()
  const picked = activeProfileSelect(page)
  assert.equal(picked.props.value, 'cheap', 'picking a real profile activates it')
  assert.deepEqual(picked.children.map(option => option.props.value), ['large', 'cheap'], 'the placeholder disappears once a profile is active')
  assert.equal(budgetSelect(page).props.disabled, false, 'the pick enables the budget editor')
  page.unmount()
})

test('a deleted active profile leaves the placeholder and one pick reactivates the remaining profile', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  const { NO_ACTIVE_PROFILE } = page.module.helpers
  manageTrigger(page, 'deleteProfile').props.onClick()
  await page.settle()
  let select = activeProfileSelect(page)
  assert.equal(select.props.value, NO_ACTIVE_PROFILE, 'the deleted profile leaves the placeholder selected')
  assert.deepEqual(select.children.map(option => option.props.value), [NO_ACTIVE_PROFILE, 'cheap'], 'the placeholder heads the option list')
  assert.equal(select.children[0].props.disabled, true, 'the placeholder stays disabled after the delete')

  choose(select, 'cheap')
  await page.settle()
  select = activeProfileSelect(page)
  assert.equal(select.props.value, 'cheap', 'picking the remaining profile activates it')
  assert.deepEqual(select.children.map(option => option.props.value), ['cheap'], 'the placeholder is gone while a profile is active')
  page.unmount()
})

test('the compact manage row creates, renames, and deletes profiles inline', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG })
  const page = mountCompact(fetch)
  await page.settle()
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  assert.equal(nameInput(), undefined, 'no inline row before a manage trigger')

  manageTrigger(page, 'newProfile').props.onClick()
  await page.settle()
  assert.equal(nameInput().props.value, 'profile', 'the new flow prefills the next free name')
  nameInput().props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  manageRowButtons(page)[0].props.onClick()
  await page.settle()
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', 'cheap'])
  assert.equal(activeProfileSelect(page).props.value, 'cheap', 'the created profile becomes active')
  assert.equal(nameInput(), undefined, 'the inline row closes after success')

  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(nameInput().props.value, 'cheap', 'the rename flow prefills the active name')
  nameInput().props.onChange({ target: { value: 'cheaper' } })
  await page.settle()
  manageRowButtons(page)[0].props.onClick()
  await page.settle()
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', 'cheaper'])
  assert.equal(activeProfileSelect(page).props.value, 'cheaper')

  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  nameInput().props.onChange({ target: { value: '' } })
  await page.settle()
  manageRowButtons(page)[0].props.onClick()
  await page.settle()
  assert.ok(
    findElements(page.tree(), node => node.props.role === 'alert' && node.children.join('') === 'nameBlank')[0],
    'a blank name keeps the row open with its issue',
  )
  manageRowButtons(page)[1].props.onClick()
  await page.settle()
  assert.equal(nameInput(), undefined, 'cancel closes the inline row')

  manageTrigger(page, 'deleteProfile').props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['deleteProfileConfirm'], 'the delete asks with the localized message')
  assert.equal(activeProfileSelect(page).props.value, 'large', 'the pointer lands back on the disk profile')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large'], 'the draft-only profile is gone from the pick')
  assert.equal(fetch.puts.length, 0, 'the delete of a draft-only profile writes nothing')
  page.unmount()
})

test('the compact rename edit labels its mode, validates live, and confirms with Enter', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  const focusCalls = []
  const selectCalls = []
  FakeNode.prototype.focus = function () { focusCalls.push(this) }
  FakeNode.prototype.select = function () { selectCalls.push(this) }
  try {
    manageTrigger(page, 'renameProfile').props.onClick()
    await page.settle()
  } finally {
    delete FakeNode.prototype.focus
    delete FakeNode.prototype.select
  }
  assert.equal(focusCalls.length, 1, 'opening the edit focuses its input once')
  assert.equal(selectCalls.length, 1, 'opening the edit selects its text once')
  assert.equal(focusCalls[0], findElements(page.tree(), node => node.type === 'input')[0].dom, 'the focused node is the edit input')
  const modeLabel = () => findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-cManageLabel'))[0]
  assert.equal(modeLabel().children.join(''), 'renameProfile', 'the row labels itself as a rename')
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  assert.equal(nameInput().props.value, 'large', 'the rename edit prefills the active name')
  assert.equal(nameInput().props['aria-label'], 'renameProfile', 'the edit input is labelled with the mode')
  assert.equal(manageRowButtons(page)[0].props.disabled, true, 'the unchanged name disables confirm')

  nameInput().props.onChange({ target: { value: 'cheap' } })
  await page.settle()
  const alert = () => findElements(page.tree(), node => node.props.role === 'alert'
    && String(node.props.className ?? '').includes('pstack-models-nameIssue'))[0]
  assert.equal(alert().children.join(''), 'nameDuplicate', 'the duplicate name shows its live issue')
  assert.equal(manageRowButtons(page)[0].props.disabled, true, 'the invalid name keeps confirm disabled')
  nameInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', 'cheap'], 'Enter cannot commit the invalid rename')

  nameInput().props.onChange({ target: { value: 'bigger' } })
  await page.settle()
  assert.equal(alert(), undefined, 'a valid name clears the live issue')
  assert.equal(manageRowButtons(page)[0].props.disabled, false, 'a valid name enables confirm')
  nameInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['bigger', 'cheap'], 'Enter commits the valid rename')
  assert.equal(activeProfileSelect(page).props.value, 'bigger', 'the renamed profile stays active')
  assert.equal(nameInput(), undefined, 'Enter closes the edit')

  manageTrigger(page, 'newProfile').props.onClick()
  await page.settle()
  assert.equal(modeLabel().children.join(''), 'newProfile', 'the row labels itself as a create')
  nameInput().props.onKeyDown({ key: 'Escape' })
  await page.settle()
  assert.equal(nameInput(), undefined, 'Escape closes the create row')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['bigger', 'cheap'], 'Escape created nothing')

  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  nameInput().props.onChange({ target: { value: 'renamed' } })
  await page.settle()
  nameInput().props.onKeyDown({ key: 'Escape' })
  await page.settle()
  assert.equal(nameInput(), undefined, 'Escape closes the rename row')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['bigger', 'cheap'], 'Escape keeps the profile names')
  page.unmount()
})

test('composing Enter and Escape leave the compact rename row untouched', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  nameInput().props.onChange({ target: { value: '大模型1' } })
  await page.settle()

  nameInput().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true, keyCode: 229 }, preventDefault() {} })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'a composing Enter keeps the rename row open')
  assert.equal(nameInput().props.value, '大模型1', 'a composing Enter keeps the composition text')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', 'cheap'], 'a composing Enter renames nothing')

  nameInput().props.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: true, keyCode: 229 } })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'a composing Escape keeps the rename row open')
  assert.equal(nameInput().props.value, '大模型1', 'a composing Escape keeps the composition text')

  nameInput().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 }, preventDefault() {} })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'a Safari-shape Enter keeps the rename row open')
  assert.equal(nameInput().props.value, '大模型1', 'a Safari-shape Enter keeps the composition text')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', 'cheap'], 'a Safari-shape Enter renames nothing')

  nameInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.equal(nameInput(), undefined, 'the plain Enter commits the rename')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['大模型1', 'cheap'], 'the plain Enter renames the profile')
  assert.equal(activeProfileSelect(page).props.value, '大模型1', 'the renamed profile stays active')
  page.unmount()
})

test('composing Enter and Escape leave the compact create row untouched', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  manageTrigger(page, 'newProfile').props.onClick()
  await page.settle()
  nameInput().props.onChange({ target: { value: '大模型1' } })
  await page.settle()

  nameInput().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: true, keyCode: 229 }, preventDefault() {} })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'a composing Enter keeps the create row open')
  assert.equal(nameInput().props.value, '大模型1', 'a composing Enter keeps the composition text')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large'], 'a composing Enter creates nothing')

  nameInput().props.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: true, keyCode: 229 } })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'a composing Escape keeps the create row open')
  assert.equal(nameInput().props.value, '大模型1', 'a composing Escape keeps the composition text')

  nameInput().props.onKeyDown({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 229 }, preventDefault() {} })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'a Safari-shape Enter keeps the create row open')
  assert.equal(nameInput().props.value, '大模型1', 'a Safari-shape Enter keeps the composition text')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large'], 'a Safari-shape Enter creates nothing')

  nameInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.equal(nameInput(), undefined, 'the plain Enter creates the profile')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', '大模型1'], 'the plain Enter adds the composed name')
  assert.equal(activeProfileSelect(page).props.value, '大模型1', 'the created profile is active')
  page.unmount()
})

test('the compact select activates an existing blank-name profile and keeps the placeholder distinct', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'ok', profiles: { ok: { routes: {} }, '': { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  assert.deepEqual(
    activeProfileSelect(page).children.map(option => option.props.value),
    ['ok', ''],
    'the blank name stays a real selectable option beside its siblings',
  )
  choose(activeProfileSelect(page), '')
  await page.settle()
  assert.equal(activeProfileSelect(page).props.value, '', 'the blank-name profile activates through the select')
  assert.equal(budgetSelect(page).props.disabled, false, 'the activation enables the budget editor for the blank-name profile')
  page.unmount()

  const noneActive = userFileFetch({ config: { version: 2, profiles: { '': { routes: {} }, ok: { routes: {} } } } })
  const nonePage = mountCompact(noneActive)
  await nonePage.settle()
  const { NO_ACTIVE_PROFILE } = nonePage.module.helpers
  const select = activeProfileSelect(nonePage)
  assert.equal(select.props.value, NO_ACTIVE_PROFILE, 'the placeholder state shows the sentinel, never the "" name')
  assert.equal(select.children[0].props.value, NO_ACTIVE_PROFILE, 'the placeholder option carries the sentinel value')
  assert.equal(select.children[0].props.disabled, true, 'the placeholder option stays disabled')
  choose(select, '')
  await nonePage.settle()
  assert.equal(activeProfileSelect(nonePage).props.value, '', 'a real blank-name profile still activates from the placeholder state')
  nonePage.unmount()
})

test('a profile pick closes the inline manage row and clears its validation alert', async () => {
  const fetch = userFileFetch({ config: { version: 2, activeProfile: 'large', profiles: { large: { routes: {} }, cheap: { routes: {} } } } })
  const page = mountCompact(fetch)
  await page.settle()
  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  findElements(page.tree(), node => node.type === 'input')[0].props.onChange({ target: { value: '' } })
  await page.settle()
  manageRowButtons(page)[0].props.onClick()
  await page.settle()
  assert.ok(
    findElements(page.tree(), node => node.props.role === 'alert' && node.children.join('') === 'nameBlank')[0],
    'the blank confirm keeps the row open with its alert',
  )
  choose(activeProfileSelect(page), 'cheap')
  await page.settle()
  assert.equal(activeProfileSelect(page).props.value, 'cheap', 'the pick switches the active profile')
  assert.equal(
    findElements(page.tree(), node => node.type === 'input').length,
    0,
    'the pick closes the manage row',
  )
  assert.equal(
    findElements(page.tree(), node => node.props.role === 'alert' && String(node.props.className ?? '').includes('pstack-models-nameIssue')).length,
    0,
    'the pick clears the stale validation alert',
  )
  page.unmount()
})

test('a clean compact pick writes the pointer at once and asks nothing', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const fetch = mutableDiskFetch(config)
  const page = mountCompact(fetch)
  await page.settle()

  choose(activeProfileSelect(page), 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, [], 'the clean pick asks nothing')
  assert.equal(fetch.puts.length, 1, 'the pick writes the pointer at once')
  assert.deepEqual(fetch.puts[0].config, { ...plain(config), activeProfile: 'cheap' }, 'the PUT carries the file content plus the pointer')
  assert.equal(fetch.disk().activeProfile, 'cheap', 'the write landed the pointer')
  assert.equal(activeProfileSelect(page).props.value, 'cheap', 'the pointer moved')
  assert.equal(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-footDirty')).length,
    0,
    'the pick leaves the page clean',
  )
  assert.equal(page.sessionStorage.length, 0, 'the pick stores no draft')
  assert.deepEqual(statusTexts(page), ['saveSuccess'], 'the footer reports the write')
  page.unmount()
})

test('a dirty compact pick asks once, keeps the edit, and a failed write reverts the pointer', async () => {
  const config = {
    version: 2,
    activeProfile: 'large',
    profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } }, cheap: { routes: {} } },
  }
  const inner = mutableDiskFetch(config)
  let failPut = false
  const impl = async (url, init = {}) => {
    if ((init.method ?? 'GET') === 'PUT' && failPut) {
      return { ok: false, status: 500, json: async () => ({ error: { code: 'INTERNAL', message: 'server unavailable' } }) }
    }
    return inner.impl(url, init)
  }
  const page = mountCompact({ impl })
  await page.settle()
  choose(budgetSelect(page), 'medium')
  await page.settle()

  choose(activeProfileSelect(page), 'cheap')
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['profileSwitchConfirm'], 'the dirty pick asks the reminder once')
  assert.equal(inner.puts.length, 1, 'the pick writes the pointer at once')
  assert.deepEqual(inner.puts[0].config, { ...plain(config), activeProfile: 'cheap' }, 'the PUT carries the file content plus the pointer, never the edit')
  assert.equal(activeProfileSelect(page).props.value, 'cheap', 'the pointer moved')
  const stored = JSON.parse(page.sessionStorage.getItem(page.sessionStorage.key(0))).config
  assert.equal(stored.profiles.large.budget, 'medium', 'the edit stays in the draft')
  assert.equal(stored.activeProfile, 'cheap', 'the stored draft keeps the switched pointer')

  failPut = true
  choose(activeProfileSelect(page), 'large')
  await page.settle()
  assert.equal(page.confirmCalls.filter(message => message === 'profileSwitchConfirm').length, 2, 'each dirty pick asks once')
  assert.equal(inner.puts.length, 1, 'the failed write adds no PUT')
  assert.equal(activeProfileSelect(page).props.value, 'cheap', 'the failed write reverts the pointer')
  assert.deepEqual(statusTexts(page), ['saveFailed server unavailable'], 'the footer reports the failed write')
  page.unmount()
})

test('a confirmed restore closes the inline manage flow so it cannot confirm a generated name', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG })
  const page = mountCompact(fetch)
  await page.settle()
  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  nameInput().props.onChange({ target: { value: 'renamed' } })
  await page.settle()
  choose(budgetSelect(page), 'medium')
  await page.settle()
  buttonByText(page.tree(), 'restoreButton').props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['reloadConfirm'], 'the restore asks with the localized message')
  assert.equal(
    findElements(page.tree(), node => node.type === 'input').length,
    0,
    'the restore closes the in-progress manage row',
  )
  assert.equal(
    findElements(page.tree(), node => node.props.role === 'alert' && String(node.props.className ?? '').includes('pstack-models-nameIssue')).length,
    0,
    'the restore clears the manage alert',
  )
  assert.equal(activeProfileSelect(page).props.value, 'large', 'the restore keeps the active profile unchanged')
  assert.equal(budgetSelect(page).props.value, 'large', 'the restore drops the budget edit')
  manageTrigger(page, 'newProfile').props.onClick()
  await page.settle()
  assert.equal(nameInput().props.value, 'profile', 'the next inline flow starts from the reset free name')
  page.unmount()
})

test('a clean same-path refresh closes the compact rename row so it cannot rename the new active profile', async () => {
  const fetch = mutableDiskFetch({ version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': 'inherit-parent' } }, cheap: { routes: {} } } })
  let session = { id: 'session-a' }
  const page = mountCompact(fetch, { useSessions: () => session })
  await page.settle()
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(nameInput().props.value, 'large', 'the rename row prefills the active name')
  nameInput().props.onChange({ target: { value: 'renamed' } })
  await page.settle()

  fetch.setDisk({ version: 2, activeProfile: 'cheap', profiles: { cheap: { routes: { 'bug-fix': 'inherit-parent' } } } })
  session = { id: 'session-b' }
  nameInput().props.onChange({ target: { value: 'renamed' } })
  await page.settle()
  assert.equal(findElements(page.tree(), node => node.type === 'input').length, 0, 'the clean same-path refresh closes the rename row')
  assert.equal(activeProfileSelect(page).props.value, 'cheap', 'the refresh follows the new active profile')

  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(nameInput().props.value, 'cheap', 'the reopened row renames the profile the user opens it for')
  page.unmount()
})

test('the unchanged Enter keeps the compact rename row open', async () => {
  const fetch = mutableDiskFetch({ version: 2, activeProfile: 'large', profiles: { large: { routes: { 'bug-fix': 'inherit-parent' } }, cheap: { routes: {} } } })
  const page = mountCompact(fetch)
  await page.settle()
  const nameInput = () => findElements(page.tree(), node => node.type === 'input')[0]
  manageTrigger(page, 'renameProfile').props.onClick()
  await page.settle()
  assert.equal(nameInput().props.value, 'large', 'the rename row prefills the active name')

  nameInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
  await page.settle()
  assert.notEqual(nameInput(), undefined, 'the unchanged Enter keeps the rename row open')
  assert.equal(nameInput().props.value, 'large', 'the unchanged Enter keeps the typed name')
  assert.deepEqual(activeProfileSelect(page).children.map(option => option.props.value), ['large', 'cheap'], 'the unchanged Enter renames nothing')
  assert.equal(manageRowButtons(page)[0].props.disabled, true, 'Enter obeys the same gate as the disabled confirm')
  page.unmount()
})

test('the compact view stays on the user file and follows the main-view session', async () => {
  const fetch = userFileFetch({ config: COMPACT_CONFIG, projects: [{ path: '/proj', title: 'proj' }] })
  const page = mountCompact(fetch)
  await page.settle()
  assert.equal(compactPath(page), '/home/.dsh/pstack-models.json', 'the bootstrap does not switch the compact view to the project file')
  assert.ok(
    fetch.requests.length > 0 && fetch.requests.every(request => !request.includes('project=')),
    'no request names a project',
  )
  page.unmount()

  const useSessions = selector => selector({
    byId: { 'session-1': { id: 'session-1', cwd: '/work', retainedBy: { mainView: 1 } } },
  })
  fetch.requests.length = 0
  const sessionPage = mountCompact(fetch, { useSessions })
  await sessionPage.settle()
  assert.ok(
    fetch.requests.length > 0 && fetch.requests.every(request => request.includes('session=session-1') && request.includes('cwd=%2Fwork')),
    'the compact section asks for the main-view session and its cwd',
  )
  sessionPage.unmount()
})
