import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const claimScript = join(repoRoot, 'skills', 'poteto-mode', 'scripts', 'worktree-claim.sh')
const gitIdentity = ['-c', 'user.name=pstack-test', '-c', 'user.email=pstack-test@example.com', '-c', 'commit.gpgsign=false']

function tempDir(t, prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function git(repo, ...args) {
  execFileSync('git', ['-C', repo, ...gitIdentity, ...args], {
    stdio: 'ignore',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  })
}

function makeGitRepo(repo) {
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-b', 'main')
  writeFileSync(join(repo, 'seed.txt'), 'initial\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'seed')
}

function setup(t) {
  const home = tempDir(t, 'pstack-claim-home-')
  const repo = tempDir(t, 'pstack-claim-repo-')
  makeGitRepo(repo)
  return { home, repo }
}

function runClaim(cwd, args, { home, sessionId }) {
	const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
	if (sessionId === undefined) delete env.DSH_SESSION_ID
  else env.DSH_SESSION_ID = sessionId
  return spawnSync('/bin/bash', [claimScript, ...args], { cwd, encoding: 'utf8', env })
}

// Mirrors enter_worktree: a worktree named <name> on branch <name>, placed
// where DSH puts it, at <repo>/.agents/worktrees/<name>.
function addNamedWorktree(repo, name) {
  const worktree = join(repo, '.agents', 'worktrees', name)
  git(repo, 'worktree', 'add', worktree, '-b', name)
  return worktree
}

test('a session claims a fresh name and resumes it on a repeat call', t => {
  const { home, repo } = setup(t)
  const first = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  assert.equal(first.status, 0)
  assert.equal(first.stdout, 'claimed: demo\n')
  const again = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  assert.equal(again.status, 0)
  assert.equal(again.stdout, 'resume: demo\n')
})

test('another session is refused while the first session holds the claim', t => {
  const { home, repo } = setup(t)
  runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  const refused = runClaim(repo, ['demo'], { home, sessionId: 'session-b' })
  assert.equal(refused.status, 1)
  assert.ok(refused.stderr.startsWith('claimed-by:'), `stderr was ${refused.stderr}`)
  assert.ok(refused.stderr.includes('session-a'), `stderr was ${refused.stderr}`)
  assert.ok(refused.stderr.includes('pick another name'), `stderr was ${refused.stderr}`)
})

test('another session is refused once the worktree exists, and the owner still resumes', t => {
  const { home, repo } = setup(t)
  runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  const worktree = addNamedWorktree(repo, 'demo')
  const refused = runClaim(repo, ['demo'], { home, sessionId: 'session-b' })
  assert.equal(refused.status, 1)
  assert.ok(refused.stderr.startsWith('occupied:'), `stderr was ${refused.stderr}`)
  assert.ok(refused.stderr.includes(worktree), `stderr was ${refused.stderr}`)
  assert.ok(refused.stderr.includes('session-a'), `stderr was ${refused.stderr}`)
  const owner = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  assert.equal(owner.status, 0)
  assert.equal(owner.stdout, 'resume: demo\n')
})

test('a worktree with no claim file is occupied for every session', t => {
  const { home, repo } = setup(t)
  const worktree = addNamedWorktree(repo, 'demo')
  for (const sessionId of ['session-a', 'session-b']) {
    const refused = runClaim(repo, ['demo'], { home, sessionId })
    assert.equal(refused.status, 1, sessionId)
    assert.ok(refused.stderr.startsWith('occupied:'), `${sessionId} stderr was ${refused.stderr}`)
    assert.ok(refused.stderr.includes(worktree), `${sessionId} stderr was ${refused.stderr}`)
    assert.ok(refused.stderr.includes('unknown'), `${sessionId} stderr was ${refused.stderr}`)
  }
})

test('release drops the claim, is idempotent, works without a session id, and frees the name', t => {
  const { home, repo } = setup(t)
  runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  const release = runClaim(repo, ['--release', 'demo'], { home, sessionId: 'session-a' })
  assert.equal(release.status, 0)
  assert.equal(release.stdout, 'released: demo\n')
  const repeat = runClaim(repo, ['--release', 'demo'], { home, sessionId: 'session-a' })
  assert.equal(repeat.status, 0)
  assert.equal(repeat.stdout, 'released: demo\n')
  const reclaimed = runClaim(repo, ['demo'], { home, sessionId: 'session-b' })
	assert.equal(reclaimed.status, 0)
	assert.equal(reclaimed.stdout, 'claimed: demo\n')
	const human = runClaim(repo, ['--release', 'demo'], { home })
  assert.equal(human.status, 0)
  assert.equal(human.stdout, 'released: demo\n')
})

test('invalid usage exits 2 with a message on stderr', t => {
  const { home, repo } = setup(t)
		const cases = [
			{ label: 'no args', args: [], cwd: repo, sessionId: 'session-a' },
			{ label: '--release without a name', args: ['--release'], cwd: repo, sessionId: 'session-a' },
			{ label: '--adopt without a name', args: ['--adopt'], cwd: repo, sessionId: 'session-a' },
			{ label: 'too many args', args: ['demo', 'extra'], cwd: repo, sessionId: 'session-a' },
			{ label: 'invalid name', args: ['../evil'], cwd: repo, sessionId: 'session-a' },
			{ label: 'name git rejects as a branch', args: ['a..b'], cwd: repo, sessionId: 'session-a' },
			{ label: 'DSH_SESSION_ID unset', args: ['demo'], cwd: repo },
			{ label: '--adopt with DSH_SESSION_ID unset', args: ['--adopt', 'demo'], cwd: repo },
			{ label: 'outside a git repository', args: ['demo'], cwd: home, sessionId: 'session-a' },
		]
  for (const { label, args, cwd, sessionId } of cases) {
    const result = runClaim(cwd, args, { home, sessionId })
    assert.equal(result.status, 2, `${label}: exit status was ${result.status}`)
    assert.match(result.stderr, /^(?:usage|error): /, `${label}: stderr was ${result.stderr}`)
  }
	const invalidName = runClaim(repo, ['../evil'], { home, sessionId: 'session-a' })
	assert.match(invalidName.stderr, /^error: invalid name/)
		const dotDot = runClaim(repo, ['a..b'], { home, sessionId: 'session-a' })
		assert.match(dotDot.stderr, /^error: invalid name/)
		const noSession = runClaim(repo, ['demo'], { home })
  assert.match(noSession.stderr, /^error: DSH_SESSION_ID is unset/)
  const noRepo = runClaim(home, ['demo'], { home, sessionId: 'session-a' })
  assert.match(noRepo.stderr, /^error: not a git repository/)
})

test('a claim made at the repo root is visible from inside the linked worktree', t => {
  const { home, repo } = setup(t)
  runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
  const worktree = addNamedWorktree(repo, 'demo')
  const inside = runClaim(worktree, ['demo'], { home, sessionId: 'session-a' })
  assert.equal(inside.status, 0)
  assert.equal(inside.stdout, 'resume: demo\n')
	const outsider = runClaim(worktree, ['demo'], { home, sessionId: 'session-b' })
	assert.equal(outsider.status, 1)
	assert.ok(outsider.stderr.startsWith('occupied:'), `stderr was ${outsider.stderr}`)
})

test('a worktree path that contains spaces is reported intact', t => {
	const base = tempDir(t, 'pstack-claim-space-')
	const home = tempDir(t, 'pstack-claim-home-')
	const repo = join(base, 'repo with space')
	makeGitRepo(repo)
	runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
	const worktree = addNamedWorktree(repo, 'demo')
	const refused = runClaim(repo, ['demo'], { home, sessionId: 'session-b' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.includes(worktree), `stderr was ${refused.stderr}`)
	assert.ok(refused.stderr.includes('refs/heads/demo'), `stderr was ${refused.stderr}`)
})

test('release fails loudly when the claim path cannot be removed', t => {
	const { home, repo } = setup(t)
	const stuck = join(repo, '.git', 'pstack-worktree-claims', 'stuck')
	mkdirSync(stuck, { recursive: true })
	const result = runClaim(repo, ['--release', 'stuck'], { home, sessionId: 'session-a' })
	assert.equal(result.status, 1)
	assert.match(result.stderr, /^error: cannot release stuck/m)
	assert.ok(existsSync(stuck), 'the directory must survive')
})

test('a name that equals the repository directory name is claimed', t => {
	const base = tempDir(t, 'pstack-claim-base-')
	const home = tempDir(t, 'pstack-claim-home-')
	const repo = join(base, 'myrepo')
	makeGitRepo(repo)
	const result = runClaim(repo, ['myrepo'], { home, sessionId: 'session-a' })
	assert.equal(result.status, 0, result.stderr)
	assert.equal(result.stdout, 'claimed: myrepo\n')
})

test('a name with a slash is claimed, refused to another session by branch, and released', t => {
	const { home, repo } = setup(t)
	const claimFile = join(repo, '.git', 'pstack-worktree-claims', 'team', 'demo')
	const claimed = runClaim(repo, ['team/demo'], { home, sessionId: 'session-a' })
	assert.equal(claimed.status, 0, claimed.stderr)
	assert.equal(claimed.stdout, 'claimed: team/demo\n')
	assert.ok(existsSync(claimFile), 'claim file sits under the nested name')
	const worktree = addNamedWorktree(repo, 'team/demo')
	const refused = runClaim(repo, ['team/demo'], { home, sessionId: 'session-b' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.startsWith('occupied:'), `stderr was ${refused.stderr}`)
	assert.ok(refused.stderr.includes(worktree), `stderr was ${refused.stderr}`)
	const owner = runClaim(repo, ['team/demo'], { home, sessionId: 'session-a' })
	assert.equal(owner.stdout, 'resume: team/demo\n')
	const released = runClaim(repo, ['--release', 'team/demo'], { home, sessionId: 'session-a' })
	assert.equal(released.status, 0)
	assert.equal(released.stdout, 'released: team/demo\n')
	assert.ok(!existsSync(claimFile))
})

test('--adopt claims an unclaimed worktree and leaves a claimed one occupied', t => {
	const { home, repo } = setup(t)
	const worktree = addNamedWorktree(repo, 'demo')
	const refused = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.startsWith('occupied:'), `stderr was ${refused.stderr}`)
	const adopted = runClaim(repo, ['--adopt', 'demo'], { home, sessionId: 'session-a' })
	assert.equal(adopted.status, 0, adopted.stderr)
	assert.equal(adopted.stdout, 'claimed: demo\n')
	const owner = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
	assert.equal(owner.stdout, 'resume: demo\n')
	const outsider = runClaim(worktree, ['--adopt', 'demo'], { home, sessionId: 'session-b' })
	assert.equal(outsider.status, 1)
	assert.ok(outsider.stderr.startsWith('occupied:'), `stderr was ${outsider.stderr}`)
})

test('a registered worktree at the pool path is occupied whatever branch it is on', t => {
	const { home, repo } = setup(t)
	const worktree = addNamedWorktree(repo, 'demo')
	git(worktree, 'checkout', '-q', '-b', 'other-wip')
	const refused = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.startsWith('occupied:'), `stderr was ${refused.stderr}`)
	assert.ok(refused.stderr.includes(worktree), `stderr was ${refused.stderr}`)
	assert.ok(refused.stderr.includes('refs/heads/other-wip'), `stderr was ${refused.stderr}`)
})

test('a detached worktree at the pool path is occupied', t => {
	const { home, repo } = setup(t)
	const worktree = join(repo, '.agents', 'worktrees', 'demo')
	git(repo, 'worktree', 'add', '--detach', worktree, 'main')
	const refused = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.startsWith('occupied:'), `stderr was ${refused.stderr}`)
	assert.ok(refused.stderr.includes(worktree), `stderr was ${refused.stderr}`)
})

test('a nested name is occupied by its pool path, not by its last segment', t => {
	const { home, repo } = setup(t)
	const worktree = join(repo, '.agents', 'worktrees', 'team', 'demo')
	git(repo, 'worktree', 'add', worktree, '-b', 'other')
	const refused = runClaim(repo, ['team/demo'], { home, sessionId: 'session-a' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.startsWith('occupied:'), `stderr was ${refused.stderr}`)
	assert.ok(refused.stderr.includes(worktree), `stderr was ${refused.stderr}`)
})

test('a worktree outside the pool with the same last segment does not block the name', t => {
	const { home, repo } = setup(t)
	git(repo, 'worktree', 'add', join(home, 'demo'), '-b', 'unrelated')
	const claimed = runClaim(repo, ['demo'], { home, sessionId: 'session-a' })
	assert.equal(claimed.status, 0, claimed.stderr)
	assert.equal(claimed.stdout, 'claimed: demo\n')
	assert.equal(claimed.stderr, '')
})

test('release removes an empty parent directory of a nested claim', t => {
	const { home, repo } = setup(t)
	runClaim(repo, ['team/demo'], { home, sessionId: 'session-a' })
	const released = runClaim(repo, ['--release', 'team/demo'], { home, sessionId: 'session-a' })
	assert.equal(released.status, 0)
	assert.ok(!existsSync(join(repo, '.git', 'pstack-worktree-claims', 'team')))
	assert.ok(existsSync(join(repo, '.git', 'pstack-worktree-claims')), 'the claims directory stays')
})

test('the pool is the calling checkout, as enter_worktree resolves it', t => {
	const { home, repo } = setup(t)
	const w1 = addNamedWorktree(repo, 'w1')
	const nested = join(w1, '.agents', 'worktrees', 'foo')
	git(repo, 'worktree', 'add', '--detach', nested, 'main')
	const inCallerPool = runClaim(w1, ['foo'], { home, sessionId: 'session-a' })
	assert.equal(inCallerPool.status, 1)
	assert.ok(inCallerPool.stderr.startsWith('occupied:'), `stderr was ${inCallerPool.stderr}`)
	assert.ok(inCallerPool.stderr.includes(nested), `stderr was ${inCallerPool.stderr}`)
	const inMainPool = join(repo, '.agents', 'worktrees', 'bar')
	git(repo, 'worktree', 'add', '--detach', inMainPool, 'main')
	const freeForCaller = runClaim(w1, ['bar'], { home, sessionId: 'session-a' })
	assert.equal(freeForCaller.status, 0, freeForCaller.stderr)
	assert.equal(freeForCaller.stdout, 'claimed: bar\n')
})

test('a name that is already a local branch is refused before any claim is written', t => {
	const { home, repo } = setup(t)
	git(repo, 'branch', 'leftover')
	const refused = runClaim(repo, ['leftover'], { home, sessionId: 'session-a' })
	assert.equal(refused.status, 1)
	assert.ok(refused.stderr.startsWith('branch-exists:'), `stderr was ${refused.stderr}`)
	assert.ok(!existsSync(join(repo, '.git', 'pstack-worktree-claims', 'leftover')), 'no claim file')
})
