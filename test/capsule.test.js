import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { mountCapsule, findElements, textOf } from './helpers/capsule.js'

function response(payload) {
  return async () => ({ ok: true, status: 200, json: async () => payload })
}

function options(overrides = {}) {
  return {
    path: '/work/.dsh/pstack-models.json',
    exists: true,
    readable: true,
    error: null,
    activeProfile: 'large',
    profiles: ['large', 'small'],
    ...overrides,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const modeButton = page => findElements(page.tree(), node => node.type === 'button' && node.props['aria-label'] === 'pstack mode')[0]
const modeButtonZh = page => findElements(page.tree(), node => node.type === 'button' && node.props['aria-label'] === 'pstack 模式')[0]
const select = page => findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === 'Session pstack profile')[0]
const selectZh = page => findElements(page.tree(), node => node.type === 'select' && node.props['aria-label'] === '本会话 pstack 预设')[0]
const hintButton = page => findElements(page.tree(), node => node.type === 'button' && node.props.className === 'pstack-capsule-hint')[0]
const root = page => findElements(page.tree(), node => typeof node.props?.className === 'string' && node.props.className.split(' ').includes('pstack-capsule'))[0]
const tag = page => findElements(page.tree(), node => node.props?.className === 'pstack-capsule-tag')[0]
const help = page => findElements(page.tree(), node => node.props?.role === 'tooltip')[0]
const choices = selectNode => selectNode.children.filter(child => child?.type === 'option').map(option => ({
  value: option.props.value,
  label: textOf(option),
  disabled: option.props.disabled === true,
  title: option.props.title,
}))
const labelOf = (selectNode, value) => choices(selectNode).find(choice => choice.value === value)?.label

test('mounts one capsule in the composer left slot with a mode button and profile select', async () => {
  const page = mountCapsule({ cwd: '/work/project', fetch: response(options()) })
  await page.settle()
  const optionsRegistration = page.registrations.find(entry => entry.options.name === 'conversation.input.left')
  assert.deepEqual(
    JSON.parse(JSON.stringify(optionsRegistration.options)),
    { name: 'conversation.input.left', id: 'pstack-capsule', order: 100, locale: 'pstack.models' },
  )
  const button = modeButton(page)
  assert.ok(button, 'mode button is present')
  assert.equal(button.props.type, 'button')
  assert.equal(button.props['aria-pressed'], false)
  assert.match(textOf(button), /pstack/)
  let prevented = false
  button.props.onMouseDown({ preventDefault() { prevented = true } })
  assert.equal(prevented, true, 'pointer mousedown keeps composer focus')

  const selectNode = select(page)
  assert.ok(selectNode)
  assert.deepEqual(choices(selectNode).map(choice => choice.label), [
    'Follow file default (large)',
    'large',
    'small',
  ])
  assert.equal(selectNode.props.value, choices(selectNode)[0].value)
  assert.equal(selectNode.props.title, 'Follow file default (large)')
  assert.equal(tag(page), undefined)
  assert.equal(page.fetchCalls.length, 1)
  assert.equal(page.fetchCalls[0][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/work/project')}`)
  assert.equal(page.fetchCalls[0][1].cache, 'no-store')
})

test('requests without cwd omit the query and focus, pointerdown, and window focus refresh options', async () => {
  const page = mountCapsule({ fetch: response(options()) })
  await page.settle()
  assert.equal(page.fetchCalls[0][0], '/pstack/api/session-options')
  const selectNode = select(page)
  selectNode.props.onFocus()
  assert.equal(page.fetchCalls.length, 2)
  selectNode.props.onPointerDown()
  assert.equal(page.fetchCalls.length, 3)
  page.fireWindowFocus()
  assert.equal(page.fetchCalls.length, 4)
  await page.settle()
  assert.equal(page.fetchCalls.length, 4)
})

test('stale responses, cwd changes, and unmounts do not replace the visible options', async () => {
  const first = deferred()
  const second = deferred()
  let call = 0
  const fetch = () => {
    call += 1
    return call === 1 ? first.promise : second.promise
  }
  const page = mountCapsule({ cwd: '/one', fetch })
  assert.equal(page.fetchCalls.length, 1)
  const selectInitially = select(page)
  assert.equal(selectInitially, undefined, 'options are not loaded before the first response')
  page.fireWindowFocus()
  assert.equal(page.fetchCalls.length, 2)
  second.resolve({ ok: true, status: 200, json: async () => options({ profiles: ['second'], activeProfile: 'second' }) })
  await page.settle()
  assert.deepEqual(choices(select(page)).map(choice => choice.label), ['Follow file default (second)', 'second'])
  first.resolve({ ok: true, status: 200, json: async () => options({ profiles: ['first'], activeProfile: 'first' }) })
  await page.settle()
  assert.deepEqual(choices(select(page)).map(choice => choice.label), ['Follow file default (second)', 'second'], 'the stale response is ignored')

  page.state.sessions.byId['session-1'].cwd = '/two'
  page.render()
  assert.equal(page.fetchCalls.length, 3)
  assert.equal(page.fetchCalls[2][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/two')}`)
  await page.settle()

  const beforeUnmount = page.fetchCalls.length
  page.unmount()
  page.fireWindowFocus()
  assert.equal(page.fetchCalls.length, beforeUnmount, 'window focus listener is removed on unmount')
})

test('the capsule hides while the pstack projection is absent and appears when it arrives', async () => {
  const page = mountCapsule({ projection: undefined, fetch: response(options()) })
  await page.settle()
  assert.equal(page.tree(), null)
  assert.equal(page.fetchCalls.length, 0)
  page.setProjection({ mode: 'off', pickedProfile: null })
  assert.ok(modeButton(page))
  assert.equal(page.fetchCalls.length, 1)
  await page.settle()
  assert.ok(select(page))
})

test('mode button sends commands, uses the projected state, disables while pending, and ignores non-rows', async () => {
  const pending = deferred()
  const calls = []
  const page = mountCapsule({
    cwd: '/work',
    fetch: response(options()),
    execute: (_sessionId, line) => {
      calls.push(line)
      return pending.promise
    },
  })
  await page.settle()
  const button = modeButton(page)
  assert.equal(button.props['aria-pressed'], false)
  button.props.onClick()
  assert.deepEqual(calls, ['/pstack-mode on'])
  assert.equal(page.remoteCalls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(page.remoteCalls[0])), ['session-1', '/pstack-mode on', []])
  await page.settle()
  assert.equal(modeButton(page).props.disabled, true)
  assert.equal(select(page).props.disabled, true)
  assert.equal(modeButton(page).props['aria-pressed'], false, 'mode is not optimistic')

  page.setProjection({ mode: 'on', pickedProfile: null })
  assert.equal(modeButton(page).props['aria-pressed'], true, 'the host projection drives the button')
  pending.resolve({ ok: true, value: { commandId: 'c1', result: { kind: 'success' } } })
  await page.settle()
  assert.equal(modeButton(page).props.disabled, false)
  assert.equal(select(page).props.disabled, false)
  assert.equal(page.fetchCalls.length, 2, 'a settled command refreshes options')

  page.setExecute(async (_sessionId, line) => {
    calls.push(line)
    return { ok: true, value: { commandId: 'c2', result: { kind: 'error', text: 'handler refused' } } }
  })
  modeButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(calls, ['/pstack-mode on', '/pstack-mode off'])
  assert.equal(root(page).props.className, 'pstack-capsule', 'a handler error already has a Chat row')
  assert.equal(root(page).props.title, undefined)
  assert.equal(timersText(page), '')
  assert.equal(page.fetchCalls.length, 3, 'handler errors still refresh options')
  assert.equal(modeButton(page).props['aria-pressed'], true, 'the projected state stays unchanged')
})

function timersText(page) {
  const live = findElements(page.tree(), node => node.props?.role === 'status')[0]
  return live === undefined ? '' : textOf(live)
}

test('profile select sends the picked name or follow, stays controlled by projection, and marks the override', async () => {
  const pending = deferred()
  const calls = []
  const page = mountCapsule({
    fetch: response(options()),
    execute: (_sessionId, line) => {
      calls.push(line)
      return pending.promise
    },
  })
  await page.settle()
  const selectNode = select(page)
  const smallValue = choices(selectNode).find(choice => choice.label === 'small').value
  selectNode.props.onChange({ target: { value: smallValue } })
  assert.deepEqual(calls, ['/pstack-profile small'])
  assert.deepEqual(JSON.parse(JSON.stringify(page.remoteCalls[0])), ['session-1', '/pstack-profile small', []])
  await page.settle()
  assert.equal(select(page).props.disabled, true)
  assert.equal(labelOf(select(page), select(page).props.value), 'Follow file default (large)', 'selection is not optimistic')
  pending.resolve({ ok: true, value: { commandId: 'c3', result: { kind: 'success' } } })
  await page.settle()
  page.setProjection({ mode: 'off', pickedProfile: 'small' })
  assert.equal(labelOf(select(page), select(page).props.value), 'small')
  assert.equal(select(page).props.title, 'small')
  assert.equal(textOf(tag(page)), 'this session')
  assert.equal(page.fetchCalls.length, 2)

  const followValue = choices(select(page)).find(choice => choice.label === 'Follow file default (large)').value
  page.setExecute(async (_sessionId, line) => {
    calls.push(line)
    return { ok: true, value: { commandId: 'c4', result: { kind: 'success' } } }
  })
  select(page).props.onChange({ target: { value: followValue } })
  await page.settle()
  assert.deepEqual(calls, ['/pstack-profile small', '/pstack-profile off'])
})

test('an override equal to the file default still shows the session tag', async () => {
  const page = mountCapsule({
    projection: { mode: 'on', pickedProfile: 'large' },
    fetch: response(options({ activeProfile: 'large', profiles: ['large', 'small'] })),
  })
  await page.settle()
  assert.equal(labelOf(select(page), select(page).props.value), 'large')
  assert.equal(textOf(tag(page)), 'this session')
  assert.equal(choices(select(page))[0].label, 'Follow file default (large)')
})

test('a stored pick missing from the file is a disabled selected option that names the fallback', async () => {
  const page = mountCapsule({
    projection: { mode: 'off', pickedProfile: 'tiny' },
    fetch: response(options({ activeProfile: 'large', profiles: ['large', 'small'] })),
  })
  await page.settle()
  const selectNode = select(page)
  const list = choices(selectNode)
  assert.deepEqual(list.map(choice => choice.label), [
    'Follow file default (large)',
    'tiny (missing; using large)',
    'large',
    'small',
  ])
  assert.equal(list[0].disabled, false)
  assert.equal(list[1].disabled, true, 'the missing option cannot be chosen')
  assert.equal(list[2].disabled, false)
  assert.equal(list[3].disabled, false)
  assert.equal(selectNode.props.value, list[1].value)
  assert.equal(selectNode.props.title, 'tiny (missing; using large)')
  assert.equal(textOf(tag(page)), 'this session')

  page.setProjection({ mode: 'off', pickedProfile: 'tiny' })
  page.setFetch(response(options({ activeProfile: null, profiles: ['large'] })))
  page.fireWindowFocus()
  await page.settle()
  const noActive = select(page)
  assert.deepEqual(choices(noActive).map(choice => choice.label), [
    'Follow file default (no active profile)',
    'tiny (missing; no active profile)',
    'large',
  ])
})

test('no usable profiles shows a focusable Not configured button that reveals help and keeps mode working', async () => {
  const calls = []
  const page = mountCapsule({
    fetch: response(options({ exists: false, readable: false, activeProfile: null, profiles: [] })),
    execute: async (_sessionId, line) => {
      calls.push(line)
      return { ok: true, value: { commandId: 'c', result: { kind: 'success' } } }
    },
  })
  await page.settle()
  assert.equal(select(page), undefined)
  const button = hintButton(page)
  assert.ok(button)
  assert.equal(button.props.type, 'button')
  assert.equal(button.props.disabled, false)
  assert.equal(textOf(button), 'Not configured')
  assert.match(button.props.title, /No pstack profile is available/)
  assert.match(button.props.title, /\/setup-pstack/)
  assert.match(button.props.title, /pstack Configure page under Plugins/)
  assert.equal(help(page), undefined)

  button.props.onMouseEnter()
  await page.settle()
  assert.match(textOf(help(page)), /No pstack profile is available/)
  hintButton(page).props.onMouseLeave()
  await page.settle()
  assert.equal(help(page), undefined)

  hintButton(page).props.onFocus()
  await page.settle()
  assert.match(textOf(help(page)), /\/setup-pstack/)
  assert.equal(page.fetchCalls.length, 2, 'focusing the hint refreshes options')
  hintButton(page).props.onBlur()
  await page.settle()
  assert.equal(help(page), undefined)

  const beforeClick = page.fetchCalls.length
  hintButton(page).props.onMouseEnter()
  hintButton(page).props.onFocus()
  hintButton(page).props.onClick()
  await page.settle()
  assert.match(textOf(help(page)), /pstack Configure page/)
  assert.equal(page.fetchCalls.length, beforeClick + 2, 'focus and click refresh options')
  hintButton(page).props.onMouseLeave()
  await page.settle()
  assert.ok(help(page), 'a click pins the help until clicked again')
  hintButton(page).props.onClick()
  await page.settle()
  assert.equal(help(page), undefined, 'the second click closes the help while focus stays')
  assert.equal(hintButton(page).props['aria-expanded'], false)

  modeButton(page).props.onClick()
  await page.settle()
  assert.deepEqual(calls, ['/pstack-mode on'])
})

test('blur closes the help while the pointer stays over the hint and a new hover opens it again', async () => {
  const page = mountCapsule({
    fetch: response(options({ exists: false, readable: false, readFailed: false, activeProfile: null, profiles: [] })),
  })
  await page.settle()
  assert.equal(help(page), undefined)

  hintButton(page).props.onMouseEnter()
  hintButton(page).props.onFocus()
  hintButton(page).props.onClick()
  await page.settle()
  assert.match(textOf(help(page)), /No pstack profile is available/)
  assert.equal(hintButton(page).props['aria-expanded'], true)

  hintButton(page).props.onBlur()
  await page.settle()
  assert.equal(help(page), undefined, 'blur closes the help while the pointer still hovers')
  assert.equal(hintButton(page).props['aria-expanded'], false)
  assert.equal(hintButton(page).props['aria-describedby'], undefined)
  assert.equal(page.documentListenerCount('pointerdown'), 0)
  assert.equal(page.documentListenerCount('keydown'), 0)

  hintButton(page).props.onMouseLeave()
  await page.settle()
  assert.equal(help(page), undefined)

  hintButton(page).props.onMouseEnter()
  await page.settle()
  assert.match(textOf(help(page)), /No pstack profile is available/)
  assert.equal(hintButton(page).props['aria-expanded'], true)

  hintButton(page).props.onMouseLeave()
  await page.settle()
  assert.equal(help(page), undefined)
  page.unmount()
})

test('Chinese strings localize the capsule labels, help, and unavailable state', async () => {
  const page = mountCapsule({
    lang: 'zh',
    projection: { mode: 'off', pickedProfile: null },
    fetch: response(options({ profiles: [] })),
  })
  await page.settle()
  assert.ok(modeButtonZh(page))
  assert.equal(modeButtonZh(page).props['aria-pressed'], false)
  assert.equal(textOf(hintButton(page)), '未配置')
  assert.match(hintButton(page).props.title, /没有可用的 pstack 预设/)
  assert.match(hintButton(page).props.title, /\/setup-pstack/)
  hintButton(page).props.onMouseEnter()
  await page.settle()
  assert.match(textOf(help(page)), /插件/)

  page.setFetch(async () => ({ ok: false, status: 503, json: async () => ({ error: { message: '服务不可用' } }) }))
  page.fireWindowFocus()
  await page.settle()
  assert.equal(textOf(hintButton(page)), '不可用')
  assert.match(hintButton(page).props.title, /服务不可用/)

  page.setFetch(response(options({ activeProfile: 'large', profiles: ['large', 'small'] })))
  page.setProjection({ mode: 'off', pickedProfile: 'small' })
  page.fireWindowFocus()
  await page.settle()
  assert.ok(selectZh(page))
  assert.equal(textOf(tag(page)), '仅本会话')
  assert.deepEqual(choices(selectZh(page)).map(choice => choice.label), [
    '跟随文件默认（large）',
    'large',
    'small',
  ])
})

test('an HTTP or shape failure shows Unavailable with the error instead of Not configured', async () => {
  const rejected = mountCapsule({
    fetch: async () => { throw new Error('network down') },
  })
  await rejected.settle()
  let button = hintButton(rejected)
  assert.equal(textOf(button), 'Unavailable')
  assert.match(button.props.title, /network down/)
  button.props.onMouseEnter()
  await rejected.settle()
  assert.match(textOf(help(rejected)), /network down/)
  assert.equal(textOf(button) === 'Not configured', false)

  const http = mountCapsule({
    fetch: async () => ({ ok: false, status: 503, json: async () => ({ error: { message: 'backend down' } }) }),
  })
  await http.settle()
  button = hintButton(http)
  assert.equal(textOf(button), 'Unavailable')
  assert.match(button.props.title, /backend down/)
  assert.match(button.props.title, /Could not read the pstack profile options/)

  const statusOnly = mountCapsule({
    fetch: async () => ({ ok: false, status: 502 }),
  })
  await statusOnly.settle()
  assert.match(hintButton(statusOnly).props.title, /HTTP 502/)

  const badShape = mountCapsule({
    fetch: response({ profiles: 'not-an-array' }),
  })
  await badShape.settle()
  assert.equal(textOf(hintButton(badShape)), 'Unavailable')
  assert.match(hintButton(badShape).props.title, /invalid session options profiles/)
})

test('transport failures show a transient error style, title, and live status with timer cleanup', async () => {
  const page = mountCapsule({
    fetch: response(options()),
    execute: async () => { throw new Error('rpc down') },
  })
  await page.settle()
  modeButton(page).props.onClick()
  await page.settle()
  let capsule = root(page)
  assert.match(capsule.props.className, /pstack-capsule-error/)
  assert.equal(capsule.props.title, 'rpc down')
  let live = findElements(page.tree(), node => node.props?.role === 'status' && node.props?.className === 'pstack-capsule-live')[0]
  assert.equal(textOf(live), 'Command not sent: rpc down')
  assert.equal(live.props['aria-live'], 'polite')
  assert.equal(modeButton(page).props.disabled, false)
  assert.equal(page.timers.size, 1)
  page.runTimers()
  await page.settle()
  capsule = root(page)
  assert.equal(capsule.props.className, 'pstack-capsule')
  assert.equal(capsule.props.title, undefined)
  assert.equal(page.timers.size, 0)
  assert.equal(textOf(findElements(page.tree(), node => node.props?.role === 'status')[0]), '')

  page.setExecute(async () => ({ ok: false, error: { code: 'DENIED', message: 'not allowed' } }))
  modeButton(page).props.onClick()
  await page.settle()
  assert.equal(root(page).props.title, 'not allowed')
  assert.equal(page.timers.size, 1)
  page.unmount()
  assert.equal(page.timers.size, 0, 'unmount clears the transient error timer')
})

test('a command response without a Chat row becomes a transient error', async () => {
  const page = mountCapsule({
    fetch: response(options()),
    execute: async () => ({ ok: true }),
  })
  await page.settle()
  modeButton(page).props.onClick()
  await page.settle()
  assert.match(root(page).props.className, /pstack-capsule-error/)
  assert.equal(root(page).props.title, 'The command did not run.')
  assert.equal(page.timers.size, 1)
  page.unmount()
  assert.equal(page.timers.size, 0)
})

test('unmounting or changing session ignores late command results and clears controls', async () => {
  const first = deferred()
  const page = mountCapsule({
    fetch: response(options()),
    execute: () => first.promise,
  })
  await page.settle()
  modeButton(page).props.onClick()
  await page.settle()
  assert.equal(modeButton(page).props.disabled, true)
  page.state.sessions.byId['session-2'] = { cwd: '/other' }
  page.setProps({ sessionId: 'session-2' })
  await page.settle()
  assert.equal(modeButton(page).props.disabled, false, 'a new session resets in-flight state')
  assert.equal(page.fetchCalls.length, 2)
  first.resolve({ ok: false, error: { message: 'old session failed' } })
  await page.settle()
  assert.equal(root(page).props.className, 'pstack-capsule')
  assert.equal(root(page).props.title, undefined)
  assert.equal(page.timers.size, 0)

  const second = deferred()
  page.setExecute(() => second.promise)
  modeButton(page).props.onClick()
  await page.settle()
  page.unmount()
  const before = page.fetchCalls.length
  second.resolve({ ok: true, value: { commandId: 'late', result: { kind: 'success' } } })
  await page.settle()
  assert.equal(page.fetchCalls.length, before)
})

test('a late result from a previous session generation does not touch the returned session', async () => {
  const first = deferred()
  const second = deferred()
  const page = mountCapsule({
    fetch: response(options()),
    execute: () => first.promise,
  })
  await page.settle()
  modeButton(page).props.onClick()
  await page.settle()
  assert.equal(modeButton(page).props.disabled, true)

  page.state.sessions.byId['session-2'] = { cwd: '/other' }
  page.setProps({ sessionId: 'session-2' })
  await page.settle()
  assert.equal(modeButton(page).props.disabled, false, 'a new session resets in-flight state')
  page.setProps({ sessionId: 'session-1' })
  await page.settle()
  assert.equal(modeButton(page).props.disabled, false, 'the returned session starts idle')
  const fetchesBeforeNewCommand = page.fetchCalls.length

  page.setExecute(() => second.promise)
  modeButton(page).props.onClick()
  await page.settle()
  assert.equal(modeButton(page).props.disabled, true, 'the new command in the returned session is pending')
  assert.equal(select(page).props.disabled, true)

  first.reject(new Error('old session failed'))
  await page.settle()
  assert.equal(root(page).props.title, undefined, 'the old rejection gives no error to the new generation')
  assert.equal(root(page).props.className, 'pstack-capsule')
  assert.equal(page.timers.size, 0)
  assert.equal(modeButton(page).props.disabled, true, 'the old finally does not unlock the new command')
  assert.equal(select(page).props.disabled, true)
  assert.equal(page.fetchCalls.length, fetchesBeforeNewCommand, 'the stale settlement triggers no refresh')

  second.resolve({ ok: true, value: { commandId: 'new', result: { kind: 'success' } } })
  await page.settle()
  assert.equal(modeButton(page).props.disabled, false)
  assert.equal(page.fetchCalls.length, fetchesBeforeNewCommand + 1)
})

test('every settled command attempt refreshes options on every outcome', async () => {
  const cases = [
    {
      name: 'success',
      run: () => ({ ok: true, value: { commandId: 'c', result: { kind: 'success' } } }),
      error: null,
    },
    {
      name: 'handler error',
      run: () => ({ ok: true, value: { commandId: 'c', result: { kind: 'error', text: 'handler refused' } } }),
      error: null,
    },
    { name: 'rpc rejection', run: () => Promise.reject(new Error('rpc down')), error: 'rpc down' },
    {
      name: 'not ok',
      run: () => ({ ok: false, error: { code: 'DENIED', message: 'not allowed' } }),
      error: 'not allowed',
    },
    { name: 'missing value', run: () => ({ ok: true }), error: 'The command did not run.' },
    {
      name: 'unknown result',
      run: () => ({ ok: true, value: { commandId: 'c', result: { kind: 'pending' } } }),
      error: 'The command did not run.',
    },
    { name: 'malformed result', run: () => null, error: 'command failed' },
    {
      name: 'thrown dispatch',
      run: () => { throw new Error('dispatch threw') },
      error: 'dispatch threw',
    },
  ]
  for (const testCase of cases) {
    const page = mountCapsule({
      fetch: response(options()),
      execute: () => testCase.run(),
    })
    await page.settle()
    modeButton(page).props.onClick()
    await page.settle()
    assert.equal(page.fetchCalls.length, 2, `${testCase.name} refreshes options`)
    assert.equal(modeButton(page).props.disabled, false, `${testCase.name} releases busy`)
    const capsule = root(page)
    if (testCase.error === null) {
      assert.equal(capsule.props.className, 'pstack-capsule', `${testCase.name} has a Chat row`)
      assert.equal(capsule.props.title, undefined, `${testCase.name} shows no capsule error`)
      assert.equal(page.timers.size, 0, `${testCase.name} sets no error timer`)
    } else {
      assert.match(capsule.props.className, /pstack-capsule-error/, `${testCase.name} shows a capsule error`)
      assert.equal(capsule.props.title, testCase.error, `${testCase.name} names the failure`)
      assert.equal(page.timers.size, 1, `${testCase.name} sets one error timer`)
    }
    page.unmount()
  }
})

test('the workingDirectory projection wins over the session header cwd, with header fallback', async () => {
  const page = mountCapsule({ cwd: '/header', workingDirectory: '/projected', fetch: response(options()) })
  await page.settle()
  assert.equal(page.fetchCalls.length, 1)
  assert.equal(page.fetchCalls[0][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/projected')}`)

  page.setWorkingDirectory(null)
  await page.settle()
  assert.equal(page.fetchCalls.length, 2)
  assert.equal(page.fetchCalls[1][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/header')}`)

  page.setWorkingDirectory('')
  await page.settle()
  assert.equal(page.fetchCalls.length, 2)
  assert.equal(page.fetchCalls[1][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/header')}`)

  page.setWorkingDirectory('/projected-2')
  await page.settle()
  assert.equal(page.fetchCalls.length, 3)
  assert.equal(page.fetchCalls[2][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/projected-2')}`)

  page.state.sessions.byId['session-1'].cwd = '/header-2'
  page.render()
  await page.settle()
  assert.equal(page.fetchCalls.length, 3, 'the projection keeps precedence over a header cwd change')
  assert.equal(page.fetchCalls[2][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/projected-2')}`)

  page.setWorkingDirectory(undefined)
  await page.settle()
  assert.equal(page.fetchCalls.length, 4)
  assert.equal(page.fetchCalls[3][0], `/pstack/api/session-options?cwd=${encodeURIComponent('/header-2')}`)
})

test('an existing unreadable route file shows Unavailable with its error while malformed stays Not configured', async () => {
  const unreadable = mountCapsule({
    fetch: response(options({
      exists: true,
      readable: false,
      readFailed: true,
      error: 'cannot read file: EACCES: permission denied',
      activeProfile: null,
      profiles: [],
    })),
  })
  await unreadable.settle()
  assert.equal(select(unreadable), undefined)
  assert.equal(textOf(hintButton(unreadable)), 'Unavailable')
  assert.match(hintButton(unreadable).props.title, /Could not read the pstack profile options/)
  assert.match(hintButton(unreadable).props.title, /cannot read file: EACCES: permission denied/)
  hintButton(unreadable).props.onMouseEnter()
  await unreadable.settle()
  assert.match(textOf(help(unreadable)), /cannot read file: EACCES: permission denied/)

  const malformed = mountCapsule({
    fetch: response(options({
      exists: true,
      readable: false,
      readFailed: false,
      error: 'malformed pstack-models.json: unexpected token',
      activeProfile: null,
      profiles: [],
    })),
  })
  await malformed.settle()
  assert.equal(textOf(hintButton(malformed)), 'Not configured')
  assert.match(hintButton(malformed).props.title, /\/setup-pstack/)
  assert.doesNotMatch(hintButton(malformed).props.title, /malformed/)

  const absent = mountCapsule({
    fetch: response(options({
      exists: false,
      readable: false,
      readFailed: false,
      error: null,
      activeProfile: null,
      profiles: [],
    })),
  })
  await absent.settle()
  assert.equal(textOf(hintButton(absent)), 'Not configured')

  const invalidFlag = mountCapsule({
    fetch: response({ ...options({ profiles: [] }), readFailed: 'yes' }),
  })
  await invalidFlag.settle()
  assert.equal(textOf(hintButton(invalidFlag)), 'Unavailable')
  assert.match(hintButton(invalidFlag).props.title, /invalid session options readFailed/)
})

test('real NUL-prefixed profile names keep unique option values and send their own names', async () => {
  const calls = []
  const names = ['\u0000follow-file-default', '\u0000missing-profile', 'plain']
  const page = mountCapsule({
    projection: { mode: 'off', pickedProfile: '\u0000follow-file-default' },
    fetch: response(options({ activeProfile: 'plain', profiles: names })),
    execute: async (_sessionId, line) => {
      calls.push(line)
      return { ok: true, value: { commandId: 'c', result: { kind: 'success' } } }
    },
  })
  await page.settle()
  const selectNode = select(page)
  const list = choices(selectNode)
  assert.equal(new Set(list.map(choice => choice.value)).size, list.length, 'option values are unique')
  assert.equal(new Set(list.map(choice => choice.label)).size, list.length, 'option labels are unique')
  assert.equal(list[0].label, 'Follow file default (plain)')
  const followOption = list[0]
  const followName = list.find(choice => choice.label === '\u0000follow-file-default')
  const missingName = list.find(choice => choice.label === '\u0000missing-profile')
  assert.ok(followName)
  assert.ok(missingName)
  assert.notEqual(followName.value, followOption.value)
  assert.notEqual(missingName.value, followOption.value)
  assert.equal(selectNode.props.value, followName.value, 'the NUL-prefixed pick keeps its own option')
  assert.equal(selectNode.props.title, '\u0000follow-file-default')

  selectNode.props.onChange({ target: { value: followName.value } })
  await page.settle()
  select(page).props.onChange({ target: { value: missingName.value } })
  await page.settle()
  select(page).props.onChange({ target: { value: choices(select(page))[0].value } })
  await page.settle()
  assert.deepEqual(calls, [
    '/pstack-profile \u0000follow-file-default',
    '/pstack-profile \u0000missing-profile',
    '/pstack-profile off',
  ])
})

test('a click-pinned help closes on blur, an outside pointerdown, and Escape, and cleans up listeners', async () => {
  const page = mountCapsule({
    fetch: response(options({ exists: false, readable: false, readFailed: false, activeProfile: null, profiles: [] })),
  })
  await page.settle()
  assert.equal(page.documentListenerCount('pointerdown'), 0)
  assert.equal(page.documentListenerCount('keydown'), 0)

  hintButton(page).props.onMouseEnter()
  hintButton(page).props.onFocus()
  hintButton(page).props.onClick()
  await page.settle()
  assert.ok(help(page))
  assert.equal(page.documentListenerCount('pointerdown'), 1)
  assert.equal(page.documentListenerCount('keydown'), 1)
  hintButton(page).props.onMouseLeave()
  await page.settle()
  assert.ok(help(page), 'the pointer can leave while the clicked hint stays open')
  hintButton(page).props.onBlur()
  await page.settle()
  assert.equal(help(page), undefined, 'blur closes the click-pinned help')
  assert.equal(page.documentListenerCount('pointerdown'), 0)
  assert.equal(page.documentListenerCount('keydown'), 0)

  hintButton(page).props.onFocus()
  hintButton(page).props.onClick()
  await page.settle()
  page.fireDocumentPointerDown(hintButton(page).__element)
  await page.settle()
  assert.ok(help(page), 'a pointerdown inside the hint does not dismiss it')
  page.fireDocumentPointerDown({})
  await page.settle()
  assert.equal(help(page), undefined, 'an outside pointerdown closes the click-pinned help')

  hintButton(page).props.onBlur()
  hintButton(page).props.onFocus()
  hintButton(page).props.onClick()
  await page.settle()
  assert.ok(help(page))
  page.fireDocumentKeyDown('Enter')
  await page.settle()
  assert.ok(help(page), 'another key leaves the help open')
  page.fireDocumentKeyDown('Escape')
  await page.settle()
  assert.equal(help(page), undefined, 'Escape closes the click-pinned help')

  hintButton(page).props.onBlur()
  hintButton(page).props.onFocus()
  hintButton(page).props.onClick()
  await page.settle()
  assert.ok(help(page))
  page.unmount()
  assert.equal(page.documentListenerCount('pointerdown'), 0)
  assert.equal(page.documentListenerCount('keydown'), 0)
  assert.equal(page.windowListenerCount('focus'), 0)
})

test('the package manifest injects both client services that provide remote commands', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.exports['./client'], './client.js')
  assert.ok(manifest.files.includes('client.js'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-api-remotes'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-api-session-controller'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-plugin-manager'))
})
