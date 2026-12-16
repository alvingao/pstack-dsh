---
name: no-comments
description: "Spawn a strictly read-only Comment Sicko audit, triage its report, apply accepted deletions and verified refactors yourself, and offer encodings for claimed constraints."
disable-model-invocation: true
---

# No comments

Spawn Comment Sicko. Act on accepted findings.

Defer to Comment Sicko's fresh perspective.

## Scope

Use the caller's files or diff. Otherwise use the diff against the merge base with the base branch, default `main`, including working-tree edits and untracked files from `git status --porcelain -uall`, and pass those untracked paths explicitly to the child.

## Steps

1. Spawn one strictly read-only `subagent`.
   - Pick the `judgment and prose` role route from the pstack header. If the header lists multiple seats for that role, use seat 1. Pass that role's `provider`, `model`, and `reasoning_effort` together, or omit all three when the role is unset or `inherit-parent`. Choose its reasoning level per the Subagents section of the **poteto-mode** skill (`../poteto-mode/SKILL.md`).
   - Capture the pre-audit working-tree state unconditionally with `git status --porcelain -uall`, `git diff`, and `git diff --cached`.
   - The plugin ships the brief. Start the prompt with `Read <pstack-root>/agents/comment-sicko.md before anything else.`, using the absolute pstack root the skill loader printed, then pass the scope. When running under `poteto-mode`, put `Read <pstack-root>/skills/poteto-mode/worker.md before anything else.` on line 1 and `Read <pstack-root>/agents/comment-sicko.md before anything else.` on line 2, then pass the scope.
   - State in the prompt that DSH has no read-only subagent mode. The child is strictly read-only, may use only `read`, `grep`, `glob`, and read-only `bash`, and must never edit or write any file.
   - Do not restate Comment Sicko's comment rules.
   - After the child finishes, re-run `git status --porcelain -uall`, `git diff`, and `git diff --cached`, compare the outputs against the pre-audit snapshot, and confirm no unexpected working-tree changes occurred.

2. Inspect the report.
   - If the post-audit comparison detects any working-tree or index difference, reject the report, stop immediately, list every changed path with its pre-audit and post-audit status or diff summary, and fail `/no-comments`. Never auto-delete newly created files or run a destructive `git restore` over a shared checkout, because DSH subagents run asynchronously and a difference may include concurrent user edits.
   - When the working tree is unchanged, a report-level rejection throws out the whole report and reruns one fresh child with the failure named. Reject a second bad report, report it open, and fail `/no-comments`. A clean-tree report is bad when a required report section is missing, when the report systematically escapes the scope, or when a structural `MUST KILL` flag omits callee `file:line` citations for involved callees without stating that no callees are involved.
   - Item-level triage rejection drops the individual item and records it with its reason for Step 6, without rerunning the whole audit. It covers an out-of-scope or invalid target, an exception-protected deletion target, a misstated `MUST KILL` reason, a flag that treats kept intentional code as guilty, or a cited structural flag refuted by direct callee verification.
   - Before accepting any `MUST KILL` refactor that changes calls or control flow, read every involved callee's implementation directly and confirm the proposed refactor causes no hidden side effect, state mutation, or contract regression. A refactor changes calls or control flow when it removes a branch, simplifies or deletes a guard, reorders calls, extracts or merges code, deletes a dead path, drops a parameter, or switches APIs.
   - Reject any structural or call-changing flag whose callee implementation you cannot read directly, or whose proposed refactor would bypass or break a callee's hidden side effect, state mutation, or contract constraint, such as removing a required guard or branch, or unsafely reordering, extracting, or merging calls. Treat proven external constraints as verified keeps.
   - For unread callees or out-of-scope callee side effects, keep existing guards and call order intact, report the callee blocker open, and route any explanatory comment on that kept guard to Step 5's encode-then-delete decision instead of deleting it in Step 4.
   - Reshape flags on in-scope our-code surprises stay actionable once verified against callee source, provided the refactor fixes the surprise safely instead of bypassing a needed guard. Do not convert those comments into keeps. A keep survives only with proof it is about something we cannot change.
   - Reject a valid, in-scope proposed deletion target only with an exact keep-list exception and scoped proof. Defer explanatory comments on guards kept for out-of-scope or unread callees to Step 5.
   - Existing repository style is not a keep-list exception. A pstack maintainer can add a comment class to the keep list in `../../agents/comment-sicko.md` and apply it consistently. Do not reject an accepted deletion because other files use the same comment style.
   - Audit the scope for missed lint and TypeScript suppressions. Correctness or safety suppressions stay actionable `MUST KILL`s.
   - Before accepting thin `IMPORTANT` or `do not remove` deletion targets or keeps, trace their symbol or follow the **why** skill (`../why/SKILL.md`) on it.
   - If a proposed deletion target is ambiguous, keep it in the accepted deletion list. If a proposed keep is refuted or still ambiguous, move it to the accepted deletion list.

3. Trivial accepted flags, such as deleting a dead path, dropping a parameter, or switching to the real API, need no architect sketch, but still require Step 2's direct callee source verification before Step 4 alters any call or control flow. If any accepted fix needs a shape, follow the **architect** skill (`../architect/SKILL.md`) once for the accepted set and surrounding code. Stop at the sketch. Architect shapes. Step 4 implements all accepted edits.

4. Apply all accepted comment deletions yourself, per file from bottom to top or by exact quoted match so earlier edits never shift later line numbers. Leave constraint comments for Step 5, including explanatory comments on guards kept for out-of-scope or unread callee constraints. Implement the smallest verified root-cause fix in scope for accepted `MUST KILL` flags, only after directly verifying every involved callee's implementation. Remove every named workaround. If the root cause is out of scope, land the smallest in-scope fix without removing a guard or call order required by an out-of-scope or unread callee, and report the rest open. The **principle-fix-root-causes** (`../principle-fix-root-causes/SKILL.md`) and **principle-redesign-from-first-principles** (`../principle-redesign-from-first-principles/SKILL.md`) skills guide intent only. Neither authorizes widening the fence nor fixing instances outside it. Never bolt on symptom guards. Re-run behavioral assertions covering every affected invariant, not only exit-code smoke tests, and confirm they pass. If no existing test covers an affected invariant, add or run a targeted behavioral assertion before keeping the refactor. If an assertion fails, revert that refactor and record the flag as rejected in Step 6.

5. Constraint comments say `do not remove`, `do not change wording`, `talk to X before changing`, or explain a guard kept for an out-of-scope or unread callee constraint. Leave keeps about things we cannot change. Offer the cheapest in-scope type, runtime, test, or CI lint. Wait for interactive approval. Unattended and eval require caller pre-approval. If approved, encode, verify the new check passes, then delete the comment. Otherwise delete the comment, report the constraint open, and sketch out-of-scope work.

6. Report the applied deletion count, rejected deletion targets and flags with reasons, callee verification results, unread or out-of-scope callee blockers, behavioral test runs, reruns, the architect sketch, fixes, encoding offers, encodings, unenforced constraints, and other open work.
