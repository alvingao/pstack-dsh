import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { parseFrontmatter } from '../lib/skills.js'
import { ROLE_ORDER } from '../lib/routes.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const briefPath = join(root, 'agents', 'comment-sicko.md')
const skillPath = join(root, 'skills', 'no-comments', 'SKILL.md')
const brief = readFileSync(briefPath, 'utf8')
const skill = readFileSync(skillPath, 'utf8')
const OPENING_LINE = 'Yes... Ha ha ha... Yes!'
const READ_ONLY_TOOLS = ['`read`', '`grep`', '`glob`', '`bash`']
const STRUCTURAL_FORMS = [
  ['removing a branch', /remov(?:es|ing) a branch/],
  ['simplifying or deleting a guard', /simplif(?:ies|ying) or delet(?:es|ing) a guard/],
  ['reordering calls', /reorder(?:s|ing) calls/],
  ['extracting or merging code', /extract(?:s|ing) or merg(?:es|ing) code/],
]
const CALL_FLOW_FORMS = [
  ['deleting a dead path', /delet(?:es|ing) a dead path/],
  ['dropping a parameter', /drop(?:s|ping) a parameter/],
  ['switching APIs', /switch(?:es|ing) APIs/],
]
const CALLEE_HAZARDS = [
  ['hidden side effect', /hidden side effect/],
  ['state mutation', /state mutation/],
  ['contract regression or contract constraint', /contract regression|contract constraint/],
]

function has(text, phrase) {
  assert.ok(text.includes(phrase), `expected "${phrase}"`)
}

function omits(text, phrase) {
  assert.ok(!text.toLowerCase().includes(phrase.toLowerCase()), `expected no "${phrase}"`)
}

function heading(text, title) {
  const at = text.indexOf(title)
  if (at === -1) return ''
  const rest = text.slice(at + title.length)
  const end = rest.indexOf('\n## ')
  return end === -1 ? rest : rest.slice(0, end)
}

function step(number) {
  const at = skill.indexOf(`\n${number}. `)
  if (at === -1) return ''
  const rest = skill.slice(at + 1)
  const end = rest.search(/\n\d\. /)
  return end === -1 ? rest : rest.slice(0, end)
}

const calleeSection = heading(brief, '## Callee verification')
const reportSection = heading(brief, '## Report')
const scopeSection = heading(skill, '## Scope')
const step1 = step(1)
const step2 = step(2)
const step3 = step(3)
const step4 = step(4)
const step5 = step(5)
const step6 = step(6)

test('comment-sicko brief declares a strictly read-only DSH audit role', () => {
  assert.match(brief, /read-only/)
  assert.match(brief, /`subagent`/)
  assert.match(brief.toLowerCase(), /no read-only subagent mode/)
  for (const tool of READ_ONLY_TOOLS) {
    has(brief, tool)
  }
  assert.match(brief, /`git (?:diff|log|show|status)`/)
  has(brief, 'Never call `edit`, `write`, or `apply_patch`.')
  has(brief, 'Never run a shell command that mutates a file.')
  has(brief, 'Comment Sicko never edits any file, comments or application code.')
  has(brief, 'I never edit or write any file.')
})

test('comment-sicko brief states the parent-side write check over status, diffs, and hashes', () => {
  has(
    brief,
    'The parent applies all accepted edits and checks working-tree status, staged and unstaged diffs, and untracked file hashes afterward to confirm no writes occurred.',
  )
})

test('comment-sicko brief scopes the fallback audit to the merge-base diff with untracked files', () => {
  has(brief, 'Feed me the parent-scoped files or diff.')
  has(brief, 'I audit the diff against the merge base with the base branch, default `main`, including working-tree edits and untracked files')
})

test('comment-sicko brief carries no direct-edit or kill phrasing', () => {
  for (const phrase of [
    'It never edits application code',
    'I do not touch the code',
    'I touch comments',
    'Name touched files',
    'Kill them',
    'Kill it',
    'kill the suppression',
    'the comment dies',
    'My kill ends there',
    'Our-code surprises die',
  ]) {
    omits(brief, phrase)
  }
})

test('comment-sicko brief keeps one opening line and the five keep-list exceptions', () => {
  assert.equal(brief.split(OPENING_LINE).length, 2)
  has(brief, `My first output when spawned is exactly this.\n\n${OPENING_LINE}`)
  for (const item of [
    'Legal or license headers',
    'external dependency',
    'prettier-ignore',
    'public API contract',
    'Issue or RFC links',
  ]) {
    has(brief, item)
  }
  const keepListStart = brief.indexOf('Only these exceptions get to crawl away.')
  const keepListEnd = brief.indexOf('That list is my only leash.')
  assert.ok(keepListStart !== -1, 'expected the keep-list introduction')
  assert.ok(keepListEnd > keepListStart, 'expected the keep-list closing')
  const keepList = brief.slice(keepListStart, keepListEnd)
  assert.equal((keepList.match(/^- /gm) ?? []).length, 5)
})

test('comment-sicko report follows the opening line with exactly four sections', () => {
  assert.ok(reportSection.length > 0, 'expected the report section')
  has(reportSection, 'After that opening line, report only these four sections.')
  for (const number of [1, 2, 3, 4]) {
    assert.match(reportSection, new RegExp(`^${number}\\. `, 'm'))
  }
  assert.doesNotMatch(reportSection, /^5\. /m)
  omits(reportSection, OPENING_LINE)
})

test('comment-sicko report section one quotes comment text with file and line', () => {
  assert.ok(reportSection.length > 0, 'expected the report section')
  assert.match(brief, /MUST KILL/)
  assert.match(brief, /file:line/)
  assert.match(brief, /deletion target/i)
  has(reportSection, 'grouped by audited file')
  has(reportSection, 'with the quoted comment text')
  has(reportSection, 'or the exact line range for multi-line comments')
  has(reportSection, 'the total target count')
})

test('comment-sicko report section two cites every involved callee or notes none', () => {
  assert.ok(reportSection.length > 0, 'expected the report section')
  has(reportSection, 'callee `file:line` citations for every involved callee')
  has(reportSection, 'or a note that no callees are involved')
  has(reportSection, 'for any structural or control-flow change')
})

test('comment-sicko report section four carries the callee verification blockers', () => {
  assert.ok(reportSection.length > 0, 'expected the report section')
  has(reportSection, '4. Callee verification blockers.')
  has(reportSection, 'Own-code callee surprises')
  has(reportSection, "each with the callee's `file:line`")
  has(reportSection, 'without a safe in-scope reshape')
  has(reportSection, 'any unread callees')
})

test('comment-sicko callee verification covers every structural category and hazard', () => {
  assert.ok(calleeSection.length > 0, 'expected the callee verification section')
  assert.match(calleeSection, /is structural when it changes calls or control flow/)
  for (const [label, pattern] of STRUCTURAL_FORMS) {
    assert.match(calleeSection, pattern, `callee section must name ${label}`)
  }
  for (const [label, pattern] of CALL_FLOW_FORMS) {
    assert.match(calleeSection, pattern, `callee section must name ${label}`)
  }
  for (const [label, pattern] of CALLEE_HAZARDS) {
    assert.match(calleeSection, pattern, `callee section must name ${label}`)
  }
  has(calleeSection, 'read the actual implementation of every callee')
  has(calleeSection, "cite each callee's exact `file:line`")
  has(calleeSection, 'no unaddressed hidden side effect, state mutation, or contract regression')
})

test('comment-sicko callee verification blocks unsafe structural changes and reports blockers', () => {
  assert.ok(calleeSection.length > 0, 'expected the callee verification section')
  has(calleeSection, 'I propose no unsafe structural change.')
  has(calleeSection, 'I report the own-code callee surprise as a callee verification blocker')
  has(calleeSection, 'only when the callee itself is in scope and cited')
  has(calleeSection, 'keep-list exception 2 applies and the comment is a verified keep')
  has(calleeSection, 'I report the unread callee as a callee verification blocker')
  omits(calleeSection, 'I do not recommend removing that guard or branch')
})

test('comment-sicko brief follows the why skill at the pstack root, not a relative path', () => {
  has(brief, '`<pstack-root>/skills/why/SKILL.md`')
  has(brief, 'where `<pstack-root>` is the absolute pstack base directory from the path used to read this brief')
  omits(brief, '../skills/why/SKILL.md')
  assert.ok(!/`\/why`/.test(brief), 'brief must not point at the /why command')
})

test('no-comments skill keeps valid frontmatter', () => {
  const { data, body } = parseFrontmatter(skill)
  assert.equal(data.name, 'no-comments')
  assert.equal(String(data['disable-model-invocation']).trim().toLowerCase(), 'true')
  assert.ok(typeof data.description === 'string')
  assert.ok(data.description.trim().length > 10)
  assert.ok(body.trim().length > 0)
})

test('no-comments scope falls back to the merge-base diff and passes untracked paths', () => {
  assert.ok(scopeSection.length > 0, 'expected the scope section')
  has(scopeSection, "Use the caller's files or diff.")
  has(scopeSection, 'the diff against the merge base with the base branch, default `main`')
  has(scopeSection, 'including working-tree edits and untracked files from `git status --porcelain -uall`')
  has(scopeSection, 'and pass those untracked paths explicitly to the child')
})

test('no-comments step 1 routes the child through the judgment and prose role', () => {
  assert.ok(step1.length > 0, 'expected step 1')
  has(step1, 'the `judgment and prose` role route')
  has(step1, "`provider`, `model`, and `reasoning_effort` together")
  has(step1, 'omit all three when the role is unset or `inherit-parent`')
  assert.match(step1, /Subagents section/)
  assert.match(step1, /\.\.\/poteto-mode\/SKILL\.md/)
})

test('no-comments step 1 falls back to seat 1 when the header lists multiple seats', () => {
  assert.ok(step1.length > 0, 'expected step 1')
  has(step1, 'If the header lists multiple seats for that role, use seat 1.')
})

test('no-comments step 1 opens the kickoff with the brief, worker.md first under poteto-mode', () => {
  assert.ok(step1.length > 0, 'expected step 1')
  has(step1, 'Start the prompt with `Read <pstack-root>/agents/comment-sicko.md before anything else.`')
  has(step1, 'the absolute pstack root the skill loader printed')
  has(step1, '`Read <pstack-root>/skills/poteto-mode/worker.md before anything else.` on line 1')
  has(step1, '`Read <pstack-root>/agents/comment-sicko.md before anything else.` on line 2')
  omits(step1, 'must not read')
  omits(step1, 'need not read')
})

test('no-comments step 1 restricts the child to read-only tools', () => {
  assert.ok(step1.length > 0, 'expected step 1')
  assert.match(skill.toLowerCase(), /no read-only subagent mode/)
  has(step1, 'may use only `read`, `grep`, `glob`, and read-only `bash`')
  has(step1, 'must never edit or write any file')
  assert.match(step1, /Do not restate Comment Sicko's comment rules/)
})

test('no-comments step 1 captures the pre-audit state unconditionally and rechecks it', () => {
  assert.ok(step1.length > 0, 'expected step 1')
  has(step1, 'Capture the pre-audit state unconditionally')
  for (const command of ['`git status --porcelain -uall`', '`git diff`', '`git diff --cached`', '`git hash-object`']) {
    has(step1, command)
  }
  omits(step1, 'When uncommitted work may exist')
  has(step1, 're-run the exact same checks')
  has(step1, 'verify the child wrote nothing')
})

test('no-comments step 2 separates report-level rejection from item-level triage', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  assert.match(skill, /Inspect the report/)
  has(step2, 'When the working tree is unchanged, a report-level rejection throws out the whole report')
  has(step2, 'reruns one fresh child with the failure named')
  has(step2, 'Reject a second bad report, report it open, and fail `/no-comments`.')
  has(step2, 'a required report section is missing')
  has(step2, 'the report systematically escapes the scope')
  has(step2, 'a structural `MUST KILL` flag omits callee `file:line` citations for involved callees without stating that no callees are involved')
  omits(skill, 'systemically')
  has(step2, 'Item-level triage rejection')
  has(step2, 'records it with its reason for Step 6, without rerunning the whole audit')
  has(step2, 'out-of-scope or invalid target')
  has(step2, 'exception-protected deletion target')
  has(step2, 'misstated `MUST KILL` reason')
  has(step2, 'treats kept intentional code as guilty')
  has(step2, 'refuted by direct callee verification')
})

test('no-comments step 2 stops and reports on any post-audit working-tree difference', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  has(step2, 'If the post-audit working-tree check detects any created, modified, or deleted file')
  has(step2, 'whether tracked, staged, or pre-audit untracked')
  has(step2, 'reject the report, stop immediately')
  has(step2, 'list every changed path with its pre-audit and post-audit status and hashes')
  has(step2, 'and fail `/no-comments`')
  has(step2, 'Never auto-delete newly created files')
  has(step2, 'or run a destructive `git restore` over a shared checkout')
  has(step2, 'because DSH subagents run asynchronously and a difference may include concurrent user edits')
  omits(step2, 'delete any newly created untracked file')
  omits(step2, 'revert writes to tracked files that were clean pre-audit')
  omits(step2, 'working-tree corruption')
  omits(step2, 'safe cleanup')
})

test('no-comments step 2 verifies callee sources before structural refactors', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  has(step2, "read every involved callee's implementation directly")
  has(step2, 'confirm the proposed refactor causes no hidden side effect, state mutation, or contract regression')
  for (const [label, pattern] of STRUCTURAL_FORMS) {
    assert.match(step2, pattern, `step 2 must name ${label}`)
  }
  for (const [label, pattern] of CALL_FLOW_FORMS) {
    assert.match(step2, pattern, `step 2 must name ${label}`)
  }
  for (const [label, pattern] of CALLEE_HAZARDS) {
    assert.match(step2, pattern, `step 2 must name ${label}`)
  }
})

test('no-comments step 2 rejects unread or unsafe callee refactors and routes kept guards', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  has(step2, 'whose callee implementation you cannot read directly')
  has(step2, 'would bypass or break a callee')
  has(step2, 'such as removing a required guard or branch, or unsafely reordering, extracting, or merging calls')
  has(step2, 'Treat proven external constraints as verified keeps')
  has(step2, 'keep existing guards and call order intact')
  has(step2, "route any explanatory comment on that kept guard to Step 5's encode-then-delete decision")
  has(step2, 'instead of deleting it in Step 4')
})

test('no-comments step 2 keeps our-code reshape flags actionable', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  has(step2, 'Reshape flags on in-scope our-code surprises stay actionable')
  has(step2, 'provided the refactor fixes the surprise safely instead of bypassing a needed guard')
  has(step2, 'Do not convert those comments into keeps')
  has(step2, 'A keep survives only with proof it is about something we cannot change')
})

test('no-comments step 2 rejects an in-scope deletion only with proof or a Step 5 deferral', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  has(step2, 'Reject a valid, in-scope proposed deletion target only with an exact keep-list exception and scoped proof.')
  has(step2, 'Defer explanatory comments on guards kept for out-of-scope or unread callees to Step 5.')
})

test('no-comments step 2 audits suppressions, traces thin claims, and resolves ambiguity', () => {
  assert.ok(step2.length > 0, 'expected step 2')
  has(step2, 'Audit the scope for missed lint and TypeScript suppressions')
  has(step2, 'Correctness or safety suppressions stay actionable `MUST KILL`s')
  has(step2, 'follow the **why** skill (`../why/SKILL.md`)')
  has(step2, 'If a proposed deletion target is ambiguous, keep it in the accepted deletion list')
  has(step2, 'If a proposed keep is refuted or still ambiguous, move it to the accepted deletion list')
})

test('no-comments skill triages the report, not a child diff', () => {
  assert.match(skill, /Inspect the report/)
  assert.match(skill, /out-of-scope/)
  for (const phrase of [
    'Inspect its report and diff',
    'Restore deletions',
    'do not restore',
    'restored comments',
    'Revert and rerun',
    'Reject application-code edits',
  ]) {
    omits(skill, phrase)
  }
})

test('no-comments step 3 verifies callees even for trivial flags', () => {
  assert.ok(step3.length > 0, 'expected step 3')
  has(step3, 'need no architect sketch')
  has(step3, "still require Step 2's direct callee source verification before Step 4 alters any call or control flow")
  has(step3, 'follow the **architect** skill (`../architect/SKILL.md`)')
  has(step3, 'Stop at the sketch. Architect shapes. Step 4 implements all accepted edits.')
})

test('no-comments step 4 applies deletions bottom-up or by quoted match', () => {
  assert.ok(step4.length > 0, 'expected step 4')
  has(step4, 'Apply all accepted comment deletions yourself, per file from bottom to top or by exact quoted match')
  has(step4, 'so earlier edits never shift later line numbers')
  has(step4, 'including explanatory comments on guards kept for out-of-scope or unread callee constraints')
  has(step4, 'Implement the smallest verified root-cause fix in scope for accepted `MUST KILL` flags')
  has(step4, 'only after directly verifying every involved callee')
  has(step4, 'without removing a guard or call order required by an out-of-scope or unread callee')
})

test('no-comments step 4 cites both principle skills by relative path', () => {
  assert.ok(step4.length > 0, 'expected step 4')
  has(step4, 'The **principle-fix-root-causes** (`../principle-fix-root-causes/SKILL.md`)')
  has(step4, '**principle-redesign-from-first-principles** (`../principle-redesign-from-first-principles/SKILL.md`)')
})

test('no-comments step 4 re-runs behavioral assertions over affected invariants', () => {
  assert.ok(step4.length > 0, 'expected step 4')
  has(step4, 'behavioral assertions covering every affected invariant, not only exit-code smoke tests')
  has(step4, 'If no existing test covers an affected invariant, add or run a targeted behavioral assertion before keeping the refactor')
  has(step4, 'If an assertion fails, revert that refactor and record the flag as rejected in Step 6.')
})

test('no-comments step 5 routes kept-guard comments through encode-then-delete', () => {
  assert.ok(step5.length > 0, 'expected step 5')
  has(step5, 'talk to X before changing')
  has(step5, 'or explain a guard kept for an out-of-scope or unread callee constraint')
  has(step5, 'Wait for interactive approval')
  has(step5, 'Unattended and eval require caller pre-approval')
  has(step5, 'If approved, encode, verify the new check passes, then delete the comment')
})

test('no-comments step 6 reports the full audit trail', () => {
  assert.ok(step6.length > 0, 'expected step 6')
  for (const phrase of [
    'applied deletion count',
    'rejected deletion targets and flags with reasons',
    'callee verification results',
    'unread or out-of-scope callee blockers',
    'behavioral test runs',
    'reruns',
    'architect sketch',
    'encoding offers',
    'encodings',
    'unenforced constraints',
  ]) {
    has(step6, phrase)
  }
})

test('no-comments skill points at bundled skill files instead of slash commands', () => {
  assert.ok(!/run +`?\/(?:why|architect)`?/.test(skill), 'skill must not say run /why or run /architect')
  for (const path of [
    '../poteto-mode/SKILL.md',
    '../why/SKILL.md',
    '../architect/SKILL.md',
    '../principle-fix-root-causes/SKILL.md',
    '../principle-redesign-from-first-principles/SKILL.md',
  ]) {
    has(skill, path)
  }
})

test('no-comments skill references only bundled skill files that exist on disk', () => {
  const references = [...new Set(skill.match(/\.\.\/[a-z0-9-]+\/SKILL\.md/g) ?? [])]
  assert.ok(references.length > 0, 'expected bundled skill references')
  for (const reference of references) {
    assert.ok(existsSync(join(dirname(skillPath), reference)), `expected ${reference} to exist`)
  }
})

test('no-comments skill routes the child through a role ROLE_ORDER defines', () => {
  assert.ok(ROLE_ORDER.includes('judgment and prose'))
  for (const [text, path] of [[brief, briefPath], [skill, skillPath]]) {
    for (const match of text.matchAll(/`([a-z][a-z ,-]*)` role/g)) {
      assert.ok(ROLE_ORDER.includes(match[1]), `${path} names unknown role ${match[1]}`)
    }
  }
  assert.match(skill, /the `judgment and prose` role/)
})

test('both files avoid dash punctuation and Cursor-only vocabulary', () => {
  for (const [path, text] of [[briefPath, brief], [skillPath, skill]]) {
    assert.ok(!text.includes('—'), `${path} uses an em dash`)
    assert.ok(!text.includes('–'), `${path} uses an en dash`)
    for (const term of ['subagent_type', 'run_in_background', 'readonly: true', '.cursor/']) {
      assert.ok(!text.includes(term), `${path} uses ${term}`)
    }
  }
})
