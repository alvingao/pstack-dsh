/**
 * A minimal React runner that mounts the real `client.js` ModelsForm through
 * real UI sequences: state, deps-aware callbacks and effects, refs, and
 * DOM-shaped nodes whose `closest`/`contains` answer the host page's layout.
 *
 * `Promise.resolve()` schedules each re-render, so a test drives one exchange
 * with `await page.settle()` and then inspects `page.tree()`.
 */

import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')

/** One DOM-shaped node: enough `closest`/`contains` for the page's host layout. */
export class FakeNode {
  constructor(name, attributes = {}) {
    this.name = name
    this.attributes = attributes
    this.parent = null
    this.children = []
  }

  append(node) {
    node.parent = this
    this.children.push(node)
    return node
  }

  getAttribute(name) {
    return this.attributes[name] ?? null
  }

  closest(selector) {
    for (let node = this; node !== null; node = node.parent) {
      if (selector === '[data-plugin-row-detail]' && node.attributes['data-plugin-row-detail'] !== undefined) return node
      if (selector === 'button, [role="tab"]' && node.name === 'button') return node
    }
    return null
  }

  contains(node) {
    for (let cursor = node; cursor !== null; cursor = cursor.parent) {
      if (cursor === this) return true
    }
    return false
  }
}

/** An in-memory Storage double a test can share across mounts. */
export function createSessionStorage() {
  const items = new Map()
  return {
    get length() {
      return items.size
    },
    key(index) {
      return [...items.keys()][index] ?? null
    },
    getItem(key) {
      return items.has(key) ? items.get(key) : null
    },
    setItem(key, value) {
      items.set(String(key), String(value))
    },
    removeItem(key) {
      items.delete(String(key))
    },
    clear() {
      items.clear()
    },
  }
}

function arrayEqual(a, b) {
  return a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]))
}

/**
 * Mount the models page with stubbed `fetch` and `confirm`.
 * @param {{ fetch?: Function, confirm?: (message: string) => boolean, useSessions?: Function }} [stubs]
 */
export function mountModelsPage(stubs = {}) {
  const confirmCalls = []
  const documentListeners = new Map()
  const windowListeners = new Map()
  const sessionStorage = stubs.sessionStorage ?? createSessionStorage()
  const document = {
    addEventListener(type, listener) {
      documentListeners.set(type, listener)
    },
    removeEventListener(type) {
      documentListeners.delete(type)
    },
  }
  const window = {
    confirm(message) {
      confirmCalls.push(message)
      return stubs.confirm ? stubs.confirm(message) : true
    },
    addEventListener(type, listener) {
      windowListeners.set(type, listener)
    },
    removeEventListener(type) {
      windowListeners.delete(type)
    },
    sessionStorage,
  }
  const sandboxWindow = { __ModuleLoader__: { load: definition => { loads.push(definition) } }, ...window }
  const loads = []
  const require = id => {
    if (id === 'react') return React
    throw new Error(`unexpected require: ${id}`)
  }
  const sandbox = {
    window: sandboxWindow,
    document,
    require,
    console,
    fetch: stubs.fetch ? (...args) => stubs.fetch(...args) : () => Promise.reject(new Error('no fetch stub')),
    URLSearchParams,
    setTimeout,
    clearTimeout,
  }

  const container = new FakeNode('div')
  const hookCells = []
  const effectCells = []
  let cursor = 0
  let effectCursor = 0
  let component = null
  let props = null
  let tree = null
  let scheduled = false
  let unmounted = false

  const React = {
    createElement(type, propValues, ...children) {
      return { type, props: propValues ?? {}, children }
    },
    useState(initial) {
      const index = cursor
      cursor += 1
      if (hookCells[index] === undefined) hookCells[index] = { value: typeof initial === 'function' ? initial() : initial }
      const cell = hookCells[index]
      return [cell.value, value => {
        if (unmounted) return
        cell.value = typeof value === 'function' ? value(cell.value) : value
        scheduleRender()
      }]
    },
    useEffect(fn, deps) {
      const index = effectCursor
      effectCursor += 1
      effectCells[index] = {
        fn,
        deps,
        cleanup: effectCells[index]?.cleanup,
        applied: effectCells[index]?.applied,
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
      return 'models-page-test'
    },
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

  function wire(node, parent) {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) wire(child, parent)
      return
    }
    if (typeof node.type !== 'string') return
    const dom = new FakeNode(node.type)
    dom.parent = parent
    parent.append(dom)
    node.dom = dom
    if (typeof node.props.ref === 'function') node.props.ref(dom)
    else if (node.props.ref !== null && typeof node.props.ref === 'object') node.props.ref.current = dom
    for (const child of node.children) wire(child, dom)
  }

  function render() {
    if (unmounted) return
    cursor = 0
    effectCursor = 0
    const root = component(props)
    tree = invoke(root)
    container.children.length = 0
    wire(tree, container)
    for (const cell of effectCells) {
      if (cell.fn === undefined) continue
      const previous = cell.applied
      if (previous !== undefined && arrayEqual(previous, cell.deps)) continue
      if (typeof cell.cleanup === 'function') cell.cleanup()
      cell.cleanup = cell.fn() ?? undefined
      cell.applied = cell.deps
    }
  }

  vm.runInContext(source, vm.createContext(sandbox), { filename: 'client.js' })
  const module = loads[0].factory(require)

  const registrations = []
  const ctx = {
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : undefined
    },
    locale: { register: () => () => {} },
    slots: {
      inject(owner, install) { install() },
      register(options, page) { registrations.push({ options, page }) },
    },
  }
  module.apply(ctx)
  component = registrations[0].page
  props = { t: key => key, view: 'page', ...(stubs.useSessions === undefined ? {} : { useSessions: stubs.useSessions }) }
  render()

  /** Flush scheduled renders and settled promises. */
  async function settle() {
    for (let round = 0; round < 8; round++) {
      await new Promise(resolve => setTimeout(resolve, 1))
    }
  }

  return {
    container,
    React,
    module,
    confirmCalls,
    documentListeners,
    windowListeners,
    sessionStorage,
    settle,
    tree: () => tree,
    unmount() {
      unmounted = true
      for (const cell of effectCells) {
        if (typeof cell.cleanup === 'function') cell.cleanup()
      }
    },
  }
}

/** Every stub element that matches, depth first, over the invoked tree. */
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

/** The host button with the exact text, or undefined. */
export function buttonByText(root, textValue) {
  return findElements(root, node => node.type === 'button' && node.children.join('') === textValue)[0]
}

export function selectByLabel(root, label) {
  return findElements(root, node => node.type === 'select' && node.props['aria-label'] === label)[0]
}

export function choose(select, value) {
  select.props.onChange({ target: { value } })
}
