/**
 * Refuse `enter_worktree` while another live session works in, or is entering,
 * the target checkout. DSH enters an existing worktree by name with no
 * ownership check, and a create registers the worktree before the creator's
 * directory moves, so two sessions can share one checkout and overwrite each
 * other. The target is resolved exactly as DSH's worktree service resolves
 * it, the caller's directory the way `workingDirectory.ensure` recovers it,
 * one owner covers a lead and its whole subagent lineage in both directions,
 * and a reservation per in-flight call covers the window between the guard
 * pass and the call's settlement.
 */

import { execFileSync } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const ENTER_TOOL = 'enter_worktree'
const DEFAULT_POOL = '.agents/worktrees'
const DEFAULT_GIT = 'git'

// DSH's local filesystem backend resolves through node:fs/promises realpath,
// which canonicalizes case; realpathSync does not, so use its native form.
const canonical = realpathSync.native

/** Canonical target → in-flight call id → the session that made the call. */
const reservations = new Map()

/** The Git executable DSH's worktree service runs, or `git` from PATH without the service. */
function gitCommand(services) {
  const configured = services?.worktrees?.config?.gitCommand
  return typeof configured === 'string' && configured !== '' ? configured : DEFAULT_GIT
}

function git(command, directory, ...args) {
  return execFileSync(command, ['-C', directory, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

/**
 * DSH's `expandHomePrefix`: a leading `~` or `~/` (`~\` on Windows) names the
 * home directory; `~user` and later `~` segments stay literal.
 */
function expandHomePrefix(requested) {
  if (requested === '~' || requested.startsWith('~/') || (process.platform === 'win32' && requested.startsWith('~\\'))) {
    return `${homedir()}${requested.slice(1)}`
  }
  return requested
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
 * Resolve `path` against `cwd` the way DSH's local filesystem backend does: a
 * leading `~` names the home directory, then the identity is the realpath, or
 * the nearest existing ancestor's realpath plus the missing segments. Case
 * and symlink aliases collapse to one path.
 */
function localResolve(path, cwd) {
  const display = resolve(cwd, expandHomePrefix(path))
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
function checkoutRoot(command, callerDirectory) {
  const output = git(command, callerDirectory, 'rev-parse', '--show-toplevel')
  return localResolve(output.replace(/\r?\n$/, ''), callerDirectory)
}

function poolPath(services, repositoryRoot) {
  const configured = services?.worktrees?.config?.directory
  const directory = typeof configured === 'string' && configured !== '' ? configured : DEFAULT_POOL
  return localResolve(directory, repositoryRoot)
}

/** Canonical paths of the repository's registered worktrees, NUL-separated like DSH's registration scan. */
function registeredWorktrees(command, repositoryRoot) {
  return git(command, repositoryRoot, 'worktree', 'list', '--porcelain', '-z')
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

/** A failed Git lookup throws, because DSH's lookup fails too. */
function enterTarget(execution, services, callerDirectory) {
  const command = gitCommand(services)
  const root = checkoutRoot(command, callerDirectory)
  const pool = poolPath(services, root)
  const target = localResolve(execution.arguments.name, pool)
  if (!contains(pool, target)) return undefined
  // Only an enter request can land in a checkout another session works in: a
  // create request that names one fails in DSH on the existing branch or path.
  return { target, registered: execution.arguments?.from === undefined && registeredWorktrees(command, root).includes(target) }
}

/**
 * The owner of a live session: itself, or the lead at the top of its subagent
 * lineage, the way DSH's own ancestry walk stops at an offline direct creator.
 */
function ownerOf(agent, byId) {
  let current = agent
  const seen = new Set([agent.id])
  while (current.session?.header?.origin === 'subagent') {
    const parent = current.session?.header?.parentSession
    if (typeof parent !== 'string' || seen.has(parent)) return current.id
    seen.add(parent)
    const record = byId.get(parent)
    if (record === undefined) return parent
    current = record
  }
  return current.id
}

function reserve(target, callId, agentId) {
  const calls = reservations.get(target)
  if (calls === undefined) reservations.set(target, new Map([[callId, agentId]]))
  else calls.set(callId, agentId)
}

/**
 * Drop the settled call's reservation. The pipeline emits `tools/result` for
 * every prepared call, including guard denials and pre-dispatch failures. The
 * target stays reserved while another call still holds it.
 * @param {{ callId?: string }} execution - the settled tool execution.
 */
export function releaseWorktreeReservation(execution) {
  const callId = execution?.callId
  if (typeof callId !== 'string') return
  for (const [target, calls] of reservations) {
    if (calls.delete(callId) && calls.size === 0) reservations.delete(target)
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
    resolved = enterTarget(execution, services, callerDirectory)
  } catch (error) {
    return `Worktree "${name}" cannot be resolved from ${callerDirectory}, so pstack cannot tell whether another live session holds it. ${error.message}`
  }
  if (resolved === undefined) return undefined
  const { target, registered } = resolved

  const live = services.agents.list()
  const byId = new Map(live.map(entry => [entry.id, entry]))
  const owner = ownerOf(caller, byId)
  if (registered) {
    for (const other of live) {
      if (!other || ownerOf(other, byId) === owner) continue
      const cwd = effectiveDirectory(other, services)
      if (cwd === undefined) continue
      if (contains(target, localResolve(cwd, callerDirectory))) {
        return `Worktree "${name}" at ${target} is occupied by live session ${other.id}. Choose a new worktree name.`
      }
    }
  }

  for (const agentId of reservations.get(target)?.values() ?? []) {
    const holder = byId.get(agentId)
    if (holder === undefined || ownerOf(holder, byId) !== owner) {
      return `Worktree "${name}" at ${target} is being entered by live session ${agentId}. Choose a new worktree name.`
    }
  }
  reserve(target, execution.callId, caller.id)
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
