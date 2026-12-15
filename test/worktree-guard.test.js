import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { worktreeEntryDenial } from '../lib/worktree-guard.js'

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

function repoWithWorktrees(t, names) {
  const main = join(tempDir(t, 'pstack-worktree-guard-repo-'), 'main')
  mkdirSync(main, { recursive: true })
  git(main, 'init', '-b', 'main')
  writeFileSync(join(main, 'seed.txt'), 'seed\n')
  git(main, 'add', '.')
  git(main, 'commit', '-m', 'seed')
  const worktrees = new Map()
  for (const name of names) {
    const path = join(main, '.agents', 'worktrees', name)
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
    services: {
      agents: { list: () => agents },
      workingDirectory: { get: session => cwds.get(session) },
    },
  }
}

function enterWorktree(agent, name, from) {
  return { name: 'enter_worktree', arguments: { name, ...(from === undefined ? {} : { from }) }, agent }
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
