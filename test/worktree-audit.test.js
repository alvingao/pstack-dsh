import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, constants, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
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

// Every command worktree-audit.sh runs from PATH. zstd and node stay out on
// purpose: they are the script's optional decompressors, and CI images ship
// them in the same directories as git, so a hardcoded /usr/bin PATH leaks
// them in.
const auditUtilities = ['git', 'sed', 'head', 'awk', 'stat', 'date', 'du', 'grep', 'mktemp', 'rm', 'sort', 'ls']

function resolveOnPath(tool) {
  for (const dir of process.env.PATH.split(delimiter)) {
    if (!dir) continue
    const candidate = join(dir, tool)
    try {
      accessSync(candidate, constants.X_OK)
      return realpathSync(candidate)
    } catch {}
  }
  return null
}

// A PATH holding only the audit's own utilities, so a test pins which
// decompressor fallback runs regardless of what the host image ships.
function isolatedBin(t, { includeNode = false } = {}) {
  const binDir = tempDir(t, 'pstack-audit-bin-')
  for (const tool of auditUtilities) {
    const resolved = resolveOnPath(tool)
    assert.ok(resolved, `worktree-audit.sh needs ${tool}, which is not on PATH`)
    symlinkSync(resolved, join(binDir, tool))
  }
  const jq = resolveOnPath('jq')
  if (jq) symlinkSync(jq, join(binDir, 'jq'))
  if (includeNode) symlinkSync(process.execPath, join(binDir, 'node'))
  return binDir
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

function sessionHeader(cwd) {
  return `${JSON.stringify({ type: 'session', version: 4, id: sessionId, createdAt: 1700000000000, cwd })}\n`
}

function toolCallRecord(name, args, seq = 1) {
  return `${JSON.stringify({ type: 'tool/call', seq, data: { name, arguments: JSON.stringify(args) } })}\n`
}

function runAudit(repo, env) {
  return execFileSync('/bin/bash', [auditScript, '-b', 'main', repo], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

function findAuditRow(output, worktree) {
  const row = output.split('\n').find(line => line.endsWith(`\t${worktree}`))
  assert.ok(row, `no row for ${worktree}\n${output}`)
  return row.split('\t')
}

function assertVerifyRecentChat(output, worktree) {
  const columns = findAuditRow(output, worktree)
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
  writeSession(home, projectKey(worktree), 'session.v4.jsonl', sessionHeader(worktree))
  const output = runAudit(repo, { HOME: home })
  assertVerifyRecentChat(output, worktree)
})

test('plaintext .jsonl main-checkout session logs match real DSH JSON-in-JSON tool calls without prefix-matching siblings', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo')
  const active = join(base, 'wt')
  const sibling = join(base, 'wt-2')
  makeGitRepo(repo, active)
  git(repo, 'worktree', 'add', sibling, '-b', 'wt-2')
  writeSession(
    home,
    projectKey(repo),
    'session.v4.jsonl',
    sessionHeader(repo) + toolCallRecord('bash', { command: 'git status', workdir: active }),
  )
  const output = runAudit(repo, { HOME: home, PATH: isolatedBin(t) })
  assertVerifyRecentChat(output, active)
  const siblingColumns = findAuditRow(output, sibling)
  assert.equal(siblingColumns[6], '-')
  assert.equal(siblingColumns[7], 'safe')
})

test('JSON-in-JSON tool call referencing a longer sibling name does not falsely match its prefix worktree', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo')
  const prefixWt = join(base, 'wt')
  const siblingWt = join(base, 'wt-2')
  makeGitRepo(repo, prefixWt)
  git(repo, 'worktree', 'add', siblingWt, '-b', 'wt-2')
  writeSession(
    home,
    projectKey(repo),
    'session.v4.jsonl',
    sessionHeader(repo) + toolCallRecord('bash', { command: 'git status', workdir: siblingWt }),
  )
  const output = runAudit(repo, { HOME: home, PATH: isolatedBin(t) })
  assertVerifyRecentChat(output, siblingWt)
  const prefixColumns = findAuditRow(output, prefixWt)
  assert.equal(prefixColumns[6], '-')
  assert.equal(prefixColumns[7], 'safe')
})

test('.jsonl.zstd main-checkout session logs match real DSH JSON-in-JSON tool calls through Node zlib without the zstd CLI', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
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
      zlib.zstdCompressSync(Buffer.from(sessionHeader(repo))),
      zlib.zstdCompressSync(Buffer.from(toolCallRecord('bash', { command: 'git status', workdir: worktree }))),
    ]),
  )
  const output = runAudit(repo, { HOME: home, PATH: isolatedBin(t, { includeNode: true }) })
  assertVerifyRecentChat(output, worktree)
})

test('space-containing repo and worktree paths work end to end', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo with space')
  const worktree = join(base, 'wt with space')
  makeGitRepo(repo, worktree)
  writeSession(
    home,
    projectKey(repo),
    'session.v4.jsonl',
    sessionHeader(repo) + toolCallRecord('bash', { command: 'git status', workdir: worktree }),
  )
  const output = runAudit(repo, { HOME: home })
  assertVerifyRecentChat(output, worktree)
})

test('worktree paths ending in a space stay intact through the audit pipeline', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const repo = join(base, 'repo')
  const worktree = join(base, 'wt-trailing-space ')
  makeGitRepo(repo, worktree)
  writeSession(home, projectKey(worktree), 'session.v4.jsonl', sessionHeader(worktree))
  const output = runAudit(repo, { HOME: home })
  assertVerifyRecentChat(output, worktree)
})

test('symlinked repo and worktree paths match DSH sessions and never mark active worktrees safe', t => {
  const base = tempDir(t, 'pstack-audit-')
  const home = tempDir(t, 'pstack-audit-home-')
  const realBase = join(base, 'real')
  const linkBase = join(base, 'link')
  const realRepo = join(realBase, 'repo')
  const realMainRefWt = join(realBase, 'wt-main-ref')
  const realOwnSessWt = join(realBase, 'wt-own-session')
  makeGitRepo(realRepo, realMainRefWt)
  git(realRepo, 'worktree', 'add', realOwnSessWt, '-b', 'wt-own')
  symlinkSync(realBase, linkBase)

  const linkRepo = join(linkBase, 'repo')
  const linkMainRefWt = join(linkBase, 'wt-main-ref')
  const linkOwnSessWt = join(linkBase, 'wt-own-session')
  writeSession(
    home,
    projectKey(linkRepo),
    'session.v4.jsonl',
    sessionHeader(linkRepo) + toolCallRecord('bash', { command: 'git status', workdir: linkMainRefWt }),
  )
  writeSession(home, projectKey(linkOwnSessWt), 'session.v4.jsonl', sessionHeader(linkOwnSessWt))

  const output = runAudit(linkRepo, { HOME: home })
  assertVerifyRecentChat(output, realMainRefWt)
  assertVerifyRecentChat(output, realOwnSessWt)

  const rawBase = mkdtempSync(join(tmpdir(), 'pstack-audit-raw-'))
  t.after(() => rmSync(rawBase, { recursive: true, force: true }))
  const physBase = realpathSync(rawBase)
  if (rawBase !== physBase) {
    const macHome = tempDir(t, 'pstack-audit-mac-home-')
    const physRepo = join(physBase, 'repo')
    const physWt = join(physBase, 'wt')
    const logicalWt = join(rawBase, 'wt')
    makeGitRepo(physRepo, physWt)
    writeSession(
      macHome,
      projectKey(physRepo),
      'session.v4.jsonl',
      sessionHeader(physRepo) + toolCallRecord('bash', { command: 'git status', workdir: logicalWt }),
    )
    const macOutput = runAudit(physRepo, { HOME: macHome })
    assertVerifyRecentChat(macOutput, physWt)
  }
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
    zlib.zstdCompressSync(
      Buffer.from(sessionHeader(repo) + toolCallRecord('bash', { command: 'git status', workdir: worktree })),
    ),
  )
  const result = spawnSync('/bin/bash', [auditScript, '-b', 'main', repo], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, PATH: isolatedBin(t) },
  })
  assert.equal(result.status, 0)
  assert.match(result.stderr, /warn: neither the zstd CLI nor Node zlib zstd is available/)
  const columns = findAuditRow(result.stdout, worktree)
  assert.equal(columns[2], 'YES', 'the row would otherwise bucket as safe')
  assert.equal(columns[6], '-')
  assert.equal(columns[7], 'review')
})
