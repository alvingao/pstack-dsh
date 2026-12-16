import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { releaseWorktreeReservation, worktreeEntryDenial } from '../lib/worktree-guard.js'

const gitIdentity = ['-c', 'user.name=pstack-test', '-c', 'user.email=pstack-test@example.com', '-c', 'commit.gpgsign=false']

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

function repoWithWorktrees(t, names, pool = '.agents/worktrees') {
  const main = join(tempDir(t, 'pstack-worktree-guard-repo-'), 'main')
  mkdirSync(main, { recursive: true })
  git(main, 'init', '-b', 'main')
  writeFileSync(join(main, 'seed.txt'), 'seed\n')
  git(main, 'add', '.')
  git(main, 'commit', '-m', 'seed')
  const worktrees = new Map()
  for (const name of names) {
    const path = join(main, pool, name)
    git(main, 'worktree', 'add', path, '-b', name)
    worktrees.set(name, path)
  }
  return { main, worktrees }
}

function setup(entries) {
  const cwds = new Map()
  const agents = entries.map(entry => {
    const session = { id: entry.id, header: { id: entry.id, cwd: entry.cwd, ...entry.header } }
    cwds.set(session, entry.cwd)
    return { id: entry.id, session }
  })
  const byId = new Map(agents.map(agent => [agent.id, agent]))
  return {
    caller: byId.get('caller'),
    agents: byId,
    move: (id, cwd) => cwds.set(byId.get(id).session, cwd),
    services: {
      agents: { list: () => agents },
      workingDirectory: { get: session => cwds.get(session) },
    },
  }
}

function enterWorktree(agent, name, from) {
  return { name: 'enter_worktree', arguments: { name, ...(from === undefined ? {} : { from }) }, agent }
}

function enterCall(agent, name, callId) {
  return { callId, name: 'enter_worktree', arguments: { name }, agent }
}

test('refuses a worktree that another live session already works in', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'one'), services)
  assert.match(denial, /"one"/)
  assert.match(denial, /holder/)
})

test('allows a free worktree, an unknown name, another tool, and an empty name', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'other', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), services), undefined)
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'missing'), services), undefined)
  assert.equal(worktreeEntryDenial({ name: 'exit_worktree', arguments: { name: 'one' }, agent: caller }, services), undefined)
  assert.equal(worktreeEntryDenial(enterWorktree(caller, ''), services), undefined)
})

test('allows a different free worktree while another is occupied', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one', 'two'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'two'), services), undefined)
})

test('refuses a nested worktree name held by another session', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['team/one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('team/one') },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'team/one'), services)
  assert.match(denial, /"team\/one"/)
  assert.match(denial, /holder/)
})

test('allows a create request that names an occupied worktree', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one', 'HEAD'), services), undefined)
})

test('allows the caller to enter while its own subagent holds the checkout', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'worker', cwd: worktrees.get('one'), header: { origin: 'subagent', parentSession: 'caller' } },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), services), undefined)
})

test('refuses a worktree held by another session, including its subagent', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'other', cwd: main },
    { id: 'worker', cwd: worktrees.get('one'), header: { origin: 'subagent', parentSession: 'other' } },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'one'), services)
  assert.match(denial, /worker/)
})

test('ignores a same-named worktree in another repository', t => {
  const first = repoWithWorktrees(t, ['one'])
  const second = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: first.main },
    { id: 'holder', cwd: second.worktrees.get('one') },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), services), undefined)
})

test('ignores an occupied worktree outside the caller checkout', t => {
  const { main } = repoWithWorktrees(t, [])
  const outside = join(dirname(main), 'outside-one')
  git(main, 'worktree', 'add', outside, '-b', 'outside-one')
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: outside },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'outside-one'), services), undefined)
})

test('refuses a session inside a subdirectory of the target worktree', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const nested = join(worktrees.get('one'), 'sub')
  mkdirSync(nested, { recursive: true })
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: nested },
  ])
  assert.match(worktreeEntryDenial(enterWorktree(caller, 'one'), services), /holder/)
})

test('ignores a call without a caller', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  assert.equal(worktreeEntryDenial({ name: 'enter_worktree', arguments: { name: 'one' } }, services), undefined)
})

test('allows entry when an optional service is missing', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), {}), undefined)
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), { agents: services.agents }), undefined)
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), { workingDirectory: services.workingDirectory }), undefined)
})

test('apply registers the occupancy guard with the tools service', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  let guard
  const ctx = {
    skills: { registerProvider() {} },
    logger: { warn() {} },
    commands: { register() {} },
    tools: { guard(fn) { guard = fn; return () => {} } },
    inject(_deps, callback) { callback(ctx) },
    on() {},
    effect(fn) { return fn() },
    get(name) {
      if (name === 'agents') return services.agents
      if (name === 'workingDirectory') return services.workingDirectory
      return undefined
    },
  }
  apply(ctx)
  assert.equal(typeof guard, 'function')
  assert.match(guard(enterWorktree(caller, 'one')), /holder/)
})

test('apply registers a guard that tolerates missing optional services', () => {
  let guard
  const ctx = {
    skills: { registerProvider() {} },
    logger: { warn() {} },
    commands: { register() {} },
    tools: { guard(fn) { guard = fn; return () => {} } },
    inject(_deps, callback) { callback(ctx) },
    on() {},
    effect(fn) { return fn() },
    get() { return undefined },
  }
  apply(ctx)
  assert.equal(typeof guard, 'function')
  assert.equal(guard({
    name: 'enter_worktree',
    arguments: { name: 'one' },
    agent: { id: 'caller', session: {} },
  }), undefined)
})

test('allows a flat worktree while a nested worktree of the same trailing name is occupied', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['team/one', 'one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('team/one') },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), services), undefined)
})

test('allows a free nested worktree while a flat worktree of the same name is occupied', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one', 'team/one'])
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'team/one'), services), undefined)
})

test('refuses a case-alias name for an occupied worktree', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const pool = join(main, '.agents', 'worktrees')
  let foldsCase = false
  try { foldsCase = realpathSync.native(join(pool, 'ONE')) === worktrees.get('one') } catch {}
  if (!foldsCase) {
    t.skip('filesystem is case-sensitive, so DSH itself rejects the alias')
    return
  }
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'ONE'), services)
  assert.match(denial, /"ONE"/)
  assert.match(denial, /holder/)
})

test('refuses a worktree entered by name while a case-variant spelling of it is occupied', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const pool = join(main, '.agents', 'worktrees')
  let foldsCase = false
  try { foldsCase = realpathSync.native(join(pool, 'ONE')) === worktrees.get('one') } catch {}
  if (!foldsCase) {
    t.skip('filesystem is case-sensitive, so the variant spelling names no directory')
    return
  }
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: join(pool, 'ONE') },
  ])
  assert.match(worktreeEntryDenial(enterWorktree(caller, 'one'), services), /holder/)
})

test('refuses a symlink-alias name for an occupied worktree', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const pool = join(main, '.agents', 'worktrees')
  symlinkSync('one', join(pool, 'alias'))
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'alias'), services)
  assert.match(denial, /"alias"/)
  assert.match(denial, /holder/)
})

test('refuses an occupied worktree in a repository whose path contains a newline', t => {
  const base = tempDir(t, 'pstack-worktree-guard-newline-')
  const main = join(base, 'main\nrepo')
  mkdirSync(main, { recursive: true })
  git(main, 'init', '-b', 'main')
  writeFileSync(join(main, 'seed.txt'), 'seed\n')
  git(main, 'add', '.')
  git(main, 'commit', '-m', 'seed')
  const one = join(main, '.agents', 'worktrees', 'one')
  git(main, 'worktree', 'add', one, '-b', 'one')
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: one },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'one'), services)
  assert.match(denial, /"one"/)
  assert.match(denial, /holder/)
})

test('refuses a second concurrent enter while the first reservation is live', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-a'), 'one', 'call-a'), services), undefined)
  const denial = worktreeEntryDenial(enterCall(agents.get('lead-b'), 'one', 'call-b'), services)
  assert.match(denial, /"one"/)
  assert.match(denial, /being entered by live session lead-a/)
})

test('keeps the reservation when the refused call settles', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
    { id: 'lead-c', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-a'), 'one', 'call-a'), services), undefined)
  worktreeEntryDenial(enterCall(agents.get('lead-b'), 'one', 'call-b'), services)
  releaseWorktreeReservation({ callId: 'call-b', agent: agents.get('lead-b') })
  assert.match(worktreeEntryDenial(enterCall(agents.get('lead-c'), 'one', 'call-c'), services), /being entered by live session lead-a/)
})

test('releases the reservation when the enter fails before it commits', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-a'), 'one', 'call-a'), services), undefined)
  assert.match(worktreeEntryDenial(enterCall(agents.get('lead-b'), 'one', 'call-b'), services), /being entered by/)
  releaseWorktreeReservation({ callId: 'call-a', agent: agents.get('lead-a') })
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-b'), 'one', 'call-b2'), services), undefined)
})

test('releases the reservation when the enter succeeds and occupancy takes over', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const { agents, services, move } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-a'), 'one', 'call-a'), services), undefined)
  assert.match(worktreeEntryDenial(enterCall(agents.get('lead-b'), 'one', 'call-b'), services), /being entered by/)
  move('lead-a', worktrees.get('one'))
  releaseWorktreeReservation({ callId: 'call-a', agent: agents.get('lead-a') })
  const denial = worktreeEntryDenial(enterCall(agents.get('lead-b'), 'one', 'call-c'), services)
  assert.match(denial, /occupied by live session lead-a/)
})

test('allows the caller to enter while its own subagent holds the live reservation', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { agents, services } = setup([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('worker'), 'one', 'call-w'), services), undefined)
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead'), 'one', 'call-l'), services), undefined)
})

test('refuses an unrelated session while a subagent holds the live reservation', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { agents, services } = setup([
    { id: 'lead', cwd: main },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'other', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('worker'), 'one', 'call-w'), services), undefined)
  const denial = worktreeEntryDenial(enterCall(agents.get('other'), 'one', 'call-o'), services)
  assert.match(denial, /being entered by live session worker/)
})

test('uses the worktrees service configured pool directory when it is reachable', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'], 'custom/pool')
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  services.worktrees = { config: { directory: 'custom/pool' } }
  assert.match(worktreeEntryDenial(enterWorktree(caller, 'one'), services), /holder/)
})

test('ignores an occupied worktree of the default pool when the service names another pool', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'], 'custom/pool')
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  services.worktrees = { config: { directory: 'other/pool' } }
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), services), undefined)
})

test('apply wires the guard and the tools/result release together', t => {
  const { main } = repoWithWorktrees(t, ['one'])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  let guard
  let release
  const ctx = {
    skills: { registerProvider() {} },
    logger: { warn() {} },
    commands: { register() {} },
    tools: { guard(fn) { guard = fn; return () => {} } },
    inject(_deps, callback) { callback(ctx) },
    on(name, listener) { if (name === 'tools/result') release = listener; return () => {} },
    effect(fn) { return fn() },
    get(name) {
      if (name === 'agents') return services.agents
      if (name === 'workingDirectory') return services.workingDirectory
      return undefined
    },
  }
  apply(ctx)
  assert.equal(typeof release, 'function')
  assert.equal(guard(enterCall(agents.get('lead-a'), 'one', 'call-a')), undefined)
  assert.match(guard(enterCall(agents.get('lead-b'), 'one', 'call-b')), /being entered by/)
  release({ callId: 'call-a', agent: agents.get('lead-a') })
  assert.equal(guard(enterCall(agents.get('lead-b'), 'one', 'call-b2')), undefined)
})

test('reserves a create of an unregistered name until the call settles', t => {
  const { main } = repoWithWorktrees(t, [])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-a'), 'shared', 'call-a'), services), undefined)
  const denial = worktreeEntryDenial(enterCall(agents.get('lead-b'), 'shared', 'call-b'), services)
  assert.match(denial, /"shared"/)
  assert.match(denial, /being entered by live session lead-a/)
  releaseWorktreeReservation({ callId: 'call-a', agent: agents.get('lead-a') })
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-b'), 'shared', 'call-b2'), services), undefined)
})

test('refuses a second lead after the create registered the worktree but not the directory', t => {
  const { main } = repoWithWorktrees(t, [])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-a'), 'shared', 'call-a'), services), undefined)
  git(main, 'worktree', 'add', join(main, '.agents', 'worktrees', 'shared'), '-b', 'shared')
  const denial = worktreeEntryDenial(enterCall(agents.get('lead-b'), 'shared', 'call-b'), services)
  assert.match(denial, /being entered by live session lead-a/)
})

test('reserves a from create request for the same target', t => {
  const { main } = repoWithWorktrees(t, [])
  const { agents, services } = setup([
    { id: 'lead-a', cwd: main },
    { id: 'lead-b', cwd: main },
  ])
  const create = { callId: 'call-a', name: 'enter_worktree', arguments: { name: 'shared', from: 'HEAD' }, agent: agents.get('lead-a') }
  assert.equal(worktreeEntryDenial(create, services), undefined)
  const denial = worktreeEntryDenial(enterCall(agents.get('lead-b'), 'shared', 'call-b'), services)
  assert.match(denial, /being entered by live session lead-a/)
  releaseWorktreeReservation({ callId: 'call-a', agent: agents.get('lead-a') })
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead-b'), 'shared', 'call-b2'), services), undefined)
})

test('refuses an occupied target after the caller directory was removed', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one', 'two'])
  const gone = join(worktrees.get('two'), 'removed')
  mkdirSync(gone)
  rmSync(gone, { recursive: true, force: true })
  const { caller, services } = setup([
    { id: 'caller', cwd: gone, header: { cwd: main } },
    { id: 'holder', cwd: worktrees.get('one') },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'one'), services)
  assert.match(denial, /"one"/)
  assert.match(denial, /holder/)
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'two'), services), undefined)
})

test('treats a session with a removed directory as working in its recovered project', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const gone = join(worktrees.get('one'), 'removed')
  mkdirSync(gone)
  rmSync(gone, { recursive: true, force: true })
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'stale', cwd: gone, header: { cwd: main } },
  ])
  assert.equal(worktreeEntryDenial(enterWorktree(caller, 'one'), services), undefined)
})

test('refuses when another session recovers into the target worktree', t => {
  const { main, worktrees } = repoWithWorktrees(t, ['one'])
  const gone = join(worktrees.get('one'), 'removed')
  mkdirSync(gone)
  rmSync(gone, { recursive: true, force: true })
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'opened-there', cwd: gone, header: { cwd: worktrees.get('one') } },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'one'), services)
  assert.match(denial, /opened-there/)
})

test('counts the caller and its own subagent lineage as one owner', t => {
  const { main } = repoWithWorktrees(t, [])
  const { agents, services } = setup([
    { id: 'lead', cwd: main },
    { id: 'mid', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'worker', cwd: main, header: { origin: 'subagent', parentSession: 'mid' } },
    { id: 'other', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('worker'), 'shared', 'call-w'), services), undefined)
  assert.equal(worktreeEntryDenial(enterCall(agents.get('lead'), 'shared', 'call-l'), services), undefined)
  const denial = worktreeEntryDenial(enterCall(agents.get('other'), 'shared', 'call-o'), services)
  assert.match(denial, /being entered by live session worker/)
})

test('allows siblings to share a reservation while their lead is no longer listed', t => {
  const { main } = repoWithWorktrees(t, [])
  const { agents, services } = setup([
    { id: 'w1', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'w2', cwd: main, header: { origin: 'subagent', parentSession: 'lead' } },
    { id: 'other', cwd: main },
  ])
  assert.equal(worktreeEntryDenial(enterCall(agents.get('w1'), 'shared', 'call-1'), services), undefined)
  assert.equal(worktreeEntryDenial(enterCall(agents.get('w2'), 'shared', 'call-2'), services), undefined)
  assert.match(worktreeEntryDenial(enterCall(agents.get('other'), 'shared', 'call-3'), services), /being entered by live session w1/)
})

test('denies an enter when the caller directory is not a Git checkout', t => {
  const plain = tempDir(t, 'pstack-worktree-guard-plain-')
  const { caller, services } = setup([{ id: 'caller', cwd: plain }])
  const denial = worktreeEntryDenial(enterWorktree(caller, 'one'), services)
  assert.match(denial, /"one"/)
  assert.match(denial, /cannot be resolved/)
})

test('treats a ~user name as a literal pool path, not a home directory', t => {
  const { main } = repoWithWorktrees(t, [])
  const tildeUser = join(main, '.agents', 'worktrees', '~gaolei')
  git(main, 'worktree', 'add', tildeUser, '-b', 'tilde-user')
  const { caller, services } = setup([
    { id: 'caller', cwd: main },
    { id: 'holder', cwd: tildeUser },
  ])
  const denial = worktreeEntryDenial(enterWorktree(caller, '~gaolei'), services)
  assert.match(denial, /"~gaolei"/)
  assert.match(denial, /holder/)
})
