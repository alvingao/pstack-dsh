import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MODE_COMMAND,
  PROFILE_COMMAND,
  PSTACK_PROJECTION_KEY,
  applySessionState,
  createInitialState,
  parseModeArgument,
  parseProfileArgument,
  pstackProjectionDefinition,
  readModeState,
  readSessionProfile,
  stateSchema,
  viewSchema,
  viewOfState,
} from '../lib/session-state.js'

let commandSequence = 0
function run(name, args) {
  commandSequence += 1
  return { type: 'command/run', data: { commandId: `cmd-${commandSequence}`, name, args, source: { kind: 'user' } } }
}
const modeRun = args => run(MODE_COMMAND, args)
const profileRun = args => run(PROFILE_COMMAND, args)
const done = (target, kind) => ({
  type: 'command/done',
  data: { commandId: target.data === undefined ? target.commandId : target.data.commandId, kind },
})
const other = { type: 'user/message', data: {} }
const fold = events => events.reduce(applySessionState, createInitialState())

function sessionFrom(events) {
  return {
    seq: events.length,
    eventAt: index => events[index],
    readEvents: async () => events,
  }
}

test('the projection definition exposes its key, version, schemas, and initial view', () => {
  assert.equal(pstackProjectionDefinition.key, PSTACK_PROJECTION_KEY)
  assert.equal(pstackProjectionDefinition.key, 'pstack')
  assert.ok(Number.isSafeInteger(pstackProjectionDefinition.stateVersion))
  assert.ok(pstackProjectionDefinition.stateVersion >= 0)
  assert.equal(typeof pstackProjectionDefinition.init, 'function')
  assert.equal(typeof pstackProjectionDefinition.apply, 'function')
  assert.equal(typeof pstackProjectionDefinition.wire.view, 'function')
  assert.equal(pstackProjectionDefinition.wire.viewSchema, viewSchema)
  const initial = pstackProjectionDefinition.init()
  assert.deepEqual(pstackProjectionDefinition.wire.view(initial), { mode: 'off', pickedProfile: null })
})

test('mode follows the last on/off run immediately and ignores status, invalid, and irrelevant events', () => {
  let state = createInitialState()
  const initialView = viewOfState(state)
  assert.equal(applySessionState(state, other), state)
  assert.equal(applySessionState(state, modeRun('status')), state)
  assert.equal(applySessionState(state, modeRun('bogus')), state)
  assert.equal(applySessionState(state, modeRun('')), state)

  const on = applySessionState(state, modeRun(' ON '))
  assert.notEqual(on, state)
  assert.equal(viewOfState(on).mode, 'on')
  assert.deepEqual(viewOfState(on), { mode: 'on', pickedProfile: null })
  assert.notEqual(viewOfState(on), initialView)

  const off = applySessionState(on, modeRun('off'))
  assert.equal(viewOfState(off).mode, 'off')
  const onAgain = applySessionState(applySessionState(off, modeRun('on')), modeRun('off'))
  assert.equal(viewOfState(onAgain).mode, 'off')

  state = applySessionState(createInitialState(), modeRun('on'))
  assert.equal(applySessionState(state, modeRun('on')), state, 'a repeated same-mode toggle keeps the state reference')
  assert.equal(applySessionState(state, modeRun('status')), state)
  assert.equal(applySessionState(state, modeRun('off')).mode, 'off')
})

test('profile runs stay internal while pending and keep the same wire view object', () => {
  const initial = createInitialState()
  const initialView = viewOfState(initial)
  const pending = applySessionState(initial, profileRun(' small'))
  assert.notEqual(pending, initial, 'the pending run changes internal state')
  assert.deepEqual(viewOfState(pending), { mode: 'off', pickedProfile: null })
  assert.equal(viewOfState(pending), initialView, 'pending-only changes reuse the view reference')
  assert.equal(viewOfState(pending), viewOfState(initial))

  const ignoredStatus = applySessionState(pending, profileRun(' status '))
  assert.equal(ignoredStatus, pending, 'status runs do not change state')
  const ignoredEmpty = applySessionState(pending, profileRun('   '))
  assert.equal(ignoredEmpty, pending, 'empty runs report status and do not change state')

  const settled = applySessionState(pending, done(pending.pending[0], 'success'))
  assert.equal(settled.pickedProfile, 'small')
  assert.deepEqual(viewOfState(settled), { mode: 'off', pickedProfile: 'small' })
  assert.notEqual(viewOfState(settled), initialView)
})

test('profile done errors and unmatched done events keep previous state references and picks', () => {
  const pending = applySessionState(createInitialState(), profileRun(' small'))
  const runEvent = pending.pending[0]
  const failed = applySessionState(pending, done(runEvent, 'error'))
  assert.notEqual(failed, pending)
  assert.equal(failed.pickedProfile, null)
  assert.equal(failed.pending.length, 0)
  assert.equal(viewOfState(failed), viewOfState(pending))

  const unknownDone = { type: 'command/done', data: { commandId: 'missing', kind: 'success' } }
  assert.equal(applySessionState(failed, unknownDone), failed)
  assert.equal(applySessionState(failed, other), failed)
})

test('a later failed or unsettled profile run keeps the earlier successful pick', () => {
  const first = profileRun(' small')
  const second = profileRun(' large')
  let state = fold([first, done(first, 'success')])
  assert.equal(state.pickedProfile, 'small')
  const failed = applySessionState(state, applySessionState(state, second))
  const afterSecond = applySessionState(failed, done(second, 'error'))
  assert.equal(afterSecond.pickedProfile, 'small', 'a later error keeps the earlier pick')
  assert.equal(afterSecond.pending.length, 0)

  const pendingLater = applySessionState(state, second)
  assert.equal(pendingLater.pickedProfile, 'small', 'an unsettled later run does not count')
  const succeededLater = applySessionState(pendingLater, done(second, 'success'))
  assert.equal(succeededLater.pickedProfile, 'large', 'settling the later run makes it win')
})

test('out-of-order completion still chooses the last successful run in log order', () => {
  const first = profileRun(' small')
  const second = profileRun(' large')
  let state = fold([first, second])
  const viewBefore = viewOfState(state)
  const secondDone = applySessionState(state, done(second, 'success'))
  assert.equal(secondDone.pickedProfile, 'large')
  const viewAfterSecond = viewOfState(secondDone)
  const firstDone = applySessionState(secondDone, done(first, 'success'))
  assert.equal(firstDone.pickedProfile, 'large', 'the earlier run settling later does not override')
  assert.equal(firstDone.pending.length, 0)
  assert.equal(viewOfState(firstDone), viewAfterSecond, 'only internal state changed')
  assert.notEqual(viewOfState(firstDone), viewBefore)
})

test('profile off clears only when it settles success and later runs preserve log order', () => {
  const pick = profileRun(' small')
  const off = profileRun('off')
  let state = fold([pick, done(pick, 'success'), off])
  assert.equal(state.pickedProfile, 'small')
  state = applySessionState(state, done(off, 'success'))
  assert.equal(state.pickedProfile, null)
  assert.deepEqual(viewOfState(state), { mode: 'off', pickedProfile: null })

  const earlier = profileRun(' large')
  const laterOff = profileRun('off')
  const laterPick = profileRun(' tiny')
  state = fold([earlier, laterOff, laterPick])
  state = applySessionState(state, done(laterPick, 'success'))
  assert.equal(state.pickedProfile, 'tiny')
  state = applySessionState(state, done(laterOff, 'success'))
  assert.equal(state.pickedProfile, 'tiny', 'an earlier off settling later does not clear a later successful pick')
  state = applySessionState(state, done(earlier, 'success'))
  assert.equal(state.pickedProfile, 'tiny')
})

test('a profile pick keeps trimmed case and inner spaces', () => {
  const event = profileRun('  Large  Profile 2  ')
  const state = applySessionState(applySessionState(createInitialState(), event), done(event, 'success'))
  assert.equal(state.pickedProfile, 'Large  Profile 2')
})

test('mode and profile state share one fold without interfering', () => {
  const pick = profileRun(' small')
  let state = applySessionState(createInitialState(), pick)
  const viewPending = viewOfState(state)
  state = applySessionState(state, modeRun('on'))
  assert.deepEqual(viewOfState(state), { mode: 'on', pickedProfile: null })
  assert.notEqual(viewOfState(state), viewPending)
  const beforeSettled = state
  const settled = applySessionState(state, done(pick, 'success'))
  assert.deepEqual(viewOfState(settled), { mode: 'on', pickedProfile: 'small' })
  assert.deepEqual(settled.pending, [])
  assert.equal(beforeSettled.mode, 'on')
})

test('stateSchema and viewSchema validate shapes and reject wrong types', () => {
  const pick = profileRun(' small')
  const state = fold([modeRun('on'), pick])
  const clone = JSON.parse(JSON.stringify(state))
  assert.deepEqual(stateSchema.parse(clone), state)
  const view = viewOfState(state)
  assert.deepEqual(viewSchema.parse(view), { mode: 'on', pickedProfile: null })
  assert.deepEqual(viewSchema.parse({ mode: 'off', pickedProfile: 'small' }), { mode: 'off', pickedProfile: 'small' })

  const badStates = [
    null,
    [],
    'state',
    { ...clone, mode: 'maybe' },
    { ...clone, mode: 1 },
    { ...clone, pickedProfile: 42 },
    { ...clone, pickedProfile: {} },
    { ...clone, pickedProfile: null, pending: null },
    { ...clone, pending: [{ commandId: 1, profile: 'small' }] },
    { ...clone, pending: [{ commandId: 'c', profile: 1, order: 1 }] },
    { ...clone, pending: [{ commandId: 'c', profile: null, order: 0 }] },
    { ...clone, pending: [{ commandId: 'c', profile: null, order: 1, extra: true }] },
    { ...clone, pickedOrder: -1 },
    { ...clone, nextOrder: 0 },
    { ...clone, pickedOrder: 5, nextOrder: 5 },
    { ...clone, extra: true },
    (() => { const copy = { ...clone }; delete copy.pending; return copy })(),
  ]
  for (const bad of badStates) {
    assert.throws(() => stateSchema.parse(bad), /invalid pstack projection/, JSON.stringify(bad))
  }

  const badViews = [
    null,
    [],
    { mode: 'on' },
    { mode: 'on', pickedProfile: null, extra: true },
    { mode: 'maybe', pickedProfile: null },
    { mode: 'off', pickedProfile: 1 },
    { mode: 'off', pickedProfile: {} },
  ]
  for (const bad of badViews) {
    assert.throws(() => viewSchema.parse(bad), /invalid pstack projection/, JSON.stringify(bad))
  }
})

test('status reads and the projection fold agree on the same events', async () => {
  const on = modeRun('on')
  const statusMode = modeRun('status')
  const pick = profileRun(' profile 2 ')
  const failed = profileRun(' huge')
  const offRun = profileRun('off')
  const pickAgain = profileRun(' Large')
  const events = [on, statusMode, pick, other, done(failed, 'error'), failed, done(pick, 'success'), offRun, done(offRun, 'success'), pickAgain, done(pickAgain, 'success')]
  const state = fold(events)
  assert.deepEqual(viewOfState(state), { mode: 'on', pickedProfile: 'Large' })
  assert.equal(readModeState(sessionFrom(events)), state.mode)
  assert.equal(await readSessionProfile(sessionFrom(events)), state.pickedProfile)
  assert.equal(await readSessionProfile(undefined), undefined)
  assert.equal(readModeState(undefined), 'off')
  assert.equal(readModeState({ seq: undefined }), 'off')
})

test('command parsing helpers keep their grammar', () => {
  assert.equal(parseModeArgument(''), 'status')
  assert.equal(parseModeArgument(' ON '), 'on')
  assert.equal(parseModeArgument('nope'), undefined)
  assert.equal(parseProfileArgument(''), 'status')
  assert.equal(parseProfileArgument(' a  b '), 'a  b')
})
