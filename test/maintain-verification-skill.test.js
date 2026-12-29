import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

test('maintain-verification-skill bounds the live pass by the target skill budget', () => {
  const lines = readFileSync(join(root, 'skills', 'maintain-verification-skill', 'SKILL.md'), 'utf8').split('\n')
  const line = lines.find(candidate => candidate.startsWith('4. **Live pass.**'))
  assert.ok(line, 'expected the Live pass step')
  assert.match(line, /needs no route attempted/, 'expected the budget case to need no route attempted')
  assert.match(line, /map does not record .+ per feature/, 'expected no per-feature map record for the budget case')
  assert.match(line, /budget or hold the target skill states bounds the obligation/)
  assert.match(line, /`verified-unreachable` with that prerequisite/)
  assert.match(line, /four invariants/)
  assert.match(line, /\(4\) a budget the target skill states is enforced by a script, not by the agent's counting/)
  assert.doesNotMatch(line, /three invariants/)
})
