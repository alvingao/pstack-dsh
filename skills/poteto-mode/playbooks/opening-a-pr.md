### Opening a PR

Invoked at the end of every other playbook.

#### Worktree, commits, and separated cleanup

Work from a git worktree off trunk, and keep unrelated work out of it. Enter the root session's worktree with `enter_worktree` and leave it with `exit_worktree`; both come from the optional DSH worktree bundle, and children inherit that directory. When the profile has no such tool, create the root worktree on a new branch with `git worktree add -b <branch> .agents/worktrees/<name> <trunk-ref>` under the session workspace, create `.agents/worktrees/.gitignore` with `*` first when the pool is new, and work only with absolute paths inside it and `bash(workdir="<path>")`. The session directory does not move, so report that the write boundary did not move. The root session must work in a worktree before it writes or runs live verification. A worker worktree created under the main checkout does not put the root session in a worktree. The operator's main checkout is read-only except for the worktree pool `.agents/worktrees/` and the repository's git metadata. pstack refuses `enter_worktree` while another live session in this DSH host has a working directory inside the target. pstack also refuses while another live session has an `enter_worktree` call for the same target in flight. The guarantee does not cover `bash(workdir=...)`, absolute paths, or a manual `git worktree add`. It also does not cover a worktree that DSH creates outside `enter_worktree`, such as a new-session worktree request. The caller and its own subagents count as one owner. On a refusal, choose a new name and leave that checkout alone. Rebase into small, landable commits.

Run the three cleanup passes before opening the PR, and rerun them on every fix-round head before pushing that fix:

1. Run `/deslop` (`../../deslop/SKILL.md`) on code diffs to strip unjustified guards, dead fallbacks, out-of-scope edits, vacuous tests, hardcoded machine paths, and unverified doc claims.
2. Run `/no-comments` (`../../no-comments/SKILL.md`) from the root lead when the diff adds or edits comments.
3. Run `/unslop` (`../../unslop/SKILL.md`) and `/technical-writing` (`../../technical-writing/SKILL.md`) on English prose, docs, PR descriptions, and commit messages.

Run the applicable passes on every new head, not only before the first review. Repeat them after any fix round that changes the diff.

#### PR metadata and early open

Title: `type(scope): subject`, naming a real symbol when one carries the change. Body: a one-minute briefing under 40 lines with these `##` headings in order, dropping empty ones: `## Why`, `## What changed`, `## Scope`, `## Tradeoffs` (only rejected alternatives a reviewer would otherwise ask about), `## Blast Radius`, `## Verification`.

After the cleanup passes pass on the committed head, push the branch and open the PR ready, never as draft. Opening before the blind review-fix loop lets CI run alongside it. Use the run's PR tool with `draft: false`, or `gh pr create` without `--draft`, or `origin pr create --status open` when Origin's CLI resolves the repository. The loop skips trivial single-line or typo-only edits, and trivial PRs also open ready here. Stack follow-ups by base branch. Opening a PR does not start a babysit.

The initial PR body states only checks actually run at that head and notes blind review is pending. Before the final report, after loop convergence or a stated skip, re-check and update the PR body and review log against the final diff and the commands actually run. Never claim a check or review that did not run at that head.

#### DSH blinded adversarial review-fix loop

Run this loop from the root lead on each open non-trivial PR on DSH. Run it after the cleanup passes and after opening the PR, and before reporting the PR ready to the operator. Automated Bugbot review is absent on DSH. Skip it only for trivial single-line or typo-only edits (state the skip reason in your reply).

For Autopilot-full (and Autopilot-stack, which runs Autopilot-full), the root lead runs the same loop on the early PR after the cleanup passes. Convergence makes the head eligible for code-ready once `playbooks/autopilot-full.md`'s remaining gates pass, such as rebase onto current trunk and repo checks on the committed head.

**Flat root orchestration.** DSH caps `subagent` delegation depth at 1 (`remaining levels 0` inside a subagent). A build worker cannot spawn reviewers or fixers. It returns its branch and worktree to the root lead, and the root lead runs this loop directly.

**This blinded pass is the formal code review. The root lead's own reading does not replace it.**

1. **Blinded adversarial review (`interrogate reviewers` role).**
   - Capture a pre-review snapshot of the active worktree (`git status --porcelain -uall`, `git diff`, `git diff --cached`). Optionally give each reviewer an isolated worktree at `HEAD` (copying any uncommitted changes first) and remove it after the round.
   - Spawn all configured seats of the `interrogate reviewers` role in parallel from the root lead (at least 2 seats when inheriting the parent route). Pass each seat's `provider`, `model`, and `reasoning_effort` together for a real route, or omit all three for `inherit-parent`. Start each prompt with `Read <pstack-root>/skills/poteto-mode/worker.md before anything else.` and state explicitly that DSH has no read-only subagent mode, so the reviewer may use only `read`, `grep`, `glob`, and read-only `bash` and must never edit or write files.
   - **Strict blind kickoff.** Pass only the requirement or issue acceptance criteria, the branch diff scope from the merge base (`git diff <base>...HEAD` on a clean committed head, or `git diff $(git merge-base <base> HEAD)` when uncommitted edits are present, plus any untracked paths), and the workspace path. Never pass implementation defenses, design rationalizations, build-worker self-proof reports, verification receipts, or claims that a part is already verified or checks passed.
   - **Real-artifact verification and severity rubric.** Instruct reviewers to verify findings against real code, real sample inputs, or real protocol formats instead of trusting synthetic test fixtures added by the PR. Classify each proven finding as `P0` (correctness bug, broken contract, data loss, safety violation, or missed acceptance criterion), `P1` (reproducible edge-case defect, broken link or reference, or user-facing regression), or `P2` or `Nit` (style preference, naming, or optional polish). Report each proven finding with its severity, file and line, exact command, actual output, and required behavior. No findings is a valid result.
   - After reviewers finish, re-run `git status --porcelain -uall`, `git diff`, and `git diff --cached` and compare against the pre-review snapshot to confirm zero unintended edits. If the snapshot changed, reject the round's reports and inspect the unexpected edits before continuing (never run destructive `git restore` blindly over a shared checkout).
2. **Root triage and fresh fixer dispatch.**
   - Reproduce or verify each finding directly in the root lead, deduplicate shared root causes, and drop unverified claims. This triage is verification and integration, not authoring. Apart from the cleanup passes above, the lead does not patch the diff. If the lead finds a defect while reading, record it in this loop and do not implement its fix.
   - Dispatch a fresh fixer subagent only when verified `P0` or `P1` findings remain. Never reuse a long implementation session for a fix round. Record `P2` and `Nit` items without triggering an extra fix round. Do not add `P2` or `Nit` items to a fixer brief, including a round already triggered by `P0` or `P1`.
   - Route the fixer to the `bug-fix` role or the `feature, refactoring` role. Escalate to the `judgment and prose` role after 2 consecutive failures on the same check per `../SKILL.md`.
   - **Laziness Protocol.** During fixes, prefer deleting or simplifying error-prone mechanisms over piling on brittle guards, wrapper scripts, or line-by-line prose-pinning tests (per `../../principle-laziness-protocol/SKILL.md`).
3. **Bounded convergence and stop-the-line.**
   - Rerun all repository checks, push the cleaned fix-round head to the open PR, and dispatch a fresh blinded reviewer pass over the updated diff.
   - Cap automatic review-fix loops at 2 to 3 rounds (default maximum 3 rounds).
   - If the last allowed review round found a `P0` or `P1`, run the cleanup passes on the fixed head, then give it one fresh verification-only reviewer pass with at least two seats over the whole final diff. Run this pass before the PR is reported ready to the operator or reported code-ready in Autopilot-full. Triage the pass under step 2. If it confirms a new `P0` or `P1`, stop the line and report the blockers instead of dispatching a fixer. The pass looks for regressions in the fix and does not start another fix round. A repro script or the fixer's test does not replace this pass.
   - When verified `P0` and `P1` counts reach 0, any final verification pass is done, and all checks pass, update the PR body against the final diff. In non-Autopilot runs, report the PR ready to the operator. Do not merge without a merge grant or Shipping. In Autopilot-full, convergence makes the head eligible to report code-ready once the autopilot playbook's remaining gates pass.
   - If verified `P0` or `P1` blockers persist past the cap, stop the loop and leave the PR open. Do not loop indefinitely. Do not report it ready to the operator or report it code-ready. Report the unresolved blockers, repro commands, and attempted fixes to the human. In Autopilot-full, stop only that PR lane. Do not report code-ready for it, start step 4, or merge it. Record the blockers and attempted fixes in the decision log, and report to the operator while other PR lanes continue.

**Overnight integration.** For unattended or overnight execution, pair this loop with DSH's native `create_goal` so the root session continues across rounds until verified `P0` and `P1` counts reach 0 and all gates pass, or until it stops on a persistent blocker. Optionally use `workflow` for large multi-PR fan-out.
