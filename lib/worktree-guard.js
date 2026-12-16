import { execFileSync } from 'node:child_process'
import { realpathSync, readlinkSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const ENTER_TOOL = 'enter_worktree'
const DEFAULT_POOL = '.agents/worktrees'
const DEFAULT_GIT = 'git'
const GIT_SELECTOR_VARIABLES = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE',
  'GIT_REPLACE_REF_BASE', 'GIT_ATTR_SOURCE',
]

// DSH's local filesystem backend resolves through node:fs/promises realpath,
// which canonicalizes case; realpathSync does not, so use its native form.
const canonical = realpathSync.native

const reservations = new Map()

function gitCommand(services) {
  const configured = services?.worktrees?.config?.gitCommand
  return typeof configured === 'string' && configured !== '' ? configured : DEFAULT_GIT
}

function git(command, directory, ...args) {
  const env = { ...process.env }
  for (const variable of GIT_SELECTOR_VARIABLES) delete env[variable]
  return execFileSync(command, ['-C', directory, ...args], {
    encoding: 'utf8',
    maxBuffer: Infinity,
    stdio: ['ignore', 'pipe', 'ignore'],
    env,
  })
}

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

function relativeName(value) {
  return !value.includes('\\') && !value.includes(':')
    && value.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

function canonicalThroughDanglingLinks(display) {
  const followed = new Set()
  for (;;) {
    try {
      return canonical(display)
    } catch {}
    let link
    try {
      link = readlinkSync(display)
    } catch {
      return display
    }
    if (followed.has(display)) return display
    followed.add(display)
    display = resolve(dirname(display), link)
  }
}

function foldMissingCase(resolved, missing) {
  return caseFolded(resolved) ? missing.map(segment => segment.toLowerCase()) : missing
}

function localResolve(path, cwd) {
  const display = canonicalThroughDanglingLinks(resolve(cwd, expandHomePrefix(path)))
  const missing = [basename(display)]
  for (let ancestor = dirname(display); ;) {
    try {
      const resolved = canonical(ancestor)
      return join(resolved, ...foldMissingCase(resolved, missing))
    } catch {
      if (dirname(ancestor) === ancestor) return display
      missing.unshift(basename(ancestor))
      ancestor = dirname(ancestor)
    }
  }
}

function caseVariant(segment) {
  return segment.toLowerCase() === segment ? segment.toUpperCase() : segment.toLowerCase()
}

function caseFolded(path) {
  let resolved
  try {
    resolved = canonical(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? false : caseFolded(parent)
  }
  const segments = resolved.split(sep)
  for (let index = segments.length - 1; index > 0; index -= 1) {
    const variant = caseVariant(segments[index])
    if (variant === segments[index]) continue
    const probe = [...segments.slice(0, index), variant, ...segments.slice(index + 1)].join(sep)
    try {
      return canonical(probe) === resolved
    } catch {
      return false
    }
  }
  return false
}

function reservationKey(target) {
  return caseFolded(target) ? target.toLowerCase() : target
}

function checkoutRoot(command, callerDirectory) {
  const output = git(command, callerDirectory, 'rev-parse', '--show-toplevel')
  return localResolve(output.replace(/\r?\n$/, ''), callerDirectory)
}

function poolPath(services, repositoryRoot) {
  const configured = services?.worktrees?.config?.directory
  const directory = typeof configured === 'string' && configured !== '' ? configured : DEFAULT_POOL
  return localResolve(directory, repositoryRoot)
}

function registeredWorktrees(command, repositoryRoot) {
  return git(command, repositoryRoot, 'worktree', 'list', '--porcelain', '-z')
    .split('\0')
    .filter(field => field.startsWith('worktree '))
    .map(field => localResolve(field.slice('worktree '.length), repositoryRoot))
}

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
 * Every directory a live session can work from once an unregistered target is
 * created: the recorded directory the create can bring back, and the one
 * `workingDirectory.ensure` recovers it to.
 */
function workingDirectories(agent, services) {
  const recorded = services.workingDirectory.get(agent.session)
  const directories = typeof recorded === 'string' && recorded !== '' ? [recorded] : []
  const effective = effectiveDirectory(agent, services)
  if (effective !== undefined && !directories.includes(effective)) directories.push(effective)
  return directories
}

function enterTarget(execution, services, callerDirectory) {
  const command = gitCommand(services)
  const root = checkoutRoot(command, callerDirectory)
  const pool = poolPath(services, root)
  const target = localResolve(execution.arguments.name, pool)
  if (!contains(pool, target)) return undefined
  return { target, registered: registeredWorktrees(command, root).includes(target) }
}

function ownerOf(agent, byId, services) {
  if (typeof services?.subagents?.rootOf === 'function') {
    try {
      const root = services.subagents.rootOf(agent)
      if (root !== null && typeof root === 'object' && typeof root.id === 'string') return root.id
    } catch {}
  }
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
  const key = reservationKey(target)
  let calls = reservations.get(key)
  if (calls === undefined) {
    calls = new Map()
    reservations.set(key, calls)
  }
  let callIds = calls.get(agentId)
  if (callIds === undefined) {
    callIds = new Set()
    calls.set(agentId, callIds)
  }
  callIds.add(callId)
}

/**
 * Drop the settled call's reservation. The pipeline emits `tools/result` for
 * every prepared call, including guard denials and pre-dispatch failures, and
 * only the session that made the call releases it. The target stays reserved
 * while another call still holds it.
 * @param {{ callId?: string, agent?: { id?: string } }} execution - the settled tool execution.
 */
export function releaseWorktreeReservation(execution) {
  const callId = execution?.callId
  const agentId = execution?.agent?.id
  if (typeof callId !== 'string' || typeof agentId !== 'string') return
  for (const [key, calls] of reservations) {
    const callIds = calls.get(agentId)
    if (callIds === undefined) continue
    callIds.delete(callId)
    if (callIds.size === 0) calls.delete(agentId)
    if (calls.size === 0) reservations.delete(key)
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
  const owner = ownerOf(caller, byId, services)
  // A create that names a registered worktree fails in DSH on the existing
  // branch or path, so it cannot land in a checkout another session works in.
  if (execution.arguments?.from === undefined || !registered) {
    for (const other of live) {
      if (!other || ownerOf(other, byId, services) === owner) continue
      const directories = registered ? [effectiveDirectory(other, services)] : workingDirectories(other, services)
      for (const cwd of directories) {
        if (cwd !== undefined && contains(target, localResolve(cwd, callerDirectory))) {
          return `Worktree "${name}" at ${target} is occupied by live session ${other.id}. Choose a new worktree name.`
        }
      }
    }
  }

  for (const agentId of reservations.get(reservationKey(target))?.keys() ?? []) {
    const holder = byId.get(agentId)
    if (holder === undefined || ownerOf(holder, byId, services) !== owner) {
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
      subagents: ctx.get('subagents'),
    }))
    scoped.on('tools/result', execution => releaseWorktreeReservation(execution))
    scoped.effect(() => () => reservations.clear())
  })
}
