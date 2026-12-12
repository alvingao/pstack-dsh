import assert from 'node:assert/strict'
import test from 'node:test'
import { parseModeArgument, readModeState, renderReminder } from '../lib/mode.js'

function sessionWith(events) {
  return {
    seq: events.length,
    eventAt(seq) {
      return events[seq]
    },
  }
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
