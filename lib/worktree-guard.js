/**
 * Refuse `enter_worktree` while another live session works in the target
 * checkout. DSH enters an existing worktree by name with no ownership check,
 * so two sessions can share one checkout and overwrite each other.
 */

import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const ENTER_TOOL = 'enter_worktree'

function canonical(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function contains(parent, child) {
  const path = relative(canonical(parent), canonical(child))
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

function worktreePaths(cwd) {
  return execFileSync('git', ['-C', cwd, 'worktree', 'list', '--porcelain'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .split('\n')
    .filter(line => line.startsWith('worktree '))
    .map(line => canonical(line.slice('worktree '.length)))
}

function checkoutRoot(paths, directory) {
  let root
  for (const path of paths) {
    if (!contains(path, directory)) continue
    if (root === undefined || path.length > root.length) root = path
  }
  return root
}

function namedWorktrees(paths, root, name) {
  const wanted = name.split('/')
  return paths.filter(path => {
    if (path === root || !contains(root, path)) return false
    const segments = relative(root, path).split(sep)
    if (segments.length <= wanted.length) return false
    return wanted.every((segment, index) => segments[segments.length - wanted.length + index] === segment)
  })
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

export function worktreeEntryDenial(execution, { agents, workingDirectory } = {}) {
  if (execution?.name !== ENTER_TOOL) return undefined
  const caller = execution.agent
  if (!caller || typeof caller.id !== 'string') return undefined
  const name = execution.arguments?.name
  if (typeof name !== 'string' || name === '' || execution.arguments?.from !== undefined) return undefined
  if (typeof agents?.list !== 'function' || typeof workingDirectory?.get !== 'function') return undefined
  const callerDirectory = workingDirectory.get(caller.session)
  if (typeof callerDirectory !== 'string' || callerDirectory === '') return undefined

  let paths
  try {
    paths = worktreePaths(callerDirectory)
  } catch {
    return undefined
  }
  const root = checkoutRoot(paths, callerDirectory)
  if (root === undefined) return undefined
  const targets = namedWorktrees(paths, root, name)
  if (targets.length === 0) return undefined

  const live = agents.list()
  const byId = new Map(live.map(entry => [entry.id, entry]))
  for (const other of live) {
    if (!other || other.id === caller.id) continue
    if (ownSubagent(other, caller, byId)) continue
    const cwd = workingDirectory.get(other.session)
    if (typeof cwd !== 'string' || cwd === '') continue
    const target = targets.find(path => contains(path, cwd))
    if (target === undefined) continue
    return `Worktree "${name}" at ${target} is occupied by live session ${other.id}. Choose a new worktree name.`
  }
  return undefined
}

export function installWorktreeGuard(ctx) {
  ctx.inject(['tools'], scoped => {
    if (typeof scoped.tools?.guard !== 'function') return
    scoped.tools.guard(execution => worktreeEntryDenial(execution, {
      agents: ctx.get('agents'),
      workingDirectory: ctx.get('workingDirectory'),
    }))
  })
}
