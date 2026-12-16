---
name: deslop
description: "Strip code-level slop from a diff before commit: unjustified defensive guards, dead fallbacks, out-of-scope edits, vacuous tests, hardcoded machine paths, and unverified doc claims. Use for /deslop on code diffs; use /no-comments for comments and /unslop for prose."
disable-model-invocation: true
---

# Deslop

Strip code-level slop from the diff before commit. Run this skill directly in the current session without spawning subagents.

Keep the three cleanup skills separate:

- `/deslop` removes code-level slop from the diff.
- `/no-comments` (`../no-comments/SKILL.md`) spawns a strictly read-only reviewer to audit comments, then applies accepted deletions itself.
- `/unslop` (`../unslop/SKILL.md`) cleans AI prose tells from English docs, PR descriptions, and commit messages.

## Scope

Use the caller's files or diff. Otherwise use the diff against the merge base with the base branch (default `main`), plus untracked files from `git status --porcelain -uall`.

## Checklist

Scan the in-scope diff and untracked files for five classes of code-level slop:

1. **Unjustified defensive guards, dead fallback branches, and speculative compatibility shims.** Delete checks, fallback paths, `try`/`catch` wrappers, or parallel old-and-new shims that no real caller, external boundary contract, or failing test requires. Keep guards that protect a real external boundary or proven constraint.
2. **Out-of-scope edits.** Revert incidental formatting churn, drive-by renames, and unrelated refactors outside the task scope.
3. **Vacuous or prose-pinned tests.** Delete or rewrite tests that stay green when the guarded logic is disabled or mutated (per `../principle-test-behavior-not-implementation/SKILL.md`), tests that assert only on synthetic fixture data they built themselves, and brittle line-by-line prose-pinning assertions. A source-pattern assertion that matches implementation text is not a behavior test. Replace it with an executable behavior check, or commit the harness it needs. Delete it when no behavior needs coverage.
4. **Hardcoded machine paths and scratch artifacts.** Remove machine-specific paths (such as `/Users/<name>/...` or `/home/<name>/...`), leftover debug logs, and uncleaned temporary or untracked scratch files.
5. **Unverified documentation and comment claims.** Delete or fix claims that the repository does not actually verify (such as stating a check runs in CI when `.github/workflows/` does not run it, or referencing files that do not exist).

## Steps

1. Inspect the in-scope diff and untracked files.
2. Remove each confirmed slop item directly. Bias toward deletion and simpler code per `../principle-laziness-protocol/SKILL.md`.
3. Re-run the affected checks and tests after cleanup per `../principle-prove-it-works/SKILL.md` so deletions never break real behavior.
4. Report what you removed, which boundary guards you kept and why, and the post-cleanup verification commands and results.
