/**
 * Refuse `enter_worktree` while another live session works in, or is entering,
 * the target checkout. DSH enters an existing worktree by name with no
 * ownership check, so two sessions can share one checkout and overwrite each
 * other. The target is resolved exactly as DSH's worktree service resolves
 * it, and an in-process reservation covers the window between the guard pass
 * and the call's settlement.
 */

import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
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

/**
 * Resolve the one checkout DSH will enter, or undefined when the name selects
 * nothing enterable: the target must stay inside the pool and be registered.
 */
function enterTarget(name, services, callerDirectory) {
  const root = checkoutRoot(callerDirectory)
  const pool = poolPath(services, root)
  const target = localResolve(name, pool)
  if (!contains(pool, target)) return undefined
  return registeredWorktrees(root).includes(target) ? target : undefined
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
  if (execution.arguments?.from !== undefined) return undefined
  if (typeof services?.agents?.list !== 'function' || typeof services?.workingDirectory?.get !== 'function') return undefined
  const callerDirectory = services.workingDirectory.get(caller.session)
  if (typeof callerDirectory !== 'string' || callerDirectory === '') return undefined

  let target
  try {
    target = enterTarget(name, services, callerDirectory)
  } catch {
    return undefined
  }
  if (target === undefined) return undefined

  const live = services.agents.list()
  const byId = new Map(live.map(entry => [entry.id, entry]))
  for (const other of live) {
    if (!other || other.id === caller.id) continue
    if (ownSubagent(other, caller, byId)) continue
    const cwd = services.workingDirectory.get(other.session)
    if (typeof cwd !== 'string' || cwd === '') continue
    if (contains(target, localResolve(cwd, callerDirectory))) {
      return `Worktree "${name}" at ${target} is occupied by live session ${other.id}. Choose a new worktree name.`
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
