import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkAdaptation } from '../scripts/check-adaptation.js'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

function tempRepo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'pstack-adaptation-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(rel)), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  return root
}

test('flags each residual Cursor pattern in .md and .sh files', t => {
  const cases = [
    ['skills/poteto-mode/playbooks/run.md', 'Arm `/loop 1h` to audit until quiet.\n', 'Cursor /loop command'],
    ['skills/poteto-mode/playbooks/run.md', 'Do not park reversible work or use `AskQuestion`.\n', 'Cursor AskQuestion tool'],
    ['skills/poteto-mode/playbooks/run.md', "Push a decision trail in the root agent's store.\n", 'Cursor root agent store'],
    ['skills/poteto-mode/SKILL.md', 'Starting any agent, whether a `subagent` or a Project worker.\n', 'Cursor Project worker'],
    ['docs/guide/02-poteto-mode.md', 'Type `/in-cloud` before the task.\n', 'Cursor /in-cloud command'],
    ['docs/guide/05-build-and-clean.md', 'The playbook runs `control-ui` on the diff.\n', 'Cursor control-ui/control-cli command'],
    ['skills/poteto-mode/playbooks/run.md', 'Arm **/loop 1h** to audit until quiet.\n', 'Cursor /loop command'],
    ['docs/guide/05-build-and-clean.md', 'Run [control-cli](x) on the diff.\n', 'Cursor control-ui/control-cli command'],
    ['docs/guide/02-poteto-mode.md', 'Type [/in-cloud](y) before the task.\n', 'Cursor /in-cloud command'],
    ['skills/poteto-mode/SKILL.md', 'Starting any agent, whether a `subagent` or a project worker.\n', 'Cursor Project worker'],
    ['skills/poteto-mode/playbooks/run.md', 'Read the newest file in the agent-transcripts directory.\n', 'Cursor agent-transcripts path'],
    ['skills/poteto-mode/scripts/audit.sh', 'transcripts="$data/agent-transcripts"\n', 'Cursor agent-transcripts path'],
    ['skills/poteto-mode/scripts/audit.sh', 'transcripts="$HOME/.cursor/projects/$slug"\n', 'Cursor path'],
  ]
  for (const [rel, text, label] of cases) {
    const root = tempRepo(t, { [rel]: text })
    assert.deepEqual(checkAdaptation(root), [`${rel}: ${label}`], rel)
  }
})

test('flags every phrasing of the nonexistent subagent cwd parameter', t => {
  const cases = [
    ['docs/harness/dsh.md', "DSH's `subagent` tool takes `description`, `prompt`, optional `name`, and optional `cwd`.\n"],
    ['docs/guide/02-poteto-mode.md', 'Optional `cwd` sets the child directory.\n'],
    ['docs/harness/dsh.md', 'Run `git worktree add <path> <ref>` with `bash`, pass `<path>` as `cwd`, and remove it at the end.\n'],
    ['docs/harness/dsh.md', 'Pass the path as cwd.\n'],
    ['docs/harness/dsh.md', "Children inherit the caller's directory unless `cwd` is set.\n"],
    ['skills/poteto-help/SKILL.md', "Give each agent its own `git worktree` and pass its path as the child's `cwd`.\n"],
    ['skills/swarm/SKILL.md', 'Give each one its own `git worktree` and pass that path as its `cwd`.\n'],
    ['skills/poteto-mode/SKILL.md', "Run `git worktree add <path> <ref>` through `bash` and pass that path as the child's `cwd`.\n"],
    ['skills/poteto-help/SKILL.md', "Give each agent its own `git worktree` and pass its path as the child's cwd.\n"],
    ['docs/harness/dsh.md', 'subagent(description, prompt, cwd)\n'],
    ['docs/harness/dsh.md', 'Pass `cwd: "<path>"` on `subagent`.\n'],
    ['skills/poteto-help/SKILL.md', 'Pass cwd="<path>" on the subagent call.\n'],
    ['docs/guide/02-poteto-mode.md', '```json\n{"cwd": "/tmp/wt"}\n```\n'],
  ]
  for (const [rel, text] of cases) {
    const root = tempRepo(t, { [rel]: text })
    assert.deepEqual(checkAdaptation(root), [`${rel}: DSH subagent has no cwd parameter`], rel)
  }
})

test('does not scan .js files', t => {
  const root = tempRepo(t, { 'skills/poteto-mode/scripts/run.js': 'const dir = "~/.cursor/projects"\n' })
  assert.deepEqual(checkAdaptation(root), [])
})

test('legitimate DSH runtime docs about the session cwd stay clean', t => {
  const root = tempRepo(t, {
    'docs/harness/dsh.md': 'Sticky mode reads `agent.session.header.cwd` (the session `cwd` field).\n',
  })
  assert.deepEqual(checkAdaptation(root), [])
})

test('bundled /deslop references stay clean', t => {
  const root = tempRepo(t, {
    'skills/poteto-mode/playbooks/opening-a-pr.md': 'Run `/deslop` on code diffs.\n',
    'docs/guide/05-build-and-clean.md': 'Run [`/deslop`](../../skills/deslop/SKILL.md) on code diffs.\n',
  })
  assert.deepEqual(checkAdaptation(root), [])
})

function invokeScript(args) {
  try {
    execFileSync(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    return { status: 0, stderr: '' }
  } catch (error) {
    return { status: error.status, stderr: String(error.stderr) }
  }
}

function repoWithViolation(t) {
  return tempRepo(t, {
    'scripts/check-adaptation.js': readFileSync(join(repoRoot, 'scripts', 'check-adaptation.js'), 'utf8'),
    'skills/poteto-mode/SKILL.md': 'Pass `cwd: "<path>"` on `subagent`.\n',
  })
}

test('a symlinked script path still fails loudly', t => {
  const root = repoWithViolation(t)
  symlinkSync(join(root, 'scripts', 'check-adaptation.js'), join(root, 'ca-link.js'))
  const { status, stderr } = invokeScript([join(root, 'ca-link.js')])
  assert.equal(status, 1)
  assert.match(stderr, /^FAIL skills\/poteto-mode\/SKILL\.md: DSH subagent has no cwd parameter$/m)
})

test('an invocation through a symlinked repo dir still fails loudly', t => {
  const root = repoWithViolation(t)
  symlinkSync(root, join(root, 'repo-link'))
  const { status, stderr } = invokeScript([join(root, 'repo-link', 'scripts', 'check-adaptation.js')])
  assert.equal(status, 1)
  assert.match(stderr, /^FAIL skills\/poteto-mode\/SKILL\.md: DSH subagent has no cwd parameter$/m)
})

test('the repository root passes with zero hits', () => {
  assert.deepEqual(checkAdaptation(repoRoot), [])
})
