/**
 * Read and render pstack's role routes. `/setup-pstack` owns the JSON file;
 * this module only reads it and degrades to session-route inheritance.
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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
  'why investigators',
]


/** The user-wide role-route file. */
export function globalRoutesFile() {
  return process.env.PSTACK_DSH_ROUTES ?? join(homedir(), '.dsh', 'pstack-models.json')
}

/** The workspace-local role-route file. */
export function workspaceRoutesFile(cwd) {
  return join(cwd, '.dsh', 'pstack-models.json')
}

/**
 * Resolve the route file for one lookup. An explicit env override wins, then
 * the user-wide file, then the workspace file. Setup writes one of the latter
 * two, so a project can carry its own choices without a home-directory write.
 */
export function routesFile(cwd) {
  if (process.env.PSTACK_DSH_ROUTES) return process.env.PSTACK_DSH_ROUTES
  const global = globalRoutesFile()
  if (existsSync(global)) return global
  if (cwd !== undefined) {
    const workspace = workspaceRoutesFile(cwd)
    if (existsSync(workspace)) return workspace
  }
  return global
}

/** Read the role file; return undefined when absent or malformed. */
export function readRoutes(path = routesFile()) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    if (parsed.routes === null || typeof parsed.routes !== 'object' || Array.isArray(parsed.routes)) return undefined
    return parsed
  } catch {
    return undefined
  }
}

function formatRoute(route) {
  if (route === 'inherit-parent') return 'inherit-parent (omit provider, model, and effort)'
  if (typeof route !== 'object' || route === null) return undefined
  const provider = typeof route.provider === 'string' ? route.provider : undefined
  const model = typeof route.model === 'string' ? route.model : undefined
  if (provider === undefined || model === undefined) return undefined
  const effort = typeof route.reasoning_effort === 'string' ? route.reasoning_effort : undefined
  return `${provider}/${model}${effort === undefined ? '' : ` at effort ${effort}`}`
}

function formatRole(value) {
  if (Array.isArray(value)) {
    const seats = value.map(formatRoute).filter(Boolean)
    if (seats.length === 0) return undefined
    return seats.map((seat, index) => `seat ${index + 1}: ${seat}`).join('; ')
  }
  return formatRoute(value)
}

/**
 * Render the route section appended to every loaded pstack skill.
 * @returns {string} Markdown, always non-empty.
 */
export function renderRoutes(path = routesFile()) {
  const config = readRoutes(path)
  if (config === undefined) {
    return [
      '## pstack role routes',
      '',
      `No readable \`${path}\` yet. Every role inherits this session's route and effort. Run \`/setup-pstack\` to assign routes.`,
    ].join('\n')
  }
  const roles = config.routes
  const lines = ['## pstack role routes', '', `From \`${path}\`:`, '']
  let written = 0
  for (const role of ROLE_ORDER) {
    if (!(role in roles)) continue
    const text = formatRole(roles[role])
    if (text === undefined) continue
    lines.push(`- \`${role}\`: ${text}`)
    written += 1
  }
  if (written === 0) {
    lines.push('- No valid role entries. Every role inherits this session\'s route and effort.')
  }
  const budget = typeof config.budget === 'string' ? config.budget : undefined
  if (budget !== undefined) lines.push('', `Budget: ${budget}.`)
  lines.push('', 'Pass a role\'s `provider`, `model`, and `reasoning_effort` together on its `subagent` call. Omit all three for `inherit-parent`. Never pass a route this section does not list.')
  return lines.join('\n')
}
