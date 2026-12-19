/**
 * pstack model-route profiles, version 2. Pure Node: no Harness imports, so
 * the format is testable with Node's built-in test runner.
 *
 * The file shape:
 *
 * ```json
 * {
 *   "version": 2,
 *   "activeProfile": "large",
 *   "profiles": {
 *     "large": { "budget": "large", "routes": { "<role>": "<value>" } }
 *   }
 * }
 * ```
 *
 * A route value is `"inherit-parent"`, or
 * `{ "provider": string, "model": string, "reasoning_effort"?: string }`.
 * Only a panel role may hold a non-empty array of those values. A version-1
 * file, `{ "budget"?, "routes" }`, parses into the `default` profile whatever
 * its `version` value says, because the base format ignored that key. A file
 * that says `version: 2` or holds `profiles` is the version-2 shape, and its
 * `version`, when present, must be 1 or 2.
 */

import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/** File format version this module writes. */
export const FILE_VERSION = 2

/** Profile name a version-1 file converts into. */
export const DEFAULT_PROFILE = 'default'

/** Route value that inherits the session's own route and effort. */
export const INHERIT_PARENT = 'inherit-parent'

/** The ten pstack role keys, in render order. */
export const ROLE_ORDER = [
  'feature, refactoring',
  'bug-fix',
  'perf-issue',
  'hillclimb',
  'judgment and prose',
  'arena runners',
  'arena cross-judge pool',
  'swarm workers',
  'interrogate reviewers',
  'how explorer',
]

/** Seat cap per panel role; a role in this table is a panel, and every other role holds one route. */
export const SEAT_LIMITS = {
  'arena runners': 3,
  'arena cross-judge pool': 2,
  'interrogate reviewers': 3,
}

export const PANEL_ROLES = Object.keys(SEAT_LIMITS)

/** The `/pstack-profile` keywords. A profile name cannot be one of them. */
export const PROFILE_KEYWORDS = { off: 'off', status: 'status' }

/** Profile names every side refuses: the object-key names and the `/pstack-profile` keywords. */
export const RESERVED_PROFILE_NAMES = new Set(['__proto__', 'constructor', 'prototype', ...Object.values(PROFILE_KEYWORDS)])

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(message) {
  throw new Error(`malformed pstack-models.json: ${message}`)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Parse file text into the normalized version-2 config.
 * @throws {Error} when the text is malformed.
 */
export function parseConfig(text) {
  return parseText(text).config
}

function parseText(text) {
  let value
  try {
    value = JSON.parse(text)
  } catch (error) {
    fail(`not valid JSON: ${messageOf(error)}`)
  }
  return normalizeConfig(value)
}

/**
 * Normalize one parsed file; a version-1 file becomes the `default` profile.
 * @throws {Error} when the object is malformed.
 */
function normalizeConfig(value) {
  if (!isPlainObject(value)) fail('top level must be an object')
  const version = value.version
  if (version === 2 || Object.hasOwn(value, 'profiles')) {
    if (version !== undefined && version !== 1 && version !== 2) fail(`unsupported version ${version}`)
    const profiles = value.profiles
    if (!isPlainObject(profiles)) fail('profiles must be an object')
    if (value.activeProfile !== undefined && typeof value.activeProfile !== 'string') {
      fail('activeProfile must be a string')
    }
    const normalized = []
    for (const [name, profile] of Object.entries(profiles)) {
      if (!isPlainObject(profile)) fail(`profile "${name}" must be an object`)
      const entry = {}
      if (typeof profile.budget === 'string') entry.budget = profile.budget
      if (profile.routes !== undefined) {
        if (!isPlainObject(profile.routes)) fail(`profile "${name}" routes must be an object`)
        entry.routes = profile.routes
      }
      normalized.push([name, entry])
    }
    const config = { version: FILE_VERSION }
    if (typeof value.activeProfile === 'string') config.activeProfile = value.activeProfile
    config.profiles = Object.fromEntries(normalized)
    return { config, sourceVersion: FILE_VERSION }
  }
  const entry = {}
  if (typeof value.budget === 'string') entry.budget = value.budget
  if (!isPlainObject(value.routes)) fail('routes must be an object')
  entry.routes = value.routes
  return {
    config: { version: FILE_VERSION, activeProfile: DEFAULT_PROFILE, profiles: { [DEFAULT_PROFILE]: entry } },
    sourceVersion: 1,
  }
}

/**
 * Read one route file.
 * @returns {{ exists: boolean, config: object | null, sourceVersion: number | null, error: string | null, readFailed: boolean }}
 */
export function readConfig(path) {
  if (!existsSync(path)) return { exists: false, config: null, sourceVersion: null, error: null, readFailed: false }
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    return { exists: true, config: null, sourceVersion: null, error: `cannot read file: ${messageOf(error)}`, readFailed: true }
  }
  try {
    const { config, sourceVersion } = parseText(text)
    return { exists: true, config, sourceVersion, error: null, readFailed: false }
  } catch (error) {
    return { exists: true, config: null, sourceVersion: null, error: messageOf(error), readFailed: false }
  }
}

/** The routes of the named profile, the active one by default, or `undefined` when it is absent. A profile without `routes` holds none. */
export function activeRoutes(config, profile = config?.activeProfile) {
  if (!isPlainObject(config) || !isPlainObject(config.profiles)) return undefined
  if (typeof profile !== 'string') return undefined
  if (!Object.hasOwn(config.profiles, profile)) return undefined
  const entry = config.profiles[profile]
  if (!isPlainObject(entry)) return undefined
  return entry.routes ?? {}
}

function catalogIndex(catalog) {
  const index = new Map()
  for (const entry of catalog) {
    if (typeof entry?.provider !== 'string' || typeof entry?.model !== 'string') continue
    index.set(`${entry.provider}\0${entry.model}`, {
      efforts: Array.isArray(entry.efforts) ? entry.efforts : [],
    })
  }
  return index
}

/**
 * Validate every profile against the shape rules and the catalog, because a
 * PUT sends every profile. Unknown role keys round-trip unchanged, so they
 * are not checked.
 * @param {object} config - normalized version-2 config.
 * @param {Array<{ provider: string, model: string, efforts: string[] }>} [catalog]
 *   authorized routes; omitted skips the catalog checks.
 * @returns {Array<{ profile: string, role?: string, seat?: number, message: string }>} errors; empty means valid.
 */
export function validateConfig(config, catalog) {
  const errors = []
  const allowed = Array.isArray(catalog) ? catalogIndex(catalog) : undefined
  const profiles = isPlainObject(config?.profiles) ? config.profiles : {}
  for (const [profile, entry] of Object.entries(profiles)) {
    const trimmed = profile.trim()
    if (trimmed === '') errors.push({ profile, message: 'the profile name must not be blank' })
    else if (profile !== trimmed) {
      errors.push({ profile, message: 'the profile name must not have leading or trailing whitespace' })
    }
    if (RESERVED_PROFILE_NAMES.has(profile)) errors.push({ profile, message: 'the profile name is reserved' })
    const routes = entry?.routes
    if (!isPlainObject(routes)) continue
    for (const role of ROLE_ORDER) {
      if (!Object.hasOwn(routes, role)) continue
      validateRole(routes[role], profile, role, errors, allowed)
    }
  }
  return errors
}

function validateRole(value, profile, role, errors, allowed) {
  const cap = SEAT_LIMITS[role]
  if (!Array.isArray(value)) {
    validateRouteValue(value, profile, role, undefined, errors, allowed)
    return
  }
  if (cap === undefined) {
    errors.push({ profile, role, message: 'this role holds one route, not an array' })
    return
  }
  if (value.length === 0) {
    errors.push({ profile, role, message: 'a panel array needs at least one route' })
  }
  if (value.length > cap) {
    errors.push({ profile, role, message: `this panel holds at most ${cap} routes` })
  }
  value.forEach((seat, position) => validateRouteValue(seat, profile, role, position + 1, errors, allowed))
}

function validateRouteValue(value, profile, role, seat, errors, allowed) {
  const at = seat === undefined ? { profile, role } : { profile, role, seat }
  if (value === INHERIT_PARENT) return
  if (!isPlainObject(value)) {
    errors.push({ ...at, message: `the value must be "${INHERIT_PARENT}" or a route object` })
    return
  }
  if (typeof value.provider !== 'string' || value.provider === '') {
    errors.push({ ...at, message: 'the route needs a non-empty string provider' })
    return
  }
  if (typeof value.model !== 'string' || value.model === '') {
    errors.push({ ...at, message: 'the route needs a non-empty string model' })
    return
  }
  const effort = value.reasoning_effort
  if (effort !== undefined && (typeof effort !== 'string' || effort === '')) {
    errors.push({ ...at, message: 'reasoning_effort must be a non-empty string' })
    return
  }
  if (allowed === undefined) return
  const entry = allowed.get(`${value.provider}\0${value.model}`)
  if (entry === undefined) {
    errors.push({ ...at, message: `route ${value.provider}/${value.model} is not authorized for this session` })
    return
  }
  if (effort !== undefined && !entry.efforts.includes(effort)) {
    errors.push({ ...at, message: `effort "${effort}" is not one of the efforts for ${value.provider}/${value.model}` })
  }
}

function isRouteObject(value) {
  return isPlainObject(value) && typeof value.provider === 'string' && typeof value.model === 'string'
}

function orderedRouteValue(value) {
  if (isRouteObject(value)) {
    const route = { provider: value.provider, model: value.model }
    if (typeof value.reasoning_effort === 'string') route.reasoning_effort = value.reasoning_effort
    return route
  }
  if (Array.isArray(value)) return value.map(orderedRouteValue)
  return value
}

function orderedRoutes(routes) {
  if (!isPlainObject(routes)) return {}
  return Object.fromEntries(Object.entries(routes).map(([role, value]) => [role, orderedRouteValue(value)]))
}

function orderedConfig(config) {
  const out = { version: FILE_VERSION }
  if (typeof config?.activeProfile === 'string') out.activeProfile = config.activeProfile
  const profiles = isPlainObject(config?.profiles) ? config.profiles : {}
  const normalized = []
  for (const [name, profile] of Object.entries(profiles)) {
    if (!isPlainObject(profile)) continue
    const entry = {}
    if (typeof profile.budget === 'string') entry.budget = profile.budget
    if (profile.routes !== undefined) entry.routes = orderedRoutes(profile.routes)
    normalized.push([name, entry])
  }
  out.profiles = Object.fromEntries(normalized)
  return out
}

/** Serialize a config: 2-space JSON with a trailing newline. */
export function serializeConfig(config) {
  return `${JSON.stringify(orderedConfig(config), null, 2)}\n`
}

/**
 * The file a write lands on: a symlink resolves to its real target, and an
 * existing file carries the mode the write must keep. A missing final path
 * reports no mode, so the write creates the file with the default mode.
 */
function resolveWriteTarget(path) {
  let current = path
  for (let hops = 0; hops < 16; hops += 1) {
    let stats
    try {
      stats = lstatSync(current)
    } catch {
      return { path: current, mode: null }
    }
    if (!stats.isSymbolicLink()) return { path: current, mode: stats.mode }
    const link = readlinkSync(current)
    current = isAbsolute(link) ? link : resolve(dirname(current), link)
  }
  throw new Error(`too many symbolic links: ${path}`)
}

/** Write a config atomically, through a symlink and with the target's mode. */
export function writeConfig(path, config) {
  const target = resolveWriteTarget(path)
  const directory = dirname(target.path)
  mkdirSync(directory, { recursive: true })
  const temp = join(directory, `.${basename(target.path)}.${randomUUID()}.tmp`)
  writeFileSync(temp, serializeConfig(config))
  try {
    if (target.mode !== null) chmodSync(temp, target.mode & 0o777)
    renameSync(temp, target.path)
  } catch (error) {
    try {
      rmSync(temp, { force: true })
    } catch {
      // A failed cleanup must not hide the rename error.
    }
    throw error
  }
}

/** Read one optional service without letting a missing service throw. */
export function optionalService(ctx, name) {
  try {
    return ctx?.get?.(name)
  } catch {
    return undefined
  }
}

/**
 * The authorized routes plus the selection state, from the same sources as
 * DSH's `list_subagent_models` tool. With model selection on, models come
 * from the provider's advertised list filtered to the allowlist. With it
 * off, the one route is the session route when the caller names a live
 * session, else the agent default model. Without the `llm` service,
 * `routes` is empty.
 * @param {{ get?: (name: string) => any }} ctx - Harness context.
 * @param {{ sessionRoute?: { provider: string, model: string, reasoningEffort?: string } }} [options]
 *   the route the calling session holds, as `ctx.agents` resolves it.
 * @returns {Promise<{ selectionEnabled: boolean, routes: Array<{ provider: string, providerName: string, model: string, modelName: string, efforts: string[], defaultEffort: string | null }> }>}
 */
export async function authorizedCatalog(ctx, options = {}) {
  const { selectionEnabled, routes: allowed } = allowedRoutes(ctx, options.sessionRoute)
  const llm = optionalService(ctx, 'llm')
  if (llm === undefined || typeof llm.listProviders !== 'function') {
    return { selectionEnabled, routes: [] }
  }
  const providers = []
  try {
    const listed = llm.listProviders()
    if (Array.isArray(listed)) providers.push(...listed)
  } catch {
    // A provider list that cannot be read leaves the ids as the names.
  }
  const providerNames = new Map(
    providers.filter(isProviderInfo).map(provider => [provider.id, provider.name]),
  )

  const byProvider = new Map()
  for (const route of allowed) {
    if (!isRouteObject(route)) continue
    const key = `${route.provider}\0${route.model}`
    if (byProvider.has(key)) continue
    byProvider.set(key, { provider: route.provider, model: route.model })
  }

  const advertisedIds = new Map()
  const routes = []
  for (const { provider, model } of byProvider.values()) {
    const providerName = providerNames.get(provider) ?? provider
    if (selectionEnabled && !advertisedIds.has(provider)) {
      advertisedIds.set(provider, await advertisedModelIds(llm, provider))
    }
    if (selectionEnabled && !advertisedIds.get(provider).has(model)) continue
    const info = await resolveModelInfo(llm, provider, model)
    routes.push({
      provider,
      providerName,
      model,
      modelName: typeof info?.name === 'string' && info.name !== '' ? info.name : model,
      efforts: effortsOf(info),
      defaultEffort: defaultEffortOf(info),
    })
  }
  return { selectionEnabled, routes }
}

/** The model ids one provider advertises, or an empty set when the list is unreadable. */
async function advertisedModelIds(llm, provider) {
  try {
    const listed = await llm.listModels(provider)
    return new Set((Array.isArray(listed) ? listed : []).flatMap(entry => (typeof entry?.id === 'string' ? [entry.id] : [])))
  } catch {
    return new Set()
  }
}

/** One provider listing entry. */
function isProviderInfo(value) {
  return typeof value?.id === 'string' && typeof value?.name === 'string'
}

/** Resolve one model's info, or `undefined` when the service cannot answer. */
async function resolveModelInfo(llm, provider, model) {
  if (typeof llm?.resolveModelInfo !== 'function') return undefined
  try {
    return await llm.resolveModelInfo(provider, model)
  } catch {
    return undefined
  }
}

/** Reasoning effort ids of a model info, or an empty list. */
function effortsOf(info) {
  const efforts = info?.reasoning?.efforts
  if (!Array.isArray(efforts)) return []
  return efforts.map(effort => (typeof effort?.id === 'string' ? effort.id : undefined)).filter(id => id !== undefined)
}

/** Default effort of a model info, or `null`. */
function defaultEffortOf(info) {
  return typeof info?.reasoning?.defaultEffort === 'string' ? info.reasoning.defaultEffort : null
}

/**
 * The allowlist the session carries: the model-selection setting when it is
 * on, else the named session's route, else the agent default route. This
 * mirrors `list_subagent_models`, which reads `parentAgentOptionsForDelegation`
 * for its calling agent when selection is off.
 */
function allowedRoutes(ctx, sessionRoute) {
  const selection = optionalService(ctx, 'subagentModelSelection')
  if (typeof selection?.allowedRoutes === 'function') {
    const routes = selection.allowedRoutes()
    if (Array.isArray(routes)) {
      return { selectionEnabled: true, routes: routes.filter(isRouteObject) }
    }
  }
  if (isRouteObject(sessionRoute)) return { selectionEnabled: false, routes: [sessionRoute] }
  const defaults = optionalService(ctx, 'agentDefaultModel')
  if (typeof defaults?.currentSelection === 'function') {
    const current = defaults.currentSelection()
    if (isRouteObject(current)) return { selectionEnabled: false, routes: [current] }
  }
  return { selectionEnabled: false, routes: [] }
}
