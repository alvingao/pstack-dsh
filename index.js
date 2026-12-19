/**
 * `@tanyun/pstack-dsh` — poteto's pstack, ported to DeepSeek Harness.
 *
 * Registers one skill provider for every bundled `<root>/skills/<name>/SKILL.md`
 * and the per-session `/pstack-mode` toggle and `/pstack-profile` pick.
 * Every loaded skill carries the DSH harness mapping and the current role
 * routes, so a skill invoked with `/name` or through DSH's `skill` tool works
 * without the reader having to remember Cursor's vocabulary. When a web
 * server is present, it also serves the `/pstack/api/models` JSON API behind
 * the Plugins → pstack Configure page and the read-only
 * `/pstack/api/session-options` API for the composer capsule.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { discoverSkills, parseFrontmatter } from './lib/skills.js'
import { MODELS_API_PATH, handleModelsApi } from './lib/models-api.js'
import { authorizedCatalog, optionalService, readConfig, writeConfig } from './lib/models.js'
import { renderRoutes, routesFile, workspaceRoutesFile } from './lib/routes.js'
import { installMode, readSessionProfile } from './lib/mode.js'
import { SESSION_OPTIONS_API_PATH, handleSessionOptionsApi } from './lib/session-options-api.js'
import { pstackProjectionDefinition } from './lib/session-state.js'
import { installWorktreeGuard } from './lib/worktree-guard.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'pstack'

/** The skill registry is the one required service. */
export const inject = ['skills']

const PROVIDER = 'pstack'

const MAX_MODELS_BODY_BYTES = 1024 * 1024

/**
 * The live session of a skill lookup. DSH hands `provider.get` the calling
 * Agent as `options.scope`, a field the typed `SkillLookupOptions` omits.
 */
function sessionOf(scope) {
  const session = scope?.session
  return typeof session?.readEvents === 'function' ? session : undefined
}

function renderHeader(root) {
  return [
    '> **pstack on DeepSeek Harness.** pstack root: `' + root + '`. This repository is a port of [poteto\'s pstack](https://github.com/cursor/plugins/tree/main/pstack) from Cursor. Read `' + root + '/docs/harness/dsh.md` once per session for the full mapping; it overrides Cursor wording in this file.',
    '>',
    '> - Tools: `Task`/subagents → `subagent` (no working-directory parameter, max delegation depth 1); `Shell` → `bash`; `Read` → `read`; `Write` → `write`; `Edit` → `edit`; `Grep` → `grep`; `Glob` → `glob`; `AskQuestion` → `ask_user_question`; a todolist → `todo_write`.',
    '> - Run a bundled skill by reading `' + root + '/skills/<name>/SKILL.md`. `/name` also works in direct user input. DSH\'s `skill` tool only loads model-invocable skills; pstack skills are invoked by the user or read from disk.',
    '> - Cursor model slugs are not DSH routes. Use the role routes below, and pass `provider`, `model`, and `reasoning_effort` together on `subagent` calls; omit all three for `inherit-parent`.',
    '> - DSH substitutes: `/deslop` ships as a bundled skill for code slop, non-trivial PRs run `opening-a-pr.md`\'s root-led pre-PR adversarial review-fix loop in place of Bugbot, and `verify-*` skills replace `control-ui`/`control-cli`. Remaining Cursor-only steps (Automations, Custom Modes, cloud agents, other `cursor-team-kit` tools) are skipped: reply `Skipped on DSH: <step>. <reason>.` and continue.',
    '> - DSH session logs are zstd-compressed under `~/.dsh/sessions/`. When a step needs a transcript you cannot read, say it was skipped.',
  ].join('\n')
}

/** Build the immutable provider object registered on `ctx.skills`. */
function createProvider(root) {
  const { candidates, warnings } = discoverSkills(root)
  const byName = new Map(candidates.map(candidate => [candidate.name, candidate]))
  const header = renderHeader(root)

  const provider = {
    name: PROVIDER,
    list: () => Promise.resolve(candidates.map(({ directory, file, ...candidate }) => candidate)),
    async get(candidate, options) {
      const known = byName.get(candidate.name) ?? candidate
      const { data, body } = parseFrontmatter(readFileSync(known.file, 'utf8'))
      const session = sessionOf(options?.scope)
      return {
        name: typeof data.name === 'string' ? data.name : known.name,
        description: typeof data.description === 'string' ? data.description : known.description,
        invocation: known.invocation,
        provider: PROVIDER,
        source: 'bundled',
        resourceBase: { kind: 'directory', path: known.directory },
        content: `${header}\n\n${renderRoutes(routesFile(options?.cwd), await readSessionProfile(session))}\n\n${body.trimStart()}`,
      }
    },
  }
  return { provider, warnings }
}

function listWorkspaces(ctx) {
  const registry = optionalService(ctx, 'workspaceRegistry')
  if (typeof registry?.list !== 'function') return []
  try {
    const workspaces = registry.list()
    if (!Array.isArray(workspaces)) return []
    return workspaces
      .filter(workspace => typeof workspace?.path === 'string' && workspace.path !== '')
      .map(workspace => ({ path: workspace.path, title: typeof workspace.title === 'string' ? workspace.title : workspace.path }))
  } catch {
    return []
  }
}

/**
 * The route one live session holds, read from `ctx.agents` the same way
 * `list_subagent_models` reads the calling agent.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {string | undefined} session - the session id the request names.
 */
function sessionRouteOf(ctx, session) {
  if (typeof session !== 'string' || session === '') return undefined
  const agents = optionalService(ctx, 'agents')
  if (typeof agents?.get !== 'function') return undefined
  try {
    return agents.get(session)?.model?.current?.() ?? undefined
  } catch {
    return undefined
  }
}

function createModelsDeps(ctx) {
  return {
    readConfig,
    writeConfig,
    catalog: session => authorizedCatalog(ctx, { sessionRoute: sessionRouteOf(ctx, session) }),
    projects: () => listWorkspaces(ctx),
    envOverride: () => process.env.PSTACK_DSH_ROUTES || null,
    projectFile: project => workspaceRoutesFile(project),
    userFile: () => join(homedir(), '.dsh', 'pstack-models.json'),
    exists: path => existsSync(path),
    isDirectory: path => {
      try {
        return statSync(path).isDirectory()
      } catch {
        return false
      }
    },
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(payload))
}

function readBodyText(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_MODELS_BODY_BYTES) {
        req.destroy()
        reject(new Error(`request body exceeds ${MAX_MODELS_BODY_BYTES} bytes`))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => { resolve(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', reject)
  })
}

async function serveModelsApi(req, res, deps) {
  try {
    const body = req.method === 'PUT' ? await readBodyText(req) : undefined
    const result = await handleModelsApi({ method: req.method, url: req.url, body }, deps)
    sendJson(res, result.status, result.body)
  } catch (error) {
    sendJson(res, 500, { error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } })
  }
}

/**
 * Mount the models settings API on the web server, when one is available.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
function installModelsApi(ctx) {
  ctx.inject(['webServer'], scoped => {
    const webServer = scoped?.webServer
    if (webServer === undefined || typeof webServer.register !== 'function') return undefined
    const deps = createModelsDeps(scoped)
    const route = {
      kind: 'exact',
      path: MODELS_API_PATH,
      handler: (req, res) => serveModelsApi(req, res, deps),
    }
    const dispose = webServer.register(route)
    return () => {
      dispose()
    }
  })
}

function installSessionOptionsApi(ctx) {
  ctx.inject(['webServer'], scoped => {
    const webServer = scoped?.webServer
    if (webServer === undefined || typeof webServer.register !== 'function') return undefined
    const route = {
      kind: 'exact',
      path: SESSION_OPTIONS_API_PATH,
      handler: (req, res) => {
        try {
          const result = handleSessionOptionsApi({ method: req.method, url: req.url }, { routesFile, readConfig })
          sendJson(res, result.status, result.body)
        } catch (error) {
          sendJson(res, 500, { error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } })
        }
      },
    }
    const dispose = webServer.register(route)
    return () => {
      dispose()
    }
  })
}

function installPstackProjection(ctx) {
  ctx.inject(['sessionProjections'], scoped => {
    const projections = scoped?.sessionProjections
    if (typeof projections?.register !== 'function') return undefined
    const registration = projections.register(pstackProjectionDefinition)
    if (typeof registration === 'function') return registration
    if (registration !== null && typeof registration === 'object' && typeof registration.then === 'function') {
      return registration.then(handle => () => {
        if (typeof handle?.dispose === 'function') return handle.dispose()
        return undefined
      })
    }
    return undefined
  })
}

/**
 * Mount the pstack skill provider, the sticky mode toggle, the session profile
 * command, the models API, the session-options API, and the optional `pstack`
 * session projection.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  const root = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '')
  const { provider, warnings } = createProvider(root)
  for (const warning of warnings) {
    if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(warning)
    else console.warn(warning)
  }
  ctx.skills.registerProvider(() => provider)
  installMode(ctx, { root, routes: async (cwd, session) => renderRoutes(routesFile(cwd), await readSessionProfile(session)) })
  installWorktreeGuard(ctx)
  installModelsApi(ctx)
  installSessionOptionsApi(ctx)
  installPstackProjection(ctx)
}
