import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { ROLE_ORDER, SEAT_LIMITS } from '../lib/models.js'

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
  assert.deepEqual(Array.from(module.inject), ['slots', 'locale'], 'locale is a hard dependency: cordis refuses an undeclared service')
  assert.equal(typeof module.apply, 'function')
  return { definition, module, requires, React }
}

function applyClient(module) {
  const registrations = []
  const localeCalls = []
  const effects = []
  const ctx = {
    effect(fn) {
      effects.push(fn)
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : undefined
    },
    locale: {
      register(ns, dicts) {
        localeCalls.push({ ns, dicts })
        return () => {}
      },
    },
    slots: {
      inject(owner, install) {
        assert.equal(owner, 'plugins.row.config')
        install()
      },
      register(options, component) {
        registrations.push({ options, component })
      },
    },
  }
  module.apply(ctx)
  return { registrations, localeCalls, effects }
}

test('registers the models page into the plugins.row.config slot', () => {
  const { module, requires } = loadClient()
  const { registrations, localeCalls, effects } = applyClient(module)
  assert.equal(effects.length, 1)
  assert.deepEqual(localeCalls.map(call => call.ns), ['pstack.models'])
  assert.equal(registrations.length, 1)
  assert.deepEqual(plain(registrations[0].options), {
    name: 'plugins.row.config',
    key: '@tanyun/pstack-dsh#pstack-dsh',
    locale: 'pstack.models',
  })
  assert.equal(typeof registrations[0].component, 'function')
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
  const renamed = withRenamedProfile(budgetCopy, 'd2')
  assert.equal(renamed.activeProfile, 'd2')
  assert.deepEqual(Object.keys(renamed.profiles), ['a', 'b', 'd2'])
  assert.equal(renamed.profiles.d2.budget, 'large')
  assert.equal(Object.hasOwn(withRenamedProfile(renamed, 'd2').profiles, 'd2'), true)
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
  assert.equal(profileNameIssue('b', { a: {} }, undefined), null)
  const renamed = withRenamedProfile(
    { version: 2, activeProfile: 'a', profiles: { a: { routes: {} }, c: { routes: {} } } },
    'b',
  )
  assert.equal(renamed.activeProfile, 'b')
  assert.deepEqual(Object.keys(renamed.profiles), ['b', 'c'])
  const reserved = withRenamedProfile(
    { version: 2, activeProfile: 'a', profiles: JSON.parse('{"a":{"routes":{}},"__proto__":{"routes":{}}}') },
    'b',
  )
  assert.deepEqual(Object.keys(reserved.profiles), ['b', '__proto__'])
  assert.equal(Object.hasOwn(reserved.profiles, '__proto__'), true)
  const { localeCalls } = applyClient(module)
  const { dicts } = localeCalls[0]
  assert.ok(dicts.en.nameReserved.length > 0, 'en carries nameReserved')
  assert.ok(dicts.zh.nameReserved.length > 0, 'zh carries nameReserved')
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
})

test('client role constants stay in parity with the format module', () => {
  const { module } = loadClient()
  assert.deepEqual(plain(module.helpers.ROLE_ORDER), ROLE_ORDER)
  assert.deepEqual(plain(module.helpers.SEAT_LIMITS), SEAT_LIMITS)
})
