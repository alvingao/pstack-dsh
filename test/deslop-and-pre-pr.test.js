import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { ROLE_ORDER } from '../lib/routes.js'
import { discoverSkills } from '../lib/skills.js'
import { withEnv } from './helpers/env.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const issueFiles = [
  'skills/deslop/SKILL.md',
  'skills/poteto-mode/SKILL.md',
  'skills/poteto-mode/playbooks/opening-a-pr.md',
  'skills/poteto-mode/playbooks/autonomous-run.md',
  'skills/poteto-mode/playbooks/autopilot-full.md',
]

test('deslop loads through discoverSkills and index.js provider.get', async () => {
  const candidate = discoverSkills(root).candidates.find(entry => entry.name === 'deslop')
  assert.ok(candidate, 'expected discoverSkills to find deslop')
  assert.deepEqual(candidate.invocation, { userInvocable: true, modelInvocable: false })
  await withEnv({ PSTACK_DSH_ROUTES: '/nonexistent/pstack-routes.json' }, async () => {
    let provider
    apply({ skills: { registerProvider(create) { provider = create({}) } }, inject() {}, on() {}, logger: { warn() {} } })
    const loaded = await provider.get(candidate)
    assert.equal(loaded.name, 'deslop')
    assert.equal(loaded.provider, 'pstack')
    assert.equal(loaded.source, 'bundled')
    assert.equal(loaded.resourceBase.kind, 'directory')
    const header = loaded.content.indexOf('pstack on DeepSeek Harness')
    const routes = loaded.content.indexOf('## pstack role routes')
    const body = loaded.content.indexOf('# Deslop')
    assert.ok(header !== -1 && routes !== -1 && body !== -1, 'expected header, routes, and body')
    assert.ok(header < routes, 'routes render after the header')
    assert.ok(routes < body, 'routes render before the skill body')
    const headerSection = loaded.content.slice(0, routes)
    assert.match(headerSection, /\/deslop/)
    assert.match(headerSection, /opening-a-pr\.md/)
    assert.doesNotMatch(headerSection, /Cursor-only steps \(Bugbot\b/)
  })
})

test('Issue #2 skills and playbooks keep links, playbooks, root refs, roles, and dashes clean', () => {
  for (const rel of issueFiles) {
    const path = join(root, rel)
    const text = readFileSync(path, 'utf8')
    assert.doesNotMatch(text, /[—–]/, `${rel} contains an em or en dash`)
    for (const match of text.matchAll(/\.\.\/[A-Za-z0-9._/-]+/g)) {
      assert.ok(existsSync(join(dirname(path), match[0].replace(/\.+$/, ''))), `${rel} broken link ${match[0]}`)
    }
    for (const match of text.matchAll(/playbooks\/([A-Za-z0-9._-]+)\.md/g)) {
      assert.ok(existsSync(join(root, 'skills', 'poteto-mode', 'playbooks', `${match[1]}.md`)), `${rel} missing playbook ${match[1]}`)
    }
    for (const match of text.matchAll(/<pstack-root>\/([A-Za-z0-9._/-]+)/g)) {
      assert.ok(existsSync(join(root, match[1].replace(/\.+$/, ''))), `${rel} broken <pstack-root>/ ref ${match[1]}`)
    }
    for (const match of text.matchAll(/`([a-z][a-z ,-]*)` role/g)) {
      assert.ok(ROLE_ORDER.includes(match[1]), `${rel} unknown role ${match[1]}`)
    }
  }
})

test('poteto-mode keeps the real-surface verification trigger on the shipping bullet', () => {
  const lines = readFileSync(join(root, 'skills', 'poteto-mode', 'SKILL.md'), 'utf8').split('\n')
  const line = lines.find(candidate => candidate.startsWith('- Shipping UI, IDE, or CLI work'))
  assert.ok(line, 'expected the shipping trigger bullet')
  assert.doesNotMatch(line, /show-me-your-work/)
  assert.match(line, /verify-\*/)
})

test('scripts/check-skills.js reports the bundled skill count', () => {
  const output = execFileSync(process.execPath, [join(root, 'scripts', 'check-skills.js')], { encoding: 'utf8' })
  assert.equal(output.trim(), 'ok: 61 skills')
})

test('Autopilot-full runs blind review after cleanup and before code-ready', () => {
  const autopilot = readFileSync(join(root, 'skills', 'poteto-mode', 'playbooks', 'autopilot-full.md'), 'utf8')
  const opening = readFileSync(join(root, 'skills', 'poteto-mode', 'playbooks', 'opening-a-pr.md'), 'utf8')

  assert.doesNotMatch(autopilot, /does not duplicate/)
  assert.doesNotMatch(opening, /Skip it[^\n]*Autopilot-full/)

  const phaseParagraph = autopilot.split('\n\n').find(block => block.includes('Open the PR early')) ?? ''
  assert.ok(phaseParagraph, 'expected step 2 phase paragraph to open the PR early')
  const cleanupPos = phaseParagraph.indexOf('cleanup passes')
  const loopPos = phaseParagraph.indexOf('pre-PR adversarial review-fix loop')
  const reportMatch = /report\w*\s+(?:the\s+)?code-ready\s+(?:head|SHA)/i.exec(phaseParagraph)
  assert.ok(cleanupPos !== -1, 'expected cleanup passes in step 2 phase paragraph')
  assert.ok(loopPos !== -1, 'expected pre-PR adversarial review-fix loop in step 2 phase paragraph')
  assert.ok(reportMatch, 'expected code-ready report in step 2 phase paragraph')
  assert.ok(cleanupPos < loopPos, 'cleanup passes must precede the blind review loop')
  assert.ok(loopPos < reportMatch.index, 'blind review loop must precede the code-ready report')

  assert.match(autopilot, /blind reviewers never (?:receive|get)[^\n.]*self-proof reports[^\n.]*verification receipts/i)
  assert.match(autopilot, /stop only that PR lane[\s\S]{0,600}other PR lanes continue/i)
  assert.match(opening, /Autopilot-full[^\n]*after the cleanup passes[^\n]*before (?:the )?code-ready/i)
})
