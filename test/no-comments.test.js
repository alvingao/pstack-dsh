import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { apply } from '../index.js'
import { ROLE_ORDER } from '../lib/routes.js'
import { discoverSkills } from '../lib/skills.js'
import { withEnv } from './helpers/env.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const briefPath = join(root, 'agents', 'comment-sicko.md')
const skillPath = join(root, 'skills', 'no-comments', 'SKILL.md')
const brief = readFileSync(briefPath, 'utf8')
const skill = readFileSync(skillPath, 'utf8')

function heading(text, title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`^${escaped}\\s*$`, 'm').exec(text)
  if (!match) return ''
  const rest = text.slice(match.index + match[0].length)
  const end = rest.search(/\n## /)
  return (end === -1 ? rest : rest.slice(0, end)).trim()
}

function item(section, number) {
  const match = new RegExp(`^${number}\\. `, 'm').exec(section)
  if (!match) return ''
  const rest = section.slice(match.index)
  const end = rest.search(/\n\d+\. /)
  return (end === -1 ? rest : rest.slice(0, end)).trim()
}

test('no-comments loads through discoverSkills and index.js provider.get', async () => {
  const candidate = discoverSkills(root).candidates.find(entry => entry.name === 'no-comments')
  assert.ok(candidate, 'expected discoverSkills to find no-comments')
  assert.deepEqual(candidate.invocation, { userInvocable: true, modelInvocable: false })
  await withEnv({ PSTACK_DSH_ROUTES: '/nonexistent/pstack-routes.json' }, async () => {
    let provider
    apply({ skills: { registerProvider(create) { provider = create({}) } }, inject() {}, on() {}, logger: { warn() {} } })
    const loaded = await provider.get(candidate)
    assert.equal(loaded.name, 'no-comments')
    assert.equal(loaded.resourceBase.kind, 'directory')
    assert.match(loaded.content, /pstack on DeepSeek Harness[\s\S]*pstack role routes[\s\S]*^## Steps$/m)
  })
})

test('comment-sicko brief defines read-only rules, callee verification, and 4-section report', () => {
  const callee = heading(brief, '## Callee verification')
  const report = heading(brief, '## Report')
  assert.ok(callee && report, 'expected ## Callee verification and ## Report sections')
  const preCallee = brief.slice(0, brief.search(/^## Callee verification$/m))
  assert.match(preCallee, /no read-only subagent mode/i)
  for (const tool of ['`read`', '`grep`', '`glob`', '`bash`']) assert.ok(preCallee.includes(tool), `missing ${tool}`)
  assert.match(preCallee, /never\b[^\n.]*\b(?:edit|write|apply_patch)\b/i)
  assert.equal(brief.split('Yes... Ha ha ha... Yes!').length, 2)
  assert.equal((preCallee.match(/^- /gm) ?? []).length, 5)
  assert.ok((preCallee.match(/## Callee verification/g) ?? []).length >= 3, 'rules must defer to ## Callee verification')
  assert.match(callee, /structural[\s\S]*implementation[\s\S]*callee[\s\S]*file:line[\s\S]*blocker[\s\S]*Section 1[\s\S]*unread/i)
  assert.match(report, /all four sections[\s\S]*order[\s\S]*`None\.`/i)
  assert.doesNotMatch(report, /^5\. /m)
  assert.match(item(report, 1), /file:line[\s\S]*deletion target[\s\S]*quoted[\s\S]*Section 4/i)
  assert.match(item(report, 2), /MUST KILL[\s\S]*callee[\s\S]*file:line/i)
  assert.match(item(report, 3), /keep-list skip[\s\S]*file:line[\s\S]*keep clause/i)
  assert.match(item(report, 4), /blocker[\s\S]*callee[\s\S]*call site[\s\S]*comment[\s\S]*unread/i)
})

test('no-comments skill defines anchored steps 1-6 with write guard and callee verification', () => {
  const steps = heading(skill, '## Steps')
  const [s1, s2, s3, s4, s5, s6] = [1, 2, 3, 4, 5, 6].map(n => item(steps, n))
  assert.match(heading(skill, '## Scope'), /merge base[\s\S]*git status --porcelain -uall/i)
  assert.match(s1, /`judgment and prose` role[\s\S]*seat 1[\s\S]*provider[\s\S]*model[\s\S]*reasoning_effort/i)
  assert.match(s1, /worker\.md[^\n]*line 1[\s\S]*comment-sicko\.md[^\n]*line 2/i)
  assert.match(s1, /no read-only subagent mode[\s\S]*`read`[\s\S]*`grep`[\s\S]*`glob`[\s\S]*`bash`/i)
  for (const cmd of ['`git status --porcelain -uall`', '`git diff`', '`git diff --cached`']) assert.ok(s1.split(cmd).length >= 3, `missing ${cmd} before/after`)
  assert.match(s2, /reject[\s\S]*stop[\s\S]*(?:never|do not)[^\n.]*git restore/i)
  assert.match(s2, /report-level rejection[\s\S]*fresh child[\s\S]*item-level/i)
  assert.match(s2, /callee[\s\S]*implementation[\s\S]*Step 5/i)
  assert.match(s3, /callee[\s\S]*architect/i)
  assert.match(s4, /Step 5[\s\S]*callee[\s\S]*behavioral assertion[\s\S]*revert/i)
  assert.match(s5, /approval[\s\S]*encode[\s\S]*delete/i)
  assert.match(s6, /deletion count[\s\S]*callee[\s\S]*blocker[\s\S]*encoding/i)
})

test('both files ban legacy contradictions, slash commands, Cursor terms, bad roles, and broken paths', () => {
  const bannedBrief = [/I touch comments/i, /I do not touch the code/i, /It never edits application code/i, /Name touched files/i, /Kill (?:them|it)/i, /kill the suppression/i, /the comment dies/i, /My kill ends there/i, /Our-code surprises die/i, /(?<!never\s)\b(?:call|use|run)\s+(?:the\s+)?`?(?:edit|write|apply_patch)`?\b/i, /\.\.\//]
  const bannedSkill = [/inspect\b[^\n.]*\bdiff\b/i, /Restore deletions/i, /do not restore/i, /restored comments/i, /Revert and rerun/i, /Reject application-code edits/i, /verify the child wrote nothing/i]
  for (const p of bannedBrief) assert.doesNotMatch(brief, p)
  for (const p of bannedSkill) assert.doesNotMatch(skill, p)
  for (const [path, text] of [[briefPath, brief], [skillPath, skill]]) {
    for (const p of [/[—–]/, /\b(?:subagent_type|run_in_background|git hash-object)\b/i, /\breadonly:\s*true\b/i, /\.cursor\//, /(?:^|[\s`(])\/(?:why|architect)\b/i]) assert.doesNotMatch(text, p, `${path} matched ${p}`)
    for (const m of text.matchAll(/`([a-z][a-z ,-]*)` role/g)) assert.ok(ROLE_ORDER.includes(m[1]), `${path} unknown role ${m[1]}`)
    for (const m of text.matchAll(/\.\.\/[A-Za-z0-9._/-]+/g)) assert.ok(existsSync(join(dirname(path), m[0].replace(/\.+$/, ''))), `${path} missing ${m[0]}`)
    const rootRefs = [...text.matchAll(/<pstack-root>\/([A-Za-z0-9._/-]+)/g)].map(m => m[1].replace(/\.+$/, ''))
    assert.ok(rootRefs.length > 0 && rootRefs.every(ref => existsSync(join(root, ref))), `${path} broken <pstack-root>/ ref`)
  }
  assert.ok((skill.match(/\.\.\/[A-Za-z0-9._/-]+/g) ?? []).length >= 5, 'expected bundled skill links in SKILL.md')
})
