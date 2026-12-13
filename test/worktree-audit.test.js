import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const auditScript = join(repoRoot, 'skills', 'poteto-mode', 'scripts', 'worktree-audit.sh')
const sessionId = '17171717-1717-4171-8171-171717171717'
const gitIdentity = ['-c', 'user.name=pstack-test', '-c', 'user.email=pstack-test@example.com', '-c', 'commit.gpgsign=false']

function projectKey(cwd) {
  let readable = ''
  let sepRun = false
  for (let i = 0; i < cwd.length; i++) {
    const code = cwd.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!sepRun) readable += '-'
      sepRun = true
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch
      sepRun = false
    } else {
      readable += '~' + code.toString(16).toUpperCase().padStart(4, '0')
      sepRun = false
    }
  }
  return '--' + (readable.replace(/^-+/, '') || 'root').slice(0, 251) + '--'
}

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

function makeGitRepo(repo, worktree) {
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-b', 'main')
  writeFileSync(join(repo, 'seed.txt'), 'initial\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'seed')
  git(repo, 'worktree', 'add', worktree, '-b', 'wt')
}

function writeSession(home, key, fileName, content) {
  const directory = join(home, '.dsh', 'sessions', key, sessionId)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, fileName), content)
}

function runAudit(repo, env) {
  return execFileSync('/bin/bash', [auditScript, '-b', 'main', repo], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

function assertVerifyRecentChat(output, worktree) {
  const row = output.split('\n').find(line => line.endsWith(`\t${worktree}`))
  assert.ok(row, `no row for ${worktree}\n${output}`)
  const columns = row.split('\t')
  assert.equal(columns[2], 'YES', 'the row would otherwise bucket as safe')
  assert.match(columns[6], /^\d{4}-\d{2}-\d{2}$/, 'LAST_CHAT is a date')
  assert.equal(columns[7], 'verify-recent-chat')
  assert.equal(columns[8], worktree, 'the worktree path survives intact')
  return columns
}

test('special-character and unicode paths match their DSH projectKey sessions', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'proj@1')
  const worktree = join(base, '仓库-wt')
  makeGitRepo(repo, worktree)
  writeSession(home, projectKey(worktree), 'session.v4.jsonl', '{"type":"session/start"}\n')
  const output = runAudit(repo, { HOME: home })
  assertVerifyRecentChat(output, worktree)
})

test('plaintext .jsonl main-checkout session logs match without any decompressor', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo')
  const worktree = join(base, 'wt')
  makeGitRepo(repo, worktree)
  writeSession(home, projectKey(repo), 'session.v4.jsonl', `{"type":"session/start","cwd":"${worktree}"}\n`)
  const output = runAudit(repo, { HOME: home, PATH: '/usr/bin:/bin' })
  assertVerifyRecentChat(output, worktree)
})

test('.jsonl.zstd main-checkout session logs match through Node zlib without the zstd CLI', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const nodeBin = tempDir(t, 'pstack-audit-bin-')
  symlinkSync(process.execPath, join(nodeBin, 'node'))
  const repo = join(base, 'repo')
  const worktree = join(base, 'wt')
  makeGitRepo(repo, worktree)
  // DSH appends one zstd frame per write, so real logs hold many concatenated
  // frames. Keep the worktree path out of frame 1 so a decompressor that stops
  // after the first frame fails this test.
  writeSession(
    home,
    projectKey(repo),
    'session.v4.jsonl.zstd',
    Buffer.concat([
      zlib.zstdCompressSync(Buffer.from('{"type":"session/start"}\n')),
      zlib.zstdCompressSync(Buffer.from(`{"type":"user_message","cwd":"${worktree}"}\n`)),
    ]),
  )
  const output = runAudit(repo, { HOME: home, PATH: `${nodeBin}:/usr/bin:/bin` })
  assertVerifyRecentChat(output, worktree)
})

test('space-containing repo and worktree paths work end to end', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo with space')
  const worktree = join(base, 'wt with space')
  makeGitRepo(repo, worktree)
  writeSession(home, projectKey(worktree), 'session.v4.jsonl', '{"type":"session/start"}\n')
  writeSession(home, projectKey(repo), 'session.v4.jsonl', `{"type":"session/start","cwd":"${worktree}"}\n`)
  const output = runAudit(repo, { HOME: home })
  assertVerifyRecentChat(output, worktree)
})

test('unchecked .jsonl.zstd logs warn and never downgrade the bucket to safe', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo')
  const worktree = join(base, 'wt')
  makeGitRepo(repo, worktree)
  writeSession(
    home,
    projectKey(repo),
    'session.v4.jsonl.zstd',
    zlib.zstdCompressSync(Buffer.from(`{"type":"session/start","cwd":"${worktree}"}\n`)),
  )
  const result = spawnSync('/bin/bash', [auditScript, '-b', 'main', repo], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, PATH: '/usr/bin:/bin' },
  })
  assert.equal(result.status, 0)
  assert.match(result.stderr, /warn: neither the zstd CLI nor Node zlib zstd is available/)
  const row = result.stdout.split('\n').find(line => line.endsWith(`\t${worktree}`))
  assert.ok(row, `no row for ${worktree}\n${result.stdout}`)
  const columns = row.split('\t')
  assert.equal(columns[2], 'YES', 'the row would otherwise bucket as safe')
  assert.equal(columns[6], '-')
  assert.equal(columns[7], 'review')
})
