import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { ROLE_ORDER, SEAT_LIMITS } from '../lib/models.js'
import { FakeNode, mountModelsPage, selectByLabel, choose, createSessionStorage } from './helpers/models-page.js'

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

function loadClientWithReact(React) {
  const loads = []
  const require = id => {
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
  return loads[0].factory(require)
}

function renderModelsForm(overrides = {}) {
  const data = overrides.data ?? {
    path: '/home/.dsh/pstack-models.json',
    exists: true,
    sourceVersion: 2,
    config: { version: 2, activeProfile: 'a', profiles: { a: { routes: {} } } },
    projects: overrides.projects ?? [],
    routes: [],
    shadowedBy: null,
    envOverride: null,
  }
  const states = [
    'user',
    null,
    data,
    overrides.draft ?? plain(data.config),
    null,
    overrides.loading ?? false,
    '',
    null,
    overrides.saveState ?? null,
    0,
  ]
  let cursor = 0
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    useState(initial) {
      const value = cursor < states.length ? states[cursor] : initial
      cursor += 1
      return [value, () => {}]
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
  const module = loadClientWithReact(React)
  const { registrations } = applyClient(module)
  const page = registrations[0].component({ t: key => key, view: 'page' })
  return page.type(page.props)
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
  assert.deepEqual(plain(draft), frozen, 'the draft is not mutated')
})

test('one editors fieldset disables every editing control while a save runs', () => {
  const idle = renderModelsForm()
  const saving = renderModelsForm({ saveState: { kind: 'saving' } })
  const fieldsets = findElements(saving, node => node.type === 'fieldset')
  assert.equal(fieldsets.length, 1, 'exactly one fieldset wraps the editors')
  assert.equal(fieldsets[0].props.className, 'pstack-models-editors')
  assert.equal(fieldsets[0].props.disabled, true, 'the fieldset is disabled while a save runs')
  assert.deepEqual(
    fieldsets[0].children.map(child => child.type.name),
    ['ProfileSection', 'RolesTable'],
    'the fieldset wraps the profile and roles editors',
  )
  assert.equal(
    findElements(idle, node => node.type === 'fieldset')[0].props.disabled,
    false,
    'the fieldset is enabled when no save runs',
  )
  const reset = source.match(/\.pstack-models-editors\{[^}]*\}/)?.[0] ?? ''
  for (const declaration of ['margin:0', 'padding:0', 'border:0', 'min-width:0']) {
    assert.ok(reset.includes(declaration), `the fieldset reset sets ${declaration}`)
  }
})

test('a load in flight makes every editing control read-only', () => {
  const routes = Object.fromEntries(ROLE_ORDER.map(role => [role, { provider: 'p', model: 'm' }]))
  const draft = { version: 2, activeProfile: 'a', profiles: { a: { routes } } }
  const projects = [{ path: '/proj', title: 'proj' }]
  const controls = loading => {
    const tree = renderModelsForm({ loading, projects, draft })
    const bar = findElements(tree, node => typeof node.type === 'function' && 'onScopeChange' in node.props)[0]
    const renderedBar = bar.type(bar.props)
    const byLabel = label => findElements(renderedBar, node => node.type === 'button')
      .find(button => button.children.join('') === label)
    const section = findElements(tree, node => typeof node.type === 'function' && 'onSelectProfile' in node.props)[0]
    const renderedSection = section.type(section.props)
    const table = findElements(tree, node => typeof node.type === 'function' && 'routes' in node.props && 'onProvider' in node.props)[0]
    const rows = findElements(table.type(table.props), node => typeof node.type === 'function' && 'row' in node.props)
    return {
      scopeProject: byLabel('scopeProject'),
      scopeUser: byLabel('scopeUser'),
      projectSelect: findElements(renderedBar, node => node.type === 'select')[0],
      fieldset: findElements(tree, node => node.type === 'fieldset')[0],
      chips: findElements(renderedSection, node => node.type === 'button'
        && String(node.props.className).includes('pstack-models-profile')),
      selects: rows.flatMap(row => findElements(row.type(row.props), node => node.type === 'select')),
    }
  }
  const during = controls(true)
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
  const idle = controls(false)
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

test('claimsKeepDraft lets only the named refresh id keep the draft', () => {
  const { module } = loadClient()
  const { claimsKeepDraft } = module.helpers
  const claimed = claimsKeepDraft(4, 4)
  assert.deepEqual(plain(claimed), { keep: true, next: null }, 'the matching id claims')
  assert.deepEqual(plain(claimsKeepDraft(claimed.next, 4)), { keep: false, next: null }, 'the claim clears the flag, so it claims once')
  assert.deepEqual(plain(claimsKeepDraft(4, 5)), { keep: false, next: 4 }, 'a different id does not claim')
  assert.deepEqual(plain(claimsKeepDraft(null, 5)), { keep: false, next: null }, 'a cleared flag never claims')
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

test('the project scope button is disabled when no project is open', () => {
  const scopeButtons = tree => {
    const bar = findElements(tree, node => typeof node.type === 'function' && 'onScopeChange' in node.props)[0]
    const rendered = bar.type(bar.props)
    const byLabel = label => findElements(rendered, node => node.type === 'button')
      .find(button => button.children.join('') === label)
    return { project: byLabel('scopeProject'), user: byLabel('scopeUser') }
  }
  const empty = scopeButtons(renderModelsForm({ projects: [] }))
  assert.equal(empty.project.props.disabled, true, 'no project disables the project button')
  assert.equal(empty.project.props.title, 'noProjects', 'the title explains the disabled state')
  assert.equal(empty.user.props.disabled, false, 'the user button stays enabled')
  const open = scopeButtons(renderModelsForm({ projects: [{ path: '/proj', title: 'proj' }] }))
  assert.equal(open.project.props.disabled, false, 'an open project keeps the button enabled')
})

const CATALOG_ROUTE = { provider: 'p', providerName: 'P', model: 'm', modelName: 'M', efforts: ['high', 'low'], defaultEffort: 'high' }
const USER_CONFIG = {
  version: 2,
  activeProfile: 'large',
  profiles: { large: { routes: { 'bug-fix': { provider: 'p', model: 'm', reasoning_effort: 'high' } } } },
}

function userFileFetch({ config = USER_CONFIG, projects = [], failProject, routes = [CATALOG_ROUTE] } = {}) {
  const requests = []
  const puts = []
  let disk = config
  const userDocument = () => ({
    scope: 'user',
    path: '/home/.dsh/pstack-models.json',
    exists: true,
    config: disk,
    sourceVersion: 2,
    error: null,
    envOverride: null,
    effective: { scope: 'user', path: '/home/.dsh/pstack-models.json' },
    shadowedBy: null,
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

function hostRowDetail(page) {
  const detail = new FakeNode('div', { 'data-plugin-row-detail': '@tanyun/pstack-dsh#pstack-dsh' })
  const back = detail.append(new FakeNode('button'))
  detail.append(page.container)
  return { detail, back }
}

function clickOn(target) {
  const event = {
    target,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() { this.propagationStopped = true },
  }
  return event
}

function keyOn(target, key, modifiers = {}) {
  return {
    target,
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true },
    stopPropagation() { this.propagationStopped = true },
  }
}

/**
 * The host sidebar session row: a `div` with `role="treeitem"`, `tabIndex`
 * 0, `data-row-key="session:<id>"`, spans inside, and an `onClick` that
 * opens the session, which replaces the main slot.
 */
function sessionRow() {
  const row = new FakeNode('div', { role: 'treeitem', 'data-row-key': 'session:s1', tabindex: '0' })
  row.append(new FakeNode('span'))
  return row
}

function firstButtonUnder(node) {
  if (node === null || node === undefined) return undefined
  if (node.name === 'button') return node
  for (const child of node.children) {
    const found = firstButtonUnder(child)
    if (found !== undefined) return found
  }
  return undefined
}

test('the host back control asks before it unmounts a dirty draft', async () => {
  const fetch = userFileFetch()
  let confirmAnswer = false
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => confirmAnswer })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.ok(findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0], 'the draft is dirty')

  const { back } = hostRowDetail(page)
  const guard = page.documentListeners.get('click')
  assert.equal(typeof guard, 'function', 'a dirty draft installs a document click guard')

  const canceled = clickOn(back)
  guard(canceled)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the guard asks before the page leaves')
  assert.equal(canceled.defaultPrevented, true, 'a cancel stops the click before the host sees it')
  assert.equal(canceled.propagationStopped, true, 'a cancel stops the click from reaching the host onClick')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the page and its draft stay after the cancel',
  )

  confirmAnswer = true
  const allowed = clickOn(back)
  page.confirmCalls.length = 0
  guard(allowed)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the guard asks once per leave attempt')
  assert.equal(allowed.defaultPrevented, false, 'a confirm lets the host navigate')
  assert.equal(allowed.propagationStopped, false, 'a confirm lets the host navigate')
  page.unmount()
  assert.equal(page.documentListeners.has('click'), false, 'unmount removes the guard')
})

test('the sidebar panel switch asks before it unmounts a dirty draft', async () => {
  const fetch = userFileFetch({ projects: [{ path: '/proj', title: 'proj' }] })
  let confirmAnswer = false
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => confirmAnswer })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.ok(findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0], 'the draft is dirty')

  const detail = new FakeNode('div', { 'data-plugin-row-detail': '@tanyun/pstack-dsh#pstack-dsh' })
  detail.append(page.container)
  const sidebarButton = new FakeNode('div').append(new FakeNode('button'))
  const guard = page.documentListeners.get('click')
  assert.equal(typeof guard, 'function', 'the dirty draft installs the guard')

  const canceled = clickOn(sidebarButton)
  guard(canceled)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the sidebar switch asks before the page unmounts')
  assert.equal(canceled.defaultPrevented, true, 'a cancel stops the host navigation')
  assert.equal(canceled.propagationStopped, true, 'a cancel stops the sidebar onClick')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the page and its draft stay after the cancel')

  confirmAnswer = true
  page.confirmCalls.length = 0
  const allowed = clickOn(sidebarButton)
  guard(allowed)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the guard asks once per leave attempt')
  assert.equal(allowed.defaultPrevented, false, 'a confirm lets the host navigate')
  assert.equal(allowed.propagationStopped, false, 'a confirm lets the host navigate')
  page.unmount()
})

test('the leave guard ignores page-internal clicks and clean drafts', async () => {
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  assert.equal(page.documentListeners.has('click'), false, 'a clean draft installs no guard')

  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  hostRowDetail(page)
  const guard = page.documentListeners.get('click')
  assert.equal(typeof guard, 'function', 'the dirty draft installs the guard')

  const own = firstButtonUnder(page.container)
  const inside = clickOn(own)
  guard(inside)
  assert.deepEqual(page.confirmCalls, [], 'a control inside the page never asks the guard')
  assert.equal(inside.defaultPrevented, false, 'the page keeps its own confirmations')

  const plain = clickOn(new FakeNode('span'))
  guard(plain)
  assert.deepEqual(page.confirmCalls, [], 'a click on no control never asks the guard')
  assert.equal(plain.defaultPrevented, false, 'host content outside the page stays clickable')
  page.unmount()
})

test('the sidebar session row asks before it unmounts a dirty draft', async () => {
  const fetch = userFileFetch()
  let confirmAnswer = false
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => confirmAnswer })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.ok(findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0], 'the draft is dirty')

  const detail = new FakeNode('div', { 'data-plugin-row-detail': '@tanyun/pstack-dsh#pstack-dsh' })
  detail.append(page.container)
  const guard = page.documentListeners.get('click')
  assert.equal(typeof guard, 'function', 'the dirty draft installs the click guard')

  const row = sessionRow()
  const canceled = clickOn(row.children[0])
  guard(canceled)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the session row asks before the host opens the session')
  assert.equal(canceled.defaultPrevented, true, 'a cancel stops the click before the host onOpen runs')
  assert.equal(canceled.propagationStopped, true, 'a cancel stops the click from reaching the host row')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the page and its draft stay after the cancel')

  confirmAnswer = true
  page.confirmCalls.length = 0
  const allowed = clickOn(row.children[0])
  guard(allowed)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the guard asks once per leave attempt')
  assert.equal(allowed.defaultPrevented, false, 'a confirm lets the host open the session')
  assert.equal(allowed.propagationStopped, false, 'a confirm lets the host open the session')
  page.unmount()
})

test('the sidebar session row asks on Enter and Space before it unmounts a dirty draft', async () => {
  const fetch = userFileFetch()
  let confirmAnswer = false
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => confirmAnswer })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  const detail = new FakeNode('div', { 'data-plugin-row-detail': '@tanyun/pstack-dsh#pstack-dsh' })
  detail.append(page.container)
  const keydown = page.documentListeners.get('keydown')
  assert.equal(typeof keydown, 'function', 'the dirty draft installs a keydown guard for the row path')

  const row = sessionRow()
  const enter = keyOn(row, 'Enter')
  keydown(enter)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'Enter on the session row asks before the host onOpen runs')
  assert.equal(enter.defaultPrevented, true, 'a cancel stops the keydown before the host handler runs')
  assert.equal(enter.propagationStopped, true, 'a cancel stops the keydown from reaching the host row')
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the page and its draft stay after the cancel')

  page.confirmCalls.length = 0
  const space = keyOn(row, ' ')
  keydown(space)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'Space on the session row asks the same question')

  page.confirmCalls.length = 0
  const modified = keyOn(row, 'Enter', { metaKey: true })
  keydown(modified)
  assert.deepEqual(page.confirmCalls, [], 'the host row ignores Enter with a modifier, so the guard does too')
  assert.equal(modified.defaultPrevented, false, 'the modified keydown reaches the host untouched')

  page.confirmCalls.length = 0
  const inside = keyOn(row.children[0], 'Enter')
  keydown(inside)
  assert.deepEqual(page.confirmCalls, [], 'the host row handles only keys that reach the row itself')
  assert.equal(inside.defaultPrevented, false, 'a keydown on a child of the row is not a leave')

  confirmAnswer = true
  page.confirmCalls.length = 0
  const allowed = keyOn(row, 'Enter')
  keydown(allowed)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the guard asks once per leave attempt')
  assert.equal(allowed.defaultPrevented, false, 'a confirm lets the host open the session')
  assert.equal(allowed.propagationStopped, false, 'a confirm lets the host open the session')
  page.unmount()
})

test('the workspace row and the host back control stay clickable through the row guard', async () => {
  const fetch = userFileFetch()
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  const detail = new FakeNode('div', { 'data-plugin-row-detail': '@tanyun/pstack-dsh#pstack-dsh' })
  const back = detail.append(new FakeNode('button'))
  detail.append(page.container)
  const clickGuard = page.documentListeners.get('click')
  const keydown = page.documentListeners.get('keydown')

  const workspace = new FakeNode('div', { role: 'treeitem', 'data-row-key': 'workspace:w1', 'aria-expanded': 'false' })
  const fold = clickOn(workspace)
  clickGuard(fold)
  assert.deepEqual(page.confirmCalls, [], 'a workspace row only folds its group, so it never asks')
  assert.equal(fold.defaultPrevented, false, 'the workspace row stays clickable')

  const enterOnWorkspace = keyOn(workspace, 'Enter')
  keydown(enterOnWorkspace)
  assert.deepEqual(page.confirmCalls, [], 'Enter on a workspace row reaches the host untouched')

  const backClick = clickOn(back)
  clickGuard(backClick)
  assert.deepEqual(page.confirmCalls, ['switchConfirm'], 'the back control still asks before the page leaves')
  assert.equal(backClick.defaultPrevented, true, 'the back control is still canceled on a decline')
  page.unmount()
})

test('a session switch with no host click keeps the dirty draft', async () => {
  const fetch = userFileFetch()
  let session = 'session-a'
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => false, useSessions: () => session })
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: effortColumn'), 'low')
  await page.settle()
  assert.equal(selectByLabel(page.tree(), 'bug-fix: effortColumn').props.value, 'low', 'the edit is in the draft')

  session = 'session-b'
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
    fetch: fetch.impl, confirm: () => false, sessionStorage: storage, useSessions: () => 'session-a',
  })
  await first.settle()
  editEffort(first, 'low')
  await first.settle()
  first.unmount()

  const second = mountModelsPage({
    fetch: fetch.impl, confirm: () => false, sessionStorage: storage, useSessions: () => 'session-b',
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

test('a failed keep-draft refresh keeps the draft, the selection, and the error', async () => {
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

test('save confirms against the file state at save time', async () => {
  const external = { version: 2, activeProfile: 'setup', profiles: { setup: { routes: { 'bug-fix': 'inherit-parent' } } } }
  const fetch = mutableDiskFetch(null)
  let confirmAnswer = false
  const page = mountModelsPage({ fetch: fetch.impl, confirm: () => confirmAnswer })
  await page.settle()
  findElements(page.tree(), node => node.type === 'button' && node.children.join('') === 'newProfile')[0].props.onClick()
  await page.settle()
  assert.ok(findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0], 'the draft is dirty')

  fetch.setDisk(external)
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['saveConfirm'], 'a file written after the load still asks before the save overwrites it')
  assert.equal(fetch.puts.length, 0, 'a declined confirm sends no PUT')
  assert.deepEqual(fetch.disk(), external, 'the external file is unchanged')
  assert.ok(
    findElements(page.tree(), node => String(node.props.className ?? '').includes('pstack-models-unsaved'))[0],
    'the draft stays after the declined save',
  )

  confirmAnswer = true
  page.confirmCalls.length = 0
  fetch.setDisk(external)
  saveButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(page.confirmCalls, ['saveConfirm'], 'an accepted confirm saves once')
  assert.equal(fetch.puts.length, 1, 'the accepted confirm sends the PUT')
  assert.equal(fetch.puts[0].config.profiles.profile.routes['bug-fix'], undefined, 'the save wrote the page draft')
  assert.equal(fetch.disk().activeProfile, 'profile', 'the save replaced the external file')
  page.unmount()
})

test('save asks no confirm when the file is gone at save time', async () => {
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
  assert.equal(fetch.requests.filter(request => request.startsWith('PUT')).length, 1, 'one save leaves the page')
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
  choose(providerSelect(page, 'bug-fix'), 'p')
  await page.settle()
  choose(selectByLabel(page.tree(), 'bug-fix: modelColumn'), 'm')
  await page.settle()
  clickProfile(page, 'fast')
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
  assert.equal(fetch.requests.filter(request => request.startsWith('PUT')).length, 1)
  assert.deepEqual(
    Object.keys(fetch.disk().profiles).sort(),
    ['cheap', 'fast', 'large'],
    'the save writes every profile, including the new one',
  )
  page.unmount()
})
