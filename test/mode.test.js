import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { parseModeArgument, readModeState, renderReminder } from '../lib/mode.js'

function sessionWith(events) {
  return {
    seq: events.length,
    eventAt(seq) {
      return events[seq]
    },
  }
}

function preStepWith(cwd) {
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
      return name === 'workingDirectory' ? { get: () => cwd } : undefined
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

test('the reminder reads the workspace route file', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  mkdirSync(join(workspace, '.dsh'), { recursive: true })
  writeFileSync(
    join(workspace, '.dsh', 'pstack-models.json'),
    JSON.stringify({
      version: 1,
      routes: { 'feature, refactoring': { provider: 'p', model: 'workspace-model', reasoning_effort: 'high' } },
    }),
  )
  const savedHome = process.env.HOME
  const savedRoutes = process.env.PSTACK_DSH_ROUTES
  process.env.HOME = home
  delete process.env.PSTACK_DSH_ROUTES
  try {
    const decision = await preStepWith(workspace)(
      { agent: { session: sessionWith([run('on')]) }, step: 1, signal: { aborted: false } },
      async () => ({ kind: 'accept', messages: [] }),
    )
    const text = decision.messages.at(-1).content[0].text
    assert.match(text, /workspace-model/)
  } finally {
    if (savedHome === undefined) delete process.env.HOME
    else process.env.HOME = savedHome
    if (savedRoutes !== undefined) process.env.PSTACK_DSH_ROUTES = savedRoutes
  }
})
