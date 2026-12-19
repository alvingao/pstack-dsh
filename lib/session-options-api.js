/** Pure JSON handler for `GET /pstack/api/session-options`; `index.js` adapts Node request and response objects. */

import { isAbsolute } from 'node:path'
import { RESERVED_PROFILE_NAMES } from './models.js'

export const SESSION_OPTIONS_API_PATH = '/pstack/api/session-options'

function badRequest(code, message) {
  return { status: 400, body: { error: { code, message } } }
}

/** Names the slash command can address: non-empty, unpadded, and not reserved. */
export function addressableProfiles(config) {
  if (typeof config !== 'object' || config === null || typeof config.profiles !== 'object' || config.profiles === null) {
    return []
  }
  return Object.keys(config.profiles).filter(name =>
    name !== '' && name.trim() === name && !RESERVED_PROFILE_NAMES.has(name))
}

/** Stored active profile only when it is an own key of the parsed profiles. */
export function activeProfileOf(config) {
  if (typeof config !== 'object' || config === null || typeof config.profiles !== 'object' || config.profiles === null) {
    return null
  }
  const active = config.activeProfile
  return typeof active === 'string' && Object.hasOwn(config.profiles, active) ? active : null
}

/**
 * Answer one read-only session profile options request.
 * @param {{ method?: string, url?: string }} request
 * @param {{ routesFile: (cwd?: string) => string, readConfig: (path: string) => { exists: boolean, config: object | null, error: string | null } }} deps
 * @returns {{ status: number, body: object }}
 */
export function handleSessionOptionsApi(request, deps) {
  if (request?.method !== 'GET') {
    return { status: 405, body: { error: { code: 'METHOD_NOT_ALLOWED', message: 'use GET' } } }
  }
  let url
  try {
    url = new URL(request.url ?? '/', 'http://pstack.local')
  } catch {
    return badRequest('INVALID_URL', 'request url is not parseable')
  }
  const rawCwd = url.searchParams.get('cwd')
  let cwd
  if (rawCwd !== null) {
    if (rawCwd === '' || !isAbsolute(rawCwd)) {
      return badRequest('INVALID_CWD', 'cwd must be an absolute directory path')
    }
    cwd = rawCwd
  }
  let path
  try {
    path = deps.routesFile(cwd)
  } catch (error) {
    return {
      status: 500,
      body: { error: { code: 'CONFIG_PATH_UNAVAILABLE', message: error instanceof Error ? error.message : String(error) } },
    }
  }
  if (typeof path !== 'string' || path === '') {
    return {
      status: 500,
      body: { error: { code: 'CONFIG_PATH_UNAVAILABLE', message: 'cannot resolve the pstack route file' } },
    }
  }
  let read
  try {
    read = deps.readConfig(path)
  } catch (error) {
    return {
      status: 500,
      body: { error: { code: 'CONFIG_READ_FAILED', message: error instanceof Error ? error.message : String(error) } },
    }
  }
  const exists = Boolean(read?.exists)
  const config = read?.config ?? null
  const error = typeof read?.error === 'string' ? read.error : null
  const readable = exists && config !== null && error === null
  return {
    status: 200,
    body: {
      path,
      exists,
      readable,
      error,
      activeProfile: activeProfileOf(config),
      profiles: addressableProfiles(config),
    },
  }
}
