/** Pure JSON handlers for `/pstack/api/models`; `index.js` adapts Node request and response objects. */

import { isAbsolute } from 'node:path'
import { parseConfig, readConfig, serializeConfig, validateConfig, writeConfig } from './models.js'

export const MODELS_API_PATH = '/pstack/api/models'

async function resolveDep(dep) {
  return typeof dep === 'function' ? await dep() : dep
}

function nonEmpty(value) {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function badRequest(code, message, extra = {}) {
  return { status: 400, body: { error: { code, message, ...extra } } }
}

function requestUrl(url) {
  try {
    return new URL(url ?? '/', 'http://pstack.local')
  } catch {
    return undefined
  }
}

function requestBody(request) {
  if (typeof request?.body === 'string') {
    try {
      return { value: JSON.parse(request.body) }
    } catch (error) {
      return { error: `request body is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
  return { value: request?.body }
}

/**
 * Validate the scope and the project directory shared by GET and PUT.
 * @returns {{ scope: string, project?: string } | { status: number, body: object }}
 */
function resolveScope({ scope, project }, deps) {
  if (scope !== 'project' && scope !== 'user') {
    return badRequest('INVALID_SCOPE', 'scope must be "project" or "user"')
  }
  if (scope === 'project') {
    if (project === undefined) {
      return badRequest('INVALID_PROJECT', 'scope=project requires a project directory')
    }
    if (!isAbsolute(project)) {
      return badRequest('INVALID_PROJECT', 'project must be an absolute directory path')
    }
    if (!deps.isDirectory(project)) {
      return badRequest('INVALID_PROJECT', 'project must be an existing directory')
    }
  }
  return { scope, project }
}

function effectiveFile({ envOverride, projectFile, userFile, exists }) {
  if (envOverride !== null) return { scope: 'env', path: envOverride }
  if (projectFile !== undefined && exists(projectFile)) return { scope: 'project', path: projectFile }
  return { scope: 'user', path: userFile }
}

async function resolveEnvOverride(deps) {
  const value = await resolveDep(deps.envOverride)
  return typeof value === 'string' && value !== '' ? value : null
}

async function resolveCatalog(deps, session) {
  const catalog = typeof deps.catalog === 'function' ? await deps.catalog(session) : deps.catalog
  return {
    selectionEnabled: Boolean(catalog?.selectionEnabled),
    routes: Array.isArray(catalog?.routes) ? catalog.routes : [],
  }
}

async function resolveProjects(deps) {
  const projects = await resolveDep(deps.projects)
  return Array.isArray(projects) ? projects : []
}

/**
 * The workspace a session cwd is in: the registry entry that equals it or
 * contains it, deepest first.
 */
function projectOfCwd(projects, cwd) {
  if (cwd === undefined) return undefined
  let match
  for (const entry of projects) {
    const path = typeof entry?.path === 'string' && entry.path !== '' ? entry.path : undefined
    if (path === undefined) continue
    const prefix = path.endsWith('/') ? path : `${path}/`
    if (cwd !== path && !cwd.startsWith(prefix)) continue
    if (match === undefined || path.length > match.length) match = path
  }
  return match
}

async function handleGet(request, deps) {
  const url = requestUrl(request?.url)
  if (url === undefined) {
    return badRequest('INVALID_SCOPE', 'request url is not parseable')
  }
  const resolved = resolveScope(
    { scope: nonEmpty(url.searchParams.get('scope')), project: nonEmpty(url.searchParams.get('project')) },
    deps,
  )
  if (resolved.status !== undefined) return resolved

  const projects = await resolveProjects(deps)
  const openProject = resolved.project !== undefined
    ? resolved.project
    : resolved.scope === 'user'
      ? projectOfCwd(projects, nonEmpty(url.searchParams.get('cwd'))) ?? projects[0]?.path
      : undefined
  const projectFile = openProject !== undefined ? deps.projectFile(openProject) : undefined
  const userFile = await resolveDep(deps.userFile)
  const path = resolved.scope === 'project' ? projectFile : userFile
  const read = deps.readConfig(path)
  const envOverride = await resolveEnvOverride(deps)
  const catalog = await resolveCatalog(deps, nonEmpty(url.searchParams.get('session')))

  return {
    status: 200,
    body: {
      scope: resolved.scope,
      path,
      exists: read.exists,
      config: read.config,
      sourceVersion: read.sourceVersion,
      error: read.error,
      envOverride,
      effective: effectiveFile({ envOverride, projectFile, userFile, exists: deps.exists }),
      shadowedBy:
        resolved.scope === 'user' && projectFile !== undefined && deps.exists(projectFile) ? projectFile : null,
      openProject: openProject ?? null,
      projects,
      selectionEnabled: catalog.selectionEnabled,
      routes: catalog.routes,
    },
  }
}

async function handlePut(request, deps) {
  const body = requestBody(request)
  if (body.error !== undefined) return badRequest('INVALID_CONFIG', body.error)
  if (typeof body.value !== 'object' || body.value === null || Array.isArray(body.value)) {
    return badRequest('INVALID_CONFIG', 'request body must be a JSON object')
  }
  const resolved = resolveScope({ scope: nonEmpty(body.value.scope), project: nonEmpty(body.value.project) }, deps)
  if (resolved.status !== undefined) return resolved

  let config
  try {
    config = parseConfig(JSON.stringify(body.value.config))
  } catch (error) {
    return badRequest('INVALID_CONFIG', error instanceof Error ? error.message : String(error), { errors: [] })
  }
  const catalog = await resolveCatalog(deps, nonEmpty(body.value.session))
  const errors = validateConfig(config, catalog.routes)
  if (errors.length > 0) {
    return badRequest('INVALID_CONFIG', 'the config has invalid profiles or role routes', { errors })
  }

  const path = resolved.scope === 'project'
    ? deps.projectFile(resolved.project)
    : await resolveDep(deps.userFile)
  try {
    await deps.writeConfig(path, config)
  } catch (error) {
    return {
      status: 500,
      body: {
        error: {
          code: 'WRITE_FAILED',
          message: `cannot write ${path}: ${error instanceof Error ? error.message : String(error)}`,
        },
      },
    }
  }
  return { status: 200, body: { path, config: JSON.parse(serializeConfig(config)) } }
}

/**
 * Answer one models API request.
 * @param {{ method?: string, url?: string, body?: string | unknown }} request
 *   - the HTTP method, the full request URL, and the PUT body as text or a
 *     parsed JSON value. GET and PUT may name a live session whose route
 *     feeds the catalog while model selection is off. A GET without an
 *     explicit project may name the main-view session's `cwd`; the answer
 *     then opens the registry workspace that cwd is in.
 * @param deps - `readConfig` and `writeConfig` from `lib/models.js`;
 *   `projectFile(project)`, `exists(path)`, and `isDirectory(path)` as
 *   functions; `catalog` as a value or a function of the request's session
 *   id; `projects`, `envOverride`, and `userFile` as values or zero-argument
 *   functions.
 * @returns {Promise<{ status: number, body: object }>} the HTTP status and
 *   the JSON body; a GET body's `openProject` names the project directory
 *   the response's `effective` and `shadowedBy` were computed for.
 */
export async function handleModelsApi(request, deps) {
  const method = request?.method
  if (method === 'GET') return handleGet(request, deps)
  if (method === 'PUT') return handlePut(request, deps)
  return { status: 405, body: { error: { code: 'METHOD_NOT_ALLOWED', message: 'use GET or PUT' } } }
}
