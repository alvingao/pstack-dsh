import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import test from 'node:test'
import { releaseWorktreeReservation, worktreeEntryDenial } from '../lib/worktree-guard.js'

const DEFAULT_POOL = '.agents/worktrees'
const gitIdentity = ['-c', 'user.name=pstack-parity', '-c', 'user.email=pstack-parity@example.com', '-c', 'commit.gpgsign=false']

function git(repo, ...args) {
  execFileSync('git', ['-C', repo, ...gitIdentity, ...args], {
    stdio: 'ignore',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  })
}

function tempDir(t, prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function repository(t, prefix, { root = 'main', worktrees = [] } = {}) {
  const base = tempDir(t, prefix)
  const main = join(base, root)
  mkdirSync(main, { recursive: true })
  git(main, 'init', '-b', 'main')
  writeFileSync(join(main, 'seed.txt'), 'seed\n')
  git(main, 'add', '.')
  git(main, 'commit', '-m', 'seed')
  const pool = new Map()
  for (const [branch, directory] of worktrees) {
    const target = isAbsolute(directory) ? directory : join(main, directory)
    git(main, 'worktree', 'add', target, '-b', branch)
    pool.set(branch, target)
  }
  return { main, pool }
}

function runtime(entries, { repository: repositoryRoot, worktrees, roots } = {}) {
  const defaultDirectory = repositoryRoot
  const directories = new Map()
  const agents = entries.map(entry => {
    const session = { id: entry.id, header: { id: entry.id, cwd: entry.cwd, ...entry.header } }
    directories.set(session, entry.directory ?? entry.cwd)
    return { id: entry.id, session }
  })
  const byId = new Map(agents.map(agent => [agent.id, agent]))
  const services = {
    agents: { list: () => agents },
    workingDirectory: {
      get: session => directories.get(session) ?? defaultDirectory,
      defaultDirectory,
    },
    worktrees: { config: worktrees ?? { directory: DEFAULT_POOL, gitCommand: 'git' } },
  }
  if (roots !== undefined) {
    services.subagents = {
      rootOf(agent) {
        const root = byId.get(roots[agent.id])
        if (root === undefined) throw new Error('agent has no active runtime owner')
        return root
      },
    }
  }
  return { agents: byId, services }
}

function enter(agent, name, { from, callId } = {}) {
  return {
    ...(callId === undefined ? {} : { callId }),
    name: 'enter_worktree',
    arguments: { name, ...(from === undefined ? {} : { from }) },
    agent,
  }
}

function refuse(denial, name, holder) {
  assert.ok(typeof denial === 'string' && denial.length > 0, `expected a refusal for "${name}", got ${JSON.stringify(denial)}`)
  assert.ok(denial.includes(`"${name}"`), `refusal "${denial}" names the requested worktree`)
  assert.ok(denial.includes(holder), `refusal "${denial}" names session ${holder}`)
}

function allow(denial) {
  assert.equal(denial, undefined)
}

function withEnv(overrides, fn) {
  const saved = new Map()
  for (const [name, value] of Object.entries(overrides)) saved.set(name, process.env[name])
  try {
    for (const [name, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    return fn()
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

function gitExecutable() {
  const names = process.platform === 'win32' ? ['git.exe', 'git'] : ['git']
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (directory === '') continue
    for (const name of names) {
      const candidate = join(directory, name)
      try {
        if (!statSync(candidate).isFile()) continue
        accessSync(candidate, constants.X_OK)
        return realpathSync(candidate)
      } catch {}
    }
  }
  throw new Error('the parity matrix needs an executable git on PATH')
}

function foldsCase(worktree, alias) {
  try {
    return realpathSync.native(alias) === realpathSync.native(worktree)
  } catch {
    return false
  }
}

test('~ expansion - refuses an occupied worktree in a pool directory configured under ~', t => {
  const home = tempDir(t, 'pstack-parity-home-')
  const { main, pool } = repository(t, 'pstack-parity-tilde-pool-', {
    worktrees: [['one', join(home, 'parity-pool', 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main, worktrees: { directory: '~/parity-pool', gitCommand: 'git' } })
  const denial = withEnv({ HOME: home }, () => worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
  refuse(denial, 'one', 'holder')
})

test('~ expansion - treats a requested name of ~ as the home directory, not a pool path', t => {
  const home = tempDir(t, 'pstack-parity-home-')
  const { main, pool } = repository(t, 'pstack-parity-tilde-name-', {
    worktrees: [['tilde-name', join(DEFAULT_POOL, '~')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('tilde-name') },
  ], { repository: main })
  const denial = withEnv({ HOME: home }, () => worktreeEntryDenial(enter(agents.get('caller'), '~'), services))
  assert.equal(denial, undefined, 'DSH expands ~ to the home directory outside the pool, so its enter fails with WORKTREE_NOT_FOUND')
})

test('nested names - allows a flat name while a nested worktree of the same trailing name is occupied', t => {
  const { main, pool } = repository(t, 'pstack-parity-nested-flat-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')], ['team/one', join(DEFAULT_POOL, 'team', 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('team/one') },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
})

test('nested names - allows a nested name while a flat worktree of the same name is occupied', t => {
  const { main, pool } = repository(t, 'pstack-parity-nested-deep-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')], ['team/one', join(DEFAULT_POOL, 'team', 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('caller'), 'team/one'), services))
})

test('nested names - refuses a nested name held by an independent session', t => {
  const { main, pool } = repository(t, 'pstack-parity-nested-held-', {
    worktrees: [['team/one', join(DEFAULT_POOL, 'team', 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('team/one') },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'team/one'), services), 'team/one', 'holder')
})

test('case aliases - refuses a case-alias name that resolves to an occupied worktree', t => {
  const { main, pool } = repository(t, 'pstack-parity-case-name-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const alias = join(main, DEFAULT_POOL, 'ONE')
  if (!foldsCase(pool.get('one'), alias)) {
    t.skip('the filesystem is case-sensitive, so DSH itself rejects the alias')
    return
  }
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'ONE'), services), 'ONE', 'holder')
})

test('case aliases - refuses a name whose case-variant spelling is occupied', t => {
  const { main, pool } = repository(t, 'pstack-parity-case-holder-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const alias = join(main, DEFAULT_POOL, 'ONE')
  if (!foldsCase(pool.get('one'), alias)) {
    t.skip('the filesystem is case-sensitive, so the variant spelling names no directory')
    return
  }
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: alias },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services), 'one', 'holder')
})

test('symlink aliases - refuses a symlink-alias name that resolves to an occupied worktree', t => {
  const { main, pool } = repository(t, 'pstack-parity-link-name-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  symlinkSync('one', join(main, DEFAULT_POOL, 'alias'))
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'alias'), services), 'alias', 'holder')
})

test('symlink aliases - refuses while the holder works through a symlink into the target', t => {
  const { main, pool } = repository(t, 'pstack-parity-link-holder-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const link = join(dirname(main), 'into-one')
  symlinkSync(pool.get('one'), link)
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: link },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services), 'one', 'holder')
})

test('newline path - refuses an occupied worktree in a repository whose path contains a newline', t => {
  const { main, pool } = repository(t, 'pstack-parity-newline-', {
    root: 'main\nrepo',
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services), 'one', 'holder')
})

test('git command - refuses an occupied worktree through the configured command when PATH lacks git', t => {
  const { main, pool } = repository(t, 'pstack-parity-git-command-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main, worktrees: { directory: DEFAULT_POOL, gitCommand: gitExecutable() } })
  const emptyPath = tempDir(t, 'pstack-parity-empty-path-')
  const denial = withEnv({ PATH: emptyPath }, () => worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
  refuse(denial, 'one', 'holder')
})

test('git command - refuses an occupied worktree when resolution fails', t => {
  const { main, pool } = repository(t, 'pstack-parity-resolution-failure-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const broken = join(tempDir(t, 'pstack-parity-broken-git-'), 'no-such-git')
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main, worktrees: { directory: DEFAULT_POOL, gitCommand: broken } })
  const emptyPath = tempDir(t, 'pstack-parity-empty-path-')
  const denial = withEnv({ PATH: emptyPath }, () => worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
  assert.ok(typeof denial === 'string' && denial.length > 0,
    `resolution failure must not allow an occupied target, got ${JSON.stringify(denial)}`)
})

test('stale caller directory - recovers to session header cwd and refuses an occupied target', t => {
  const { main, pool } = repository(t, 'pstack-parity-stale-caller-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')], ['two', join(DEFAULT_POOL, 'two')]],
  })
  const gone = join(pool.get('two'), 'removed')
  mkdirSync(gone)
  rmSync(gone, { recursive: true, force: true })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main, directory: gone },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services), 'one', 'holder')
  allow(worktreeEntryDenial(enter(agents.get('caller'), 'two'), services))
})

test('stale caller directory - counts a session recovered into the target as occupying it', t => {
  const { main, pool } = repository(t, 'pstack-parity-stale-target-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const gone = join(pool.get('one'), 'removed')
  mkdirSync(gone)
  rmSync(gone, { recursive: true, force: true })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'reopened', cwd: main, directory: gone, header: { cwd: pool.get('one') } },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services), 'one', 'reopened')
})

test('stale caller directory - allows a free target while a stale session recovers to the repository root', t => {
  const { main, pool } = repository(t, 'pstack-parity-stale-root-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const gone = join(pool.get('one'), 'removed')
  mkdirSync(gone)
  rmSync(gone, { recursive: true, force: true })
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
    { id: 'stale', cwd: main, directory: gone },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
})

test('create window - reserves an unregistered name-only target until the call settles', t => {
  const { main } = repository(t, 'pstack-parity-create-name-')
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'shared', { callId: 'call-a' }), services))
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b' }), services), 'shared', 'lead-a')
  releaseWorktreeReservation({ callId: 'call-a', agent: agents.get('lead-a') })
  allow(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b2' }), services))
})

test('create window - reserves a from create request until the call settles', t => {
  const { main } = repository(t, 'pstack-parity-create-from-')
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'shared', { from: 'HEAD', callId: 'call-a' }), services))
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b' }), services), 'shared', 'lead-a')
  releaseWorktreeReservation({ callId: 'call-a', agent: agents.get('lead-a') })
  allow(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b2' }), services))
})

test('create window - refuses a second lead after the create registered the worktree', t => {
  const { main } = repository(t, 'pstack-parity-create-registered-')
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'shared', { callId: 'call-a' }), services))
  git(main, 'worktree', 'add', join(main, DEFAULT_POOL, 'shared'), '-b', 'shared')
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b' }), services), 'shared', 'lead-a')
})

test('owner boundary - allows a subagent to enter while its own lead holds the checkout', t => {
  const { main, pool } = repository(t, 'pstack-parity-owner-lead-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: pool.get('one') },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('worker'), 'one'), services))
})

test('owner boundary - allows sibling subagents of one lead to share the target', t => {
  const { main, pool } = repository(t, 'pstack-parity-owner-siblings-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'w1', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'w2', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('w2'), 'one'), services))
})

test('owner boundary - allows the lead to enter while its own subagent lineage holds the checkout', t => {
  const { main, pool } = repository(t, 'pstack-parity-owner-lineage-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'mid', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'worker', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'mid' } },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead'), 'one'), services))
})

test('owner boundary - allows a nested subagent to enter while its own ancestor holds the checkout', t => {
  const { main, pool } = repository(t, 'pstack-parity-owner-ancestor-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'mid', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'mid' } },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('worker'), 'one'), services))
})

test('owner boundary - refuses an independent session while another lead\'s subagent holds the checkout', t => {
  const { main, pool } = repository(t, 'pstack-parity-owner-independent-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'other', cwd: main },
  ], { repository: main })
  refuse(worktreeEntryDenial(enter(agents.get('other'), 'one'), services), 'one', 'worker')
})

test('same-owner concurrency - refuses an independent lead while a first lead call is in flight', t => {
  const { main } = repository(t, 'pstack-parity-race-independent-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'one', { callId: 'call-a' }), services))
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'one', { callId: 'call-b' }), services), 'one', 'lead-a')
})

test('same-owner concurrency - keeps every in-flight same-owner call reserved', t => {
  const { main } = repository(t, 'pstack-parity-race-per-call-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'other', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('worker'), 'one', { callId: 'call-w' }), services))
  allow(worktreeEntryDenial(enter(agents.get('lead'), 'one', { callId: 'call-l' }), services))
  releaseWorktreeReservation({ callId: 'call-w', agent: agents.get('worker') })
  refuse(worktreeEntryDenial(enter(agents.get('other'), 'one', { callId: 'call-o' }), services), 'one', 'lead')
})

test('same-owner concurrency - allows an independent session after every same-owner call settles', t => {
  const { main } = repository(t, 'pstack-parity-race-settled-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'other', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('worker'), 'one', { callId: 'call-w' }), services))
  allow(worktreeEntryDenial(enter(agents.get('lead'), 'one', { callId: 'call-l' }), services))
  releaseWorktreeReservation({ callId: 'call-w', agent: agents.get('worker') })
  releaseWorktreeReservation({ callId: 'call-l', agent: agents.get('lead') })
  allow(worktreeEntryDenial(enter(agents.get('other'), 'one', { callId: 'call-o' }), services))
})

test('same-owner concurrency - allows a subagent to enter while its own lead holds the reservation', t => {
  const { main } = repository(t, 'pstack-parity-race-subagent-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead'), 'one', { callId: 'call-l' }), services))
  allow(worktreeEntryDenial(enter(agents.get('worker'), 'one', { callId: 'call-w' }), services))
})

test('call id - ignores another session result that repeats the call id', t => {
  const { main } = repository(t, 'pstack-parity-callid-')
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
    { id: 'lead-c', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'shared', { callId: 'call_0' }), services))
  releaseWorktreeReservation({ callId: 'call_0', name: 'read', agent: agents.get('lead-b') })
  git(main, 'worktree', 'add', join(main, DEFAULT_POOL, 'shared'), '-b', 'shared')
  refuse(worktreeEntryDenial(enter(agents.get('lead-c'), 'shared', { callId: 'call_1' }), services), 'shared', 'lead-a')
})

test('call id - ignores the release of a refused call from another session', t => {
  const { main } = repository(t, 'pstack-parity-callid-denied-')
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'shared', { callId: 'call_0' }), services))
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call_0' }), services), 'shared', 'lead-a')
  releaseWorktreeReservation({ callId: 'call_0', name: 'enter_worktree', agent: agents.get('lead-b') })
  git(main, 'worktree', 'add', join(main, DEFAULT_POOL, 'shared'), '-b', 'shared')
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call_1' }), services), 'shared', 'lead-a')
})

test('call id - keeps the reservation when a result has no session', t => {
  const { main } = repository(t, 'pstack-parity-callid-collision-')
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'one', { callId: 'call-0' }), services))
  releaseWorktreeReservation({ callId: 'call-0' })
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'one', { callId: 'call-0' }), services), 'one', 'lead-a')
})

test('stale holder - refuses a create at the recorded directory of a live session', t => {
  const { main, pool } = repository(t, 'pstack-parity-stale-recreate-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'holder', cwd: main, directory: pool.get('one') },
    { id: 'caller', cwd: main },
  ], { repository: main })
  git(main, 'worktree', 'remove', pool.get('one'))
  git(main, 'branch', '-D', 'one')
  refuse(worktreeEntryDenial(enter(agents.get('caller'), 'one', { callId: 'call-a' }), services), 'one', 'holder')
})

test('create aliases - merges a case-alias name into the reservation of an uncreated target', t => {
  const { main } = repository(t, 'pstack-parity-case-alias-create-')
  if (!foldsCase(main, join(dirname(main), 'MAIN'))) {
    t.skip('the filesystem is case-sensitive, so the two spellings name different targets')
    return
  }
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
    { id: 'lead-c', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'Shared', { callId: 'call-a' }), services))
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b' }), services), 'shared', 'lead-a')
  refuse(worktreeEntryDenial(enter(agents.get('lead-c'), 'Shared', { callId: 'call-c' }), services), 'Shared', 'lead-a')
  git(main, 'worktree', 'add', join(main, DEFAULT_POOL, 'Shared'), '-b', 'Shared')
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'shared', { callId: 'call-b2' }), services), 'shared', 'lead-a')
})

test('create aliases - merges a dangling symlink alias into the reservation of an uncreated target', t => {
  const { main } = repository(t, 'pstack-parity-symlink-alias-create-')
  const pool = join(main, DEFAULT_POOL)
  mkdirSync(pool, { recursive: true })
  symlinkSync('one', join(pool, 'alias'))
  const { agents, services } = runtime([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ], { repository: main })
  allow(worktreeEntryDenial(enter(agents.get('lead-a'), 'one', { callId: 'a' }), services))
  refuse(worktreeEntryDenial(enter(agents.get('lead-b'), 'alias', { callId: 'b' }), services), 'alias', 'lead-a')
})

test('owner boundary - allows the lead to enter while a live descendant through an offline intermediate holds the checkout', t => {
  const { main, pool } = repository(t, 'pstack-parity-live-tree-occupancy-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'mid' } },
  ], { repository: main, roots: { lead: 'lead', worker: 'lead' } })
  allow(worktreeEntryDenial(enter(agents.get('lead'), 'one'), services))
})

test('owner boundary - allows a live descendant through an offline intermediate to enter while its lead holds the reservation', t => {
  const { main } = repository(t, 'pstack-parity-live-tree-reservation-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'mid' } },
  ], { repository: main, roots: { lead: 'lead', worker: 'lead' } })
  allow(worktreeEntryDenial(enter(agents.get('lead'), 'one', { callId: 'call-l' }), services))
  allow(worktreeEntryDenial(enter(agents.get('worker'), 'one', { callId: 'call-w' }), services))
})

test('owner boundary - refuses an independent session while a live descendant through an offline intermediate holds the checkout', t => {
  const { main, pool } = repository(t, 'pstack-parity-live-tree-independent-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'mid' } },
    { id: 'other', cwd: main },
  ], { repository: main, roots: { lead: 'lead', worker: 'lead', other: 'other' } })
  refuse(worktreeEntryDenial(enter(agents.get('other'), 'one'), services), 'one', 'worker')
})

test('owner boundary - falls back to the header lineage when the live tree has no root', t => {
  const { main, pool } = repository(t, 'pstack-parity-live-tree-fallback-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const { agents, services } = runtime([
    { id: 'w1', cwd: pool.get('one'), header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'w2', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
  ], { repository: main, roots: { w1: 'lead', w2: 'lead' } })
  allow(worktreeEntryDenial(enter(agents.get('w2'), 'one'), services))
})

test('git command - allows a free target when the worktree listing exceeds the default buffer', t => {
  if (process.platform === 'win32') {
    t.skip('the fake git executable is a POSIX shell script')
    return
  }
  const { main } = repository(t, 'pstack-parity-large-listing-')
  const fake = join(tempDir(t, 'pstack-parity-fake-git-'), 'git')
  writeFileSync(fake, [
    '#!/bin/sh',
    'if [ "$3" = "rev-parse" ]; then printf "%s\\n" "$2"; exit 0; fi',
    'head -c 1100000 /dev/zero | tr "\\0" "x"',
    'exit 0',
  ].join('\n'))
  chmodSync(fake, 0o755)
  const { agents, services } = runtime([
    { id: 'caller', cwd: main },
  ], { repository: main, worktrees: { directory: DEFAULT_POOL, gitCommand: fake } })
  allow(worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
})

test('git command - ignores an inherited GIT_DIR and refuses an occupied worktree', t => {
  const { main, pool } = repository(t, 'pstack-parity-git-env-', {
    worktrees: [['one', join(DEFAULT_POOL, 'one')]],
  })
  const other = repository(t, 'pstack-parity-git-env-other-')
  const sub = join(main, 'sub')
  mkdirSync(sub)
  const { agents, services } = runtime([
    { id: 'caller', cwd: sub },
    { id: 'holder', cwd: pool.get('one') },
  ], { repository: main })
  const denial = withEnv({ GIT_DIR: join(other.main, '.git') }, () => worktreeEntryDenial(enter(agents.get('caller'), 'one'), services))
  refuse(denial, 'one', 'holder')
})
