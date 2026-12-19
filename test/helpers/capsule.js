import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')

function arrayEqual(a, b) {
  return a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]))
}

export function mountCapsule(options = {}) {
  const fetchCalls = []
  const timers = new Map()
  let timerSeq = 0
  let executeImpl = options.execute ?? (async () => ({ ok: true, value: { commandId: 'cmd', result: { kind: 'success' } } }))
  let fetchImpl = options.fetch ?? (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ path: '/pstack-models.json', exists: false, readable: false, error: null, activeProfile: null, profiles: [] }),
  }))
  const windowListeners = new Map()
  const documentListeners = new Map()
  const loads = []
  const window = {
    __ModuleLoader__: { load: definition => { loads.push(definition) } },
    addEventListener(type, listener) {
      const list = windowListeners.get(type) ?? []
      list.push(listener)
      windowListeners.set(type, list)
    },
    removeEventListener(type, listener) {
      const list = windowListeners.get(type)
      if (list === undefined) return
      windowListeners.set(type, list.filter(entry => entry !== listener))
    },
    confirm: () => true,
  }
  const document = {
    addEventListener(type, listener) {
      const list = documentListeners.get(type) ?? []
      list.push(listener)
      documentListeners.set(type, list)
    },
    removeEventListener(type, listener) {
      const list = documentListeners.get(type)
      if (list === undefined) return
      documentListeners.set(type, list.filter(entry => entry !== listener))
    },
  }
  const sandbox = {
    window,
    document,
    console,
    URLSearchParams,
    encodeURIComponent,
    fetch: (...args) => {
      fetchCalls.push(args)
      return fetchImpl(...args)
    },
    setTimeout: (fn, ms, ...args) => {
      timerSeq += 1
      timers.set(timerSeq, { fn, args, ms })
      return timerSeq
    },
    clearTimeout: id => { timers.delete(id) },
  }
  const hookCells = []
  const effectCells = []
  let cursor = 0
  let effectCursor = 0
  let tree = null
  let scheduled = false
  let unmounted = false

  const React = {
    createElement(type, propsValue, ...children) {
      return { type, props: propsValue ?? {}, children }
    },
    useState(initial) {
      const index = cursor
      cursor += 1
      let cell = hookCells[index]
      if (cell === undefined) {
        cell = { value: typeof initial === 'function' ? initial() : initial }
        hookCells[index] = cell
      }
      const setter = next => {
        if (unmounted) return
        const value = typeof next === 'function' ? next(cell.value) : next
        if (Object.is(cell.value, value)) return
        cell.value = value
        scheduleRender()
      }
      return [cell.value, setter]
    },
    useEffect(fn, deps) {
      const index = effectCursor
      effectCursor += 1
      const previous = effectCells[index]
      effectCells[index] = {
        fn,
        deps,
        cleanup: previous?.cleanup,
        applied: previous?.applied,
      }
    },
    useMemo(factory, deps) {
      const index = cursor
      cursor += 1
      const cell = hookCells[index]
      if (cell === undefined || !arrayEqual(cell.deps, deps)) {
        hookCells[index] = { deps, value: factory() }
      }
      return hookCells[index].value
    },
    useCallback(factory, deps) {
      const index = cursor
      cursor += 1
      const cell = hookCells[index]
      if (cell === undefined || !arrayEqual(cell.deps, deps)) {
        hookCells[index] = { deps, value: factory }
      }
      return hookCells[index].value
    },
    useRef(initial) {
      const index = cursor
      cursor += 1
      if (hookCells[index] === undefined) hookCells[index] = { current: initial }
      return hookCells[index]
    },
    useId() {
      return 'capsule-test'
    },
  }

  const require = id => {
    if (id === 'react') return React
    throw new Error(`unexpected require: ${id}`)
  }
  sandbox.require = require
  vm.runInContext(source, vm.createContext(sandbox), { filename: 'client.js' })
  if (loads.length !== 1) throw new Error('expected one module load')
  const module = loads[0].factory(require)

  const registrations = []
  const localeDicts = {}
  const remoteCalls = []
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      return typeof cleanup === 'function' ? cleanup : undefined
    },
    locale: {
      register(ns, dicts) {
        localeDicts[ns] = dicts
        return () => {}
      },
      bind(ns) {
        return key => localeDicts[ns]?.en?.[key] ?? key
      },
    },
    slots: {
      inject(owner, install) {
        if (!['plugins.row.config', 'settings.section', 'settings.section.icon', 'conversation.input.left'].includes(owner)) {
          throw new Error(`unexpected slot owner: ${owner}`)
        }
        install()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
    remote: {
      commands: {
        execute: (...args) => {
          remoteCalls.push(args)
          return executeImpl(...args)
        },
      },
    },
  }
  module.apply(ctx)
  const registration = registrations.find(entry => entry.options.name === 'conversation.input.left')
  if (registration === undefined) throw new Error('no conversation.input.left registration')
  const component = registration.component
  const dicts = localeDicts['pstack.models'] ?? { en: {}, zh: {} }
  const lang = options.lang ?? 'en'
  const t = key => dicts[lang]?.[key] ?? key

  const sessionId = options.sessionId ?? 'session-1'
  const state = {
    projection: Object.hasOwn(options, 'projection') ? options.projection : { mode: 'off', pickedProfile: null },
    workingDirectory: options.workingDirectory,
    sessions: options.sessions ?? { byId: { [sessionId]: { cwd: options.cwd } } },
  }
  const props = {
    t,
    sessionId,
    useProjection: key => key === 'pstack'
      ? state.projection
      : key === 'workingDirectory'
        ? state.workingDirectory
        : undefined,
    useSessions: selector => selector(state.sessions),
    ...(options.props ?? {}),
  }

  function scheduleRender() {
    if (scheduled || unmounted) return
    scheduled = true
    Promise.resolve().then(() => {
      scheduled = false
      render()
    })
  }

  function invoke(node) {
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(invoke)
    if (typeof node.type === 'function') return invoke(node.type(node.props))
    node.children = node.children.flatMap(child => invoke(child))
    return node
  }

  function annotateElements(node) {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) annotateElements(child)
      return
    }
    if (node.__element === undefined) {
      const element = { node }
      element.contains = target => nodeContains(node, target)
      node.__element = element
    }
    annotateElements(node.children)
  }

  function nodeContains(node, target) {
    if (node === null || node === undefined || typeof node !== 'object') return false
    if (Array.isArray(node)) return node.some(child => nodeContains(child, target))
    if (node.__element === target) return true
    return nodeContains(node.children, target)
  }

  function applyRefs(node) {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) applyRefs(child)
      return
    }
    const ref = node.props?.ref
    if (typeof ref === 'function') ref(node.__element)
    else if (ref && typeof ref === 'object') ref.current = node.__element
    applyRefs(node.children)
  }

  function render() {
    if (unmounted) return
    cursor = 0
    effectCursor = 0
    const root = component(props)
    tree = invoke(root)
    annotateElements(tree)
    applyRefs(tree)
    for (let index = 0; index < effectCells.length; index += 1) {
      const cell = effectCells[index]
      if (cell === undefined) continue
      if (cell.deps !== undefined && cell.applied !== undefined && arrayEqual(cell.applied, cell.deps)) continue
      if (typeof cell.cleanup === 'function') {
        const cleanup = cell.cleanup
        cell.cleanup = undefined
        cleanup()
      }
      cell.cleanup = cell.fn() ?? undefined
      cell.applied = cell.deps
    }
  }

  async function settle() {
    for (let round = 0; round < 12; round += 1) {
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  }

  function unmount() {
    if (unmounted) return
    unmounted = true
    scheduled = false
    for (const cell of effectCells) {
      if (typeof cell?.cleanup === 'function') {
        const cleanup = cell.cleanup
        cell.cleanup = undefined
        cleanup()
      }
    }
  }

  function runTimers() {
    for (const [id, timer] of [...timers.entries()]) {
      timers.delete(id)
      timer.fn(...timer.args)
    }
  }

  function fireWindowFocus() {
    for (const listener of windowListeners.get('focus') ?? []) listener({})
  }

  function fireDocument(type, event) {
    for (const listener of [...(documentListeners.get(type) ?? [])]) listener(event)
  }

  render()

  const page = {
    registrations,
    state,
    remoteCalls,
    fetchCalls,
    timers,
    tree: () => tree,
    settle,
    render,
    unmount,
    runTimers,
    fireWindowFocus,
    fireDocumentPointerDown(target) {
      fireDocument('pointerdown', { type: 'pointerdown', target })
    },
    fireDocumentKeyDown(key) {
      fireDocument('keydown', { type: 'keydown', key })
    },
    documentListenerCount(type) {
      return (documentListeners.get(type) ?? []).length
    },
    windowListenerCount(type) {
      return (windowListeners.get(type) ?? []).length
    },
    setProps(next) {
      Object.assign(props, next)
      render()
    },
    setProjection(projection) {
      state.projection = projection
      render()
    },
    setWorkingDirectory(value) {
      state.workingDirectory = value
      render()
    },
    setExecute(fn) {
      executeImpl = fn
    },
    setFetch(fn) {
      fetchImpl = fn
    },
  }
  return page
}

export function findElements(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, found)
    return found
  }
  if (predicate(node)) found.push(node)
  findElements(node.children, predicate, found)
  return found
}

export function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}
