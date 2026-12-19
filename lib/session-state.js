/**
 * Pure state fold for the pstack sticky mode and session profile pick.
 *
 * The slash command status reads and the `pstack` session projection share
 * these transitions, so the log-derived state cannot drift. The fold is
 * synchronous, its state is plain JSON, and it returns the same state object
 * for events that do not change it.
 */

import { PROFILE_KEYWORDS, RESERVED_PROFILE_NAMES } from './models.js'

export const MODE_COMMAND = 'pstack-mode'
export const PROFILE_COMMAND = 'pstack-profile'
export const PSTACK_PROJECTION_KEY = 'pstack'

/** Parse the mode command grammar. Empty input reports status. */
export function parseModeArgument(rawInput) {
  const argument = String(rawInput ?? '').trim().toLowerCase()
  if (argument === '') return 'status'
  if (argument === 'on' || argument === 'off' || argument === 'status') return argument
  return undefined
}

/** Parse the profile command grammar. Empty input reports status; a name keeps its spaces and case because it is a file key. */
export function parseProfileArgument(rawInput) {
  const argument = String(rawInput ?? '').trim()
  if (argument === '') return PROFILE_KEYWORDS.status
  return argument
}

/** Mode value a command/run event selects, or undefined when the event does not change the mode. */
export function modeFromEvent(event) {
  if (event?.type !== 'command/run' || event.data?.name !== MODE_COMMAND) return undefined
  const argument = parseModeArgument(event.data.args)
  return argument === 'on' || argument === 'off' ? argument : undefined
}

/** Initial state for an empty log. */
export function createInitialState() {
  return { mode: 'off', pickedProfile: null, pickedOrder: 0, nextOrder: 1, pending: [] }
}

const viewCache = new WeakMap()

/** Current wire view of a state. Internal pending changes reuse the previous view object. */
export function viewOfState(state) {
  let view = viewCache.get(state)
  if (view === undefined) {
    view = { mode: state.mode, pickedProfile: state.pickedProfile }
    viewCache.set(state, view)
  }
  return view
}

function nextState(state, changes) {
  const next = { ...state, ...changes }
  if (next.mode === state.mode && next.pickedProfile === state.pickedProfile) {
    viewCache.set(next, viewOfState(state))
  } else {
    viewCache.set(next, { mode: next.mode, pickedProfile: next.pickedProfile })
  }
  return next
}

/**
 * Fold one committed session event into a state.
 * @param {object} state - plain JSON fold state.
 * @param {object} event - session event with `type` and `data`.
 * @returns {object} the same state reference when the event does not change it.
 */
export function applySessionState(state, event) {
  if (event?.type === 'command/run' && event.data?.name === MODE_COMMAND) {
    const mode = modeFromEvent(event)
    if (mode === undefined || mode === state.mode) return state
    return nextState(state, { mode })
  }
  if (event?.type === 'command/run' && event.data?.name === PROFILE_COMMAND) {
    const argument = parseProfileArgument(event.data.args)
    if (argument === PROFILE_KEYWORDS.status) return state
    const commandId = event.data.commandId
    if (typeof commandId !== 'string' && typeof commandId !== 'number') return state
    const profile = argument === PROFILE_KEYWORDS.off ? null : argument
    const entry = { commandId, profile, order: state.nextOrder }
    return nextState(state, {
      nextOrder: state.nextOrder + 1,
      pending: [...state.pending, entry],
    })
  }
  if (event?.type === 'command/done'
    && (typeof event.data?.commandId === 'string' || typeof event.data?.commandId === 'number')) {
    const index = state.pending.findIndex(entry => entry.commandId === event.data.commandId)
    if (index === -1) return state
    const entry = state.pending[index]
    const pending = state.pending.filter((_, position) => position !== index)
    if (event.data.kind === 'success' && entry.order > state.pickedOrder) {
      return nextState(state, {
        pending,
        pickedProfile: entry.profile,
        pickedOrder: entry.order,
      })
    }
    return nextState(state, { pending })
  }
  return state
}

/** Resolve the last on/off toggle recorded in the session log. */
export function readModeState(session) {
  const last = session?.seq
  if (typeof last !== 'number') return 'off'
  for (let seq = last - 1; seq >= 0; seq -= 1) {
    const mode = modeFromEvent(session.eventAt(seq))
    if (mode !== undefined) return mode
  }
  return 'off'
}

/** Resolve the profile this session last picked with `/pstack-profile`. Only a run that settled `success` counts. */
export async function readSessionProfile(session) {
  if (typeof session?.readEvents !== 'function') return undefined
  const events = await session.readEvents()
  let state = createInitialState()
  for (const event of Array.isArray(events) ? events : []) state = applySessionState(state, event)
  return state.pickedProfile ?? undefined
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(message) {
  throw new Error(`invalid pstack projection: ${message}`)
}

function parseState(value) {
  if (!isPlainObject(value)) fail('state must be an object')
  const keys = ['mode', 'pickedProfile', 'pickedOrder', 'nextOrder', 'pending']
  for (const key of keys) if (!Object.hasOwn(value, key)) fail(`missing state field "${key}"`)
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`unexpected state field "${key}"`)
  if (value.mode !== 'on' && value.mode !== 'off') fail('mode must be "on" or "off"')
  if (value.pickedProfile !== null && typeof value.pickedProfile !== 'string') {
    fail('pickedProfile must be a string or null')
  }
  if (!Number.isSafeInteger(value.pickedOrder) || value.pickedOrder < 0) {
    fail('pickedOrder must be a non-negative integer')
  }
  if (!Number.isSafeInteger(value.nextOrder) || value.nextOrder < 1) {
    fail('nextOrder must be a positive integer')
  }
  if (value.pickedOrder >= value.nextOrder) fail('pickedOrder must be less than nextOrder')
  if (!Array.isArray(value.pending)) fail('pending must be an array')
  const pending = value.pending.map((entry, index) => {
    if (!isPlainObject(entry)) fail(`pending[${index}] must be an object`)
    const entryKeys = ['commandId', 'profile', 'order']
    for (const key of entryKeys) if (!Object.hasOwn(entry, key)) fail(`pending[${index}] is missing "${key}"`)
    for (const key of Object.keys(entry)) if (!entryKeys.includes(key)) fail(`pending[${index}] has unexpected field "${key}"`)
    if (typeof entry.commandId !== 'string' && typeof entry.commandId !== 'number') {
      fail(`pending[${index}].commandId must be a string or number`)
    }
    if (entry.profile !== null && typeof entry.profile !== 'string') {
      fail(`pending[${index}].profile must be a string or null`)
    }
    if (!Number.isSafeInteger(entry.order) || entry.order < 1 || entry.order >= value.nextOrder) {
      fail(`pending[${index}].order must be an integer before nextOrder`)
    }
    return { commandId: entry.commandId, profile: entry.profile, order: entry.order }
  })
  for (let index = 1; index < pending.length; index += 1) {
    if (pending[index].order <= pending[index - 1].order) fail('pending entries must be in log order')
  }
  return {
    mode: value.mode,
    pickedProfile: value.pickedProfile,
    pickedOrder: value.pickedOrder,
    nextOrder: value.nextOrder,
    pending,
  }
}

function parseView(value) {
  if (!isPlainObject(value)) fail('view must be an object')
  const keys = ['mode', 'pickedProfile']
  for (const key of keys) if (!Object.hasOwn(value, key)) fail(`missing view field "${key}"`)
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`unexpected view field "${key}"`)
  if (value.mode !== 'on' && value.mode !== 'off') fail('mode must be "on" or "off"')
  if (value.pickedProfile !== null && typeof value.pickedProfile !== 'string') {
    fail('pickedProfile must be a string or null')
  }
  return { mode: value.mode, pickedProfile: value.pickedProfile }
}

/** Schema-compatible state validator. DSH only calls `.parse`. */
export const stateSchema = { parse: parseState }

/** Schema-compatible wire view validator. DSH only calls `.parse`. */
export const viewSchema = { parse: parseView }

/** The `pstack` session projection definition: host-folded mode and session profile pick. */
export const pstackProjectionDefinition = {
  key: PSTACK_PROJECTION_KEY,
  stateVersion: 1,
  stateSchema,
  init: () => createInitialState(),
  apply: applySessionState,
  wire: {
    viewSchema,
    view: viewOfState,
  },
}

/** Reserved names re-exported for endpoint consumers that filter addressable profiles. */
export { PROFILE_KEYWORDS, RESERVED_PROFILE_NAMES }
