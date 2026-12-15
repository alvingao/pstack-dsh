/**
 * Refuse `enter_worktree` while another live session works in, or is entering,
 * the target checkout. DSH enters an existing worktree by name with no
 * ownership check, and a create registers the worktree before the creator's
 * directory moves, so two sessions can share one checkout and overwrite each
 * other. The target is resolved exactly as DSH's worktree service resolves
 * it, the caller's directory the way `workingDirectory.ensure` recovers it,
 * and an in-process reservation covers the window between the guard pass and
 * the call's settlement.
 */

import { execFileSync } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const ENTER_TOOL = 'enter_worktree'
const DEFAULT_POOL = '.agents/worktrees'

// DSH's local filesystem backend resolves through node:fs/promises realpath,
// which canonicalizes case; realpathSync does not, so use its native form.
const canonical = realpathSync.native

const reservations = new Map()

function git(directory, ...args) {
  return execFileSync('git', ['-C', directory, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

function contains(parent, child) {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

/** Reject the names DSH's worktree service refuses before it resolves anything. */
function relativeName(value) {
  return !value.includes('\\') && !value.includes(':')
    && value.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/**
 * Resolve `path` against `cwd` the way DSH's local filesystem backend does:
 * the identity is the realpath, or the nearest existing ancestor's realpath
 * plus the missing segments. Case and symlink aliases collapse to one path.
 */
function localResolve(path, cwd) {
  const display = resolve(cwd, path)
  try {
    return canonical(display)
  } catch {}
  const missing = [basename(display)]
  for (let ancestor = dirname(display); ;) {
    try {
      return join(canonical(ancestor), ...missing)
    } catch {
      if (dirname(ancestor) === ancestor) return display
      missing.unshift(basename(ancestor))
      ancestor = dirname(ancestor)
    }
  }
}

/** The canonical checkout root DSH enters from, read from the caller's directory. */
function checkoutRoot(callerDirectory) {
  const output = git(callerDirectory, 'rev-parse', '--show-toplevel')
  return localResolve(output.replace(/\r?\n$/, ''), callerDirectory)
}

function poolPath(services, repositoryRoot) {
  const configured = services?.worktrees?.config?.directory
  const directory = typeof configured === 'string' && configured !== '' ? configured : DEFAULT_POOL
  return localResolve(directory, repositoryRoot)
}

/** Canonical paths of the repository's registered worktrees, NUL-separated like DSH's registration scan. */
function registeredWorktrees(repositoryRoot) {
  return git(repositoryRoot, 'worktree', 'list', '--porcelain', '-z')
    .split('\0')
    .filter(field => field.startsWith('worktree '))
    .map(field => localResolve(field.slice('worktree '.length), repositoryRoot))
}

/** Whether the path names an existing directory, as DSH's working-directory validation sees it. */
function existingDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * The directory DSH's `enter_worktree` acts from: the recorded directory when
 * it still exists, otherwise the session's original project, the way
 * `workingDirectory.ensure` recovers a removed directory.
 */
function effectiveDirectory(agent, services) {
  const recorded = services.workingDirectory.get(agent.session)
  if (typeof recorded !== 'string' || recorded === '') return undefined
  if (existingDirectory(recorded)) return recorded
  const original = agent.session?.header?.cwd ?? services.workingDirectory.defaultDirectory
  return typeof original === 'string' && existingDirectory(original) ? original : undefined
}

/**
 * Resolve the checkout root and the canonical target DSH will enter or create,
 * or undefined when the name selects no path inside the pool.
 */
function enterTarget(name, services, callerDirectory) {
  const root = checkoutRoot(callerDirectory)
  const pool = poolPath(services, root)
  const target = localResolve(name, pool)
  return contains(pool, target) ? { root, target } : undefined
}

/** Whether the target is a registered worktree. A failed scan counts as unregistered. */
function registered(repositoryRoot, target) {
  try {
    return registeredWorktrees(repositoryRoot).includes(target)
  } catch {
    return false
  }
}

function ownSubagent(agent, caller, byId) {
  if (agent.session.header.origin !== 'subagent') return false
  let parent = agent.session.header.parentSession
  const seen = new Set()
  while (typeof parent === 'string' && !seen.has(parent)) {
    if (parent === caller.id) return true
    seen.add(parent)
    parent = byId.get(parent)?.session.header.parentSession
  }
  return false
}

/**
 * Drop the reservation of the settled call. The pipeline emits `tools/result`
 * for every prepared call, including guard denials and pre-dispatch failures.
 * @param {{ callId?: string }} execution - the settled tool execution.
 */
export function releaseWorktreeReservation(execution) {
  const callId = execution?.callId
  if (typeof callId !== 'string') return
  for (const [target, reservation] of reservations) {
    if (reservation.callId === callId) reservations.delete(target)
  }
}

export function worktreeEntryDenial(execution, services = {}) {
  if (execution?.name !== ENTER_TOOL) return undefined
  const caller = execution.agent
  if (!caller || typeof caller.id !== 'string') return undefined
  const name = execution.arguments?.name
  if (typeof name !== 'string' || name === '' || !relativeName(name)) return undefined
  if (typeof services?.agents?.list !== 'function' || typeof services?.workingDirectory?.get !== 'function') return undefined
  const callerDirectory = effectiveDirectory(caller, services)
  if (callerDirectory === undefined) return undefined

  let resolved
  try {
    resolved = enterTarget(name, services, callerDirectory)
  } catch {
    return undefined
  }
  if (resolved === undefined) return undefined
  const { root, target } = resolved

  const live = services.agents.list()
  const byId = new Map(live.map(entry => [entry.id, entry]))
  // Only an enter request can land in a checkout another session works in: a
  // create request that names one fails in DSH on the existing branch or path.
  if (execution.arguments?.from === undefined && registered(root, target)) {
    for (const other of live) {
      if (!other || other.id === caller.id) continue
      if (ownSubagent(other, caller, byId)) continue
      const cwd = effectiveDirectory(other, services)
      if (cwd === undefined) continue
      if (contains(target, localResolve(cwd, callerDirectory))) {
        return `Worktree "${name}" at ${target} is occupied by live session ${other.id}. Choose a new worktree name.`
      }
    }
  }

  const reservation = reservations.get(target)
  if (reservation !== undefined && reservation.agentId !== caller.id) {
    const holder = byId.get(reservation.agentId)
    if (holder === undefined || !ownSubagent(holder, caller, byId)) {
      return `Worktree "${name}" at ${target} is being entered by live session ${reservation.agentId}. Choose a new worktree name.`
    }
  }
  if (reservation === undefined) {
    reservations.set(target, { callId: execution.callId, agentId: caller.id })
  }
  return undefined
}

export function installWorktreeGuard(ctx) {
  ctx.inject(['tools'], scoped => {
    if (typeof scoped.tools?.guard !== 'function') return
    scoped.tools.guard(execution => worktreeEntryDenial(execution, {
      agents: ctx.get('agents'),
      workingDirectory: ctx.get('workingDirectory'),
      worktrees: ctx.get('worktrees'),
    }))
    scoped.on('tools/result', execution => releaseWorktreeReservation(execution))
    scoped.effect(() => () => reservations.clear())
  })
}
