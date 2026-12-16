/** Pure JSON handlers for `/pstack/api/models`; `index.js` adapts Node request and response objects. */

import { isAbsolute } from 'node:path'
import { parseConfig, readConfig, serializeConfig, validateConfig, writeConfig } from './models.js'

/** The mounted route path. */
export const MODELS_API_PATH = '/pstack/api/models'

/** Read one dependency that may be a value or a zero-argument function. */
async function resolveDep(dep) {
  return typeof dep === 'function' ? await dep() : dep
}

/** A non-empty string, or `undefined`. */
function nonEmpty(value) {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Answer one 400 with a structured error object. */
function badRequest(code, message, extra = {}) {
  return { status: 400, body: { error: { code, message, ...extra } } }
}

/** Parse the request URL; `undefined` when it is not parseable. */
function requestUrl(url) {
  try {
    return new URL(url ?? '/', 'http://pstack.local')
  } catch {
    return undefined
  }
}

/** The request body as a JSON value, or an error message. */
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
 * Project scope requires a live directory. User scope treats `project` as
 * advisory, because it only names the file whose presence shadows the user
 * file, so a stale registry entry must not fail the request.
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

/** The file that wins for one project: env override, then project file, else user file. */
function effectiveFile({ envOverride, projectFile, userFile, exists }) {
  if (envOverride !== null) return { scope: 'env', path: envOverride }
  if (projectFile !== undefined && exists(projectFile)) return { scope: 'project', path: projectFile }
  return { scope: 'user', path: userFile }
}

/** The value of `PSTACK_DSH_ROUTES`, or `null` when it is unset or empty. */
async function resolveEnvOverride(deps) {
  const value = await resolveDep(deps.envOverride)
  return typeof value === 'string' && value !== '' ? value : null
}

/** The catalog record with defensive defaults; a function catalog receives the session id. */
async function resolveCatalog(deps, session) {
  const catalog = typeof deps.catalog === 'function' ? await deps.catalog(session) : deps.catalog
  return {
    selectionEnabled: Boolean(catalog?.selectionEnabled),
    routes: Array.isArray(catalog?.routes) ? catalog.routes : [],
  }
}

/** The project list with defensive defaults. */
async function resolveProjects(deps) {
  const projects = await resolveDep(deps.projects)
  return Array.isArray(projects) ? projects : []
}

/** One GET on the API. */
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
  // The project that answers precedence when the request names none: the
  // first registry entry, which is where the page would open.
  const openProject = resolved.project !== undefined
    ? resolved.project
    : resolved.scope === 'user' && projects.length > 0 ? projects[0].path : undefined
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
      projects,
      selectionEnabled: catalog.selectionEnabled,
      routes: catalog.routes,
    },
  }
}

/** One PUT on the API. */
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
 *     feeds the catalog while model selection is off.
 * @param deps - `readConfig` and `writeConfig` from `lib/models.js`;
 *   `projectFile(project)`, `exists(path)`, and `isDirectory(path)` as
 *   functions; `catalog` as a value or a function of the request's session
 *   id; `projects`, `envOverride`, and `userFile` as values or zero-argument
 *   functions.
 * @returns {Promise<{ status: number, body: object }>} the HTTP status and the JSON body.
 */
export async function handleModelsApi(request, deps) {
  const method = request?.method
  if (method === 'GET') return handleGet(request, deps)
  if (method === 'PUT') return handlePut(request, deps)
  return { status: 405, body: { error: { code: 'METHOD_NOT_ALLOWED', message: 'use GET or PUT' } } }
}
