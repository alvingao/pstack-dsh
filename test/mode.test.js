import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { parseModeArgument, readModeState, renderReminder } from '../lib/mode.js'
import { withEnv } from './helpers/env.js'

function sessionWith(events) {
  return {
    seq: events.length,
    eventAt(seq) {
      return events[seq]
    },
  }
}

function preStepWith(getWorkingDirectory) {
  let preStep
  apply({
    logger: { warn() {} },
    skills: { registerProvider() {} },
    inject(_names, callback) {
      callback({ commands: { register() {} } })
    },
    on(event, handler) {
      if (event === 'agent/pre-step') preStep = handler
    },
    get(name) {
      return name === 'workingDirectory' ? getWorkingDirectory() : undefined
    },
  })
  return preStep
}

const run = args => ({ type: 'command/run', data: { name: 'pstack-mode', args } })
const other = { type: 'user/message', data: {} }

test('parses the command grammar', () => {
  assert.equal(parseModeArgument(''), 'status')
  assert.equal(parseModeArgument(' on '), 'on')
  assert.equal(parseModeArgument('OFF'), 'off')
  assert.equal(parseModeArgument('status'), 'status')
  assert.equal(parseModeArgument('nope'), undefined)
})

test('the last on/off toggle wins and status does not change it', () => {
  assert.equal(readModeState(sessionWith([])), 'off')
  assert.equal(readModeState(sessionWith([other, run('on')])), 'on')
  assert.equal(readModeState(sessionWith([run('on'), other, run('status')])), 'on')
  assert.equal(readModeState(sessionWith([run('on'), run('off')])), 'off')
  assert.equal(readModeState(sessionWith([run('on'), run('off'), run('on')])), 'on')
  assert.equal(readModeState(sessionWith([run('garbage')])), 'off')
})

test('the reminder carries the mode, the skill path, and the routes', () => {
  const text = renderReminder({ root: '/opt/pstack', routes: '## pstack role routes\n- code: p/m' })
  assert.match(text, /pstack mode is on/)
  assert.match(text, /\/opt\/pstack\/skills\/poteto-mode\/SKILL\.md/)
  assert.match(text, /pstack role routes/)
})

test('the reminder carries the DSH harness pointer and the compact tool mapping', () => {
  const text = renderReminder({ root: '/opt/pstack', routes: '## pstack role routes\n- code: p/m' })
  assert.match(text, /\/opt\/pstack\/docs\/harness\/dsh\.md/)
  assert.match(text, /subagent/)
  assert.match(text, /no working-directory parameter, max delegation depth 1/)
  assert.match(text, /`bash`/)
  assert.match(text, /ask_user_question/)
  assert.match(text, /todo_write/)
})

test('the reminder reads the workspace route file', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'), { recursive: true })
  writeFileSync(
    join(workspace, '.dsh', 'pstack-models.json'),
    JSON.stringify({
      version: 1,
      routes: { 'feature, refactoring': { provider: 'p', model: 'workspace-model', reasoning_effort: 'high' } },
    }),
  )
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const decision = await preStepWith(() => ({ get: () => workspace }))(
      { agent: { session: sessionWith([run('on')]) }, step: 1, signal: { aborted: false } },
      async () => ({ kind: 'accept', messages: [] }),
    )
    const text = decision.messages.at(-1).content[0].text
    assert.match(text, /workspace-model/)
  })
})

test('the reminder falls back to the session header cwd when the workingDirectory service is unusable', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const directory of [home, workspace]) mkdirSync(join(directory, '.dsh'), { recursive: true })
  writeFileSync(
    join(home, '.dsh', 'pstack-models.json'),
    JSON.stringify({ version: 1, routes: { 'feature, refactoring': { provider: 'p', model: 'user-wide-model', reasoning_effort: 'high' } } }),
  )
  writeFileSync(
    join(workspace, '.dsh', 'pstack-models.json'),
    JSON.stringify({ version: 1, routes: { 'feature, refactoring': { provider: 'p', model: 'workspace-model', reasoning_effort: 'high' } } }),
  )
  const agent = { session: { ...sessionWith([run('on')]), header: { cwd: workspace } } }
  const brokenServices = [
    () => undefined,
    () => { throw new Error('workingDirectory is not declared') },
    () => ({ get: () => undefined }),
  ]
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    for (const getWorkingDirectory of brokenServices) {
      const decision = await preStepWith(getWorkingDirectory)(
        { agent, step: 1, signal: { aborted: false } },
        async () => ({ kind: 'accept', messages: [] }),
      )
      const text = decision.messages.at(-1).content[0].text
      assert.match(text, /workspace-model/)
      assert.doesNotMatch(text, /user-wide-model/)
    }
  })
})

test('the reminder shows the active profile line for a version-2 file', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'), { recursive: true })
  writeFileSync(
    join(workspace, '.dsh', 'pstack-models.json'),
    JSON.stringify({
      version: 2,
      activeProfile: 'large',
      profiles: { large: { budget: 'large', routes: { 'feature, refactoring': { provider: 'p', model: 'big', reasoning_effort: 'high' } } } },
    }),
  )
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const decision = await preStepWith(() => ({ get: () => workspace }))(
      { agent: { session: sessionWith([run('on')]) }, step: 1, signal: { aborted: false } },
      async () => ({ kind: 'accept', messages: [] }),
    )
    const text = decision.messages.at(-1).content[0].text
    assert.match(text, /Active profile: `large`\./)
    assert.match(text, /p\/big/)
  })
})

test('the reminder shows the no-profile body when no profile is active', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'), { recursive: true })
  writeFileSync(
    join(workspace, '.dsh', 'pstack-models.json'),
    JSON.stringify({
      version: 2,
      profiles: { large: { budget: 'large', routes: { 'feature, refactoring': { provider: 'p', model: 'big', reasoning_effort: 'high' } } } },
    }),
  )
  await withEnv({ PSTACK_DSH_ROUTES: undefined, HOME: home }, async () => {
    const decision = await preStepWith(() => ({ get: () => workspace }))(
      { agent: { session: sessionWith([run('on')]) }, step: 1, signal: { aborted: false } },
      async () => ({ kind: 'accept', messages: [] }),
    )
    const text = decision.messages.at(-1).content[0].text
    assert.match(text, /no profile is active, so no role routes apply/)
    assert.match(text, /Configure page/)
    assert.doesNotMatch(text, /p\/big/)
    assert.doesNotMatch(text, /Active profile/)
  })
})
