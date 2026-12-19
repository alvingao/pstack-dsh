/**
 * Read and render pstack's role routes. `/setup-pstack` and the
 * Plugins → pstack Configure page own the JSON file; this module only reads
 * it and degrades to session-route inheritance.
 */

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ROLE_ORDER, activeRoutes, readConfig } from './models.js'

/** The role keys, in render order; re-exported from the format module. */
export { ROLE_ORDER }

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
 * the workspace file, then the user-wide file. Setup writes one of the latter
 * two, so a project can carry its own choices without a home-directory write.
 */
export function routesFile(cwd) {
  if (process.env.PSTACK_DSH_ROUTES) return process.env.PSTACK_DSH_ROUTES
  if (cwd !== undefined) {
    const workspace = workspaceRoutesFile(cwd)
    if (existsSync(workspace)) return workspace
  }
  return globalRoutesFile()
}

/** Read the role file as the normalized version-2 config; return `undefined` when absent or malformed. */
export function readRoutes(path = routesFile()) {
  const { exists, config } = readConfig(path)
  if (!exists || config === null) return undefined
  return config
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

/** The line that marks the rendered profile as this session's own choice. */
function chosenLine(activeProfile) {
  return typeof activeProfile === 'string'
    ? `Chosen for this session only. Other sessions use \`${activeProfile}\`.`
    : 'Chosen for this session only. Other sessions follow the file, which has no active profile.'
}

/** The line that reports a chosen profile the file no longer holds. */
function staleLine(sessionProfile) {
  return `This session chose \`${sessionProfile}\`, which this file no longer holds. It follows the file's active profile.`
}

/**
 * Render the role routes. A `sessionProfile` names the profile this one
 * session chose; it wins when the file holds it, and the note says so.
 */
export function renderRoutes(path = routesFile(), sessionProfile) {
  const config = readRoutes(path)
  if (config === undefined) {
    return [
      '## pstack role routes',
      '',
      `No readable \`${path}\` yet. Every role inherits this session's route and effort. Run \`/setup-pstack\` to assign routes.`,
    ].join('\n')
  }
  const chosen = sessionProfile !== undefined && Object.hasOwn(config.profiles, sessionProfile) ? sessionProfile : undefined
  const name = chosen ?? config.activeProfile
  const routes = activeRoutes(config, name)
  if (routes === undefined) {
    return [
      '## pstack role routes',
      '',
      `From \`${path}\`:`,
      'no profile is active, so no role routes apply. Every role inherits this session\'s route and effort.',
      ...(sessionProfile !== undefined ? [staleLine(sessionProfile)] : []),
      'Set an active profile on the **Plugins → pstack** Configure page or run `/setup-pstack`.',
    ].join('\n')
  }
  const profile = config.profiles[name]
  const lines = [
    '## pstack role routes',
    '',
    `From \`${path}\`:`,
    `Active profile: \`${name}\`.`,
    ...(chosen !== undefined ? [chosenLine(config.activeProfile)] : sessionProfile !== undefined ? [staleLine(sessionProfile)] : []),
    '',
  ]
  let written = 0
  for (const role of ROLE_ORDER) {
    if (!(role in routes)) continue
    const text = formatRole(routes[role])
    if (text === undefined) continue
    lines.push(`- \`${role}\`: ${text}`)
    written += 1
  }
  if (written === 0) {
    lines.push('- No valid role entries. Every role inherits this session\'s route and effort.')
  }
  const budget = typeof profile?.budget === 'string' ? profile.budget : undefined
  if (budget !== undefined) lines.push('', `Budget: ${budget}.`)
  lines.push('', 'Pass a role\'s `provider`, `model`, and `reasoning_effort` together on its `subagent` call. Omit all three for `inherit-parent`. Never pass a route this section does not list.')
  return lines.join('\n')
}
