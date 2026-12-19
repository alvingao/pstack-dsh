import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseProfileArgument, readSessionProfile } from '../lib/mode.js'
import { renderRoutes } from '../lib/routes.js'

function sessionWith(events) {
  return {
    seq: events.length,
    eventAt(seq) {
      return events[seq]
    },
  }
}

const pick = args => ({ type: 'command/run', data: { name: 'pstack-profile', args } })
const mode = args => ({ type: 'command/run', data: { name: 'pstack-mode', args } })
const other = { type: 'user/message', data: {} }

const LARGE = { budget: 'large', routes: { 'bug-fix': { provider: 'p', model: 'big', reasoning_effort: 'max' } } }
const SMALL = { budget: 'small', routes: { 'bug-fix': { provider: 'p', model: 'tiny', reasoning_effort: 'low' } } }

function routesFileFor(t, config) {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-profile-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify(config))
  return file
}

test('parses the profile command grammar without lowering names', () => {
  assert.equal(parseProfileArgument(''), 'status')
  assert.equal(parseProfileArgument(' status '), 'status')
  assert.equal(parseProfileArgument(' off'), 'off')
  assert.equal(parseProfileArgument(' Large'), 'Large')
  assert.equal(parseProfileArgument(' a b'), undefined)
})

test('the last profile pick wins and status leaves it alone', () => {
  assert.equal(readSessionProfile(undefined), undefined)
  assert.equal(readSessionProfile(sessionWith([])), undefined)
  assert.equal(readSessionProfile(sessionWith([pick(' small')])), 'small')
  assert.equal(readSessionProfile(sessionWith([pick(' small'), other, pick(' large')])), 'large')
  assert.equal(readSessionProfile(sessionWith([pick(' small'), pick(' status'), pick('')])), 'small')
})

test('off clears the pick, other commands do not count, and a usage error keeps the earlier pick', () => {
  assert.equal(readSessionProfile(sessionWith([pick(' small'), pick(' off')])), undefined)
  assert.equal(readSessionProfile(sessionWith([pick(' small'), pick(' off'), pick(' status')])), undefined)
  assert.equal(readSessionProfile(sessionWith([mode(' on'), other])), undefined)
  assert.equal(readSessionProfile(sessionWith([pick(' a b')])), undefined)
  assert.equal(readSessionProfile(sessionWith([pick(' small'), pick(' a b')])), 'small')
})

test('a profile pick keeps its case', () => {
  assert.equal(readSessionProfile(sessionWith([pick(' Large')])), 'Large')
})

test('a session profile renders its own routes, budget, and the chosen-for-this-session line', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'small')
  assert.match(text, /Active profile: `small`\./)
  assert.match(text, /Chosen for this session only\. Other sessions use `large`\./)
  assert.match(text, /bug-fix.*p\/tiny at effort low/)
  assert.match(text, /Budget: small\./)
  assert.doesNotMatch(text, /p\/big/)
  assert.doesNotMatch(text, /Budget: large/)
})

test('a session profile that equals the active profile still says it was chosen', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'large')
  assert.match(text, /Active profile: `large`\./)
  assert.match(text, /Chosen for this session only\. Other sessions use `large`\./)
})

test('the chosen-for-this-session line says when the file has no active profile', t => {
  const file = routesFileFor(t, { version: 2, profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'small')
  assert.match(text, /Active profile: `small`\./)
  assert.match(text, /Chosen for this session only\. Other sessions follow the file, which has no active profile\./)
})

test('a session profile the file no longer holds falls back to the active profile with a note', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'huge')
  assert.match(text, /Active profile: `large`\./)
  assert.match(text, /This session chose `huge`, which this file no longer holds\. It follows the file's active profile\./)
  assert.match(text, /bug-fix.*p\/big at effort max/)
  assert.match(text, /Budget: large\./)
  assert.doesNotMatch(text, /p\/tiny/)
})

test('a stale session profile also notes itself under the no-profile body', t => {
  const file = routesFileFor(t, { version: 2, profiles: { small: SMALL } })
  const text = renderRoutes(file, 'huge')
  assert.match(text, /no profile is active, so no role routes apply/)
  assert.match(text, /This session chose `huge`, which this file no longer holds\./)
})

test('without a session profile the output is unchanged', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const expected = [
    '## pstack role routes',
    '',
    `From \`${file}\`:`,
    'Active profile: `large`.',
    '',
    '- `bug-fix`: p/big at effort max',
    '',
    'Budget: large.',
    '',
    "Pass a role's `provider`, `model`, and `reasoning_effort` together on its `subagent` call. Omit all three for `inherit-parent`. Never pass a route this section does not list.",
  ].join('\n')
  assert.equal(renderRoutes(file), expected)
  assert.equal(renderRoutes(file, undefined), expected)
  assert.doesNotMatch(renderRoutes(file), /Chosen for this session|no longer holds/)
})

test('an unreadable file keeps its text whatever the session profile', () => {
  const file = join(tmpdir(), 'pstack-profile-does-not-exist.json')
  assert.match(renderRoutes(file, 'small'), /No readable/)
  assert.doesNotMatch(renderRoutes(file, 'small'), /no longer holds/)
  assert.equal(renderRoutes(file, 'small'), renderRoutes(file))
})
