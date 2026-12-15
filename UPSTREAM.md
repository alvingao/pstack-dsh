# Keeping up with upstream

This repository is a fork of [`pstack/`](https://github.com/cursor/plugins/tree/main/pstack) in the `cursor/plugins` monorepo. It was seeded with `git subtree split --prefix=pstack`, so upstream commits and their authors remain in this history. The DeepSeek Harness adaptation sits on top.

## Base

- Upstream monorepo commit: `c6a1d764ee9eb0308ee099e17c04e566c76128b9`
- Split pstack commit: `8f59e98e88c938113ce4d31ac5d2455858b73ccc`
- Upstream pstack version: `0.15.51`
- This package version: `0.15.51-dsh.1`

## Fork-only files

These never come from upstream and can be edited freely:

- `index.js`, `lib/`, `test/`, `scripts/`
- `package.json`, `cordis.patch.yml`, `locale/`, `icon.svg`
- `README.md`, `README.zh.md`, `NOTICE.md`, `UPSTREAM.md`
- `docs/harness/dsh.md`, `docs/DETAIL.md`, `docs/DETAIL.zh.md`
- `skills/deslop/`
- `skills/poteto-mode/scripts/worktree-claim.sh`
- `.github/`

## Hand-adapted upstream files

These files hold upstream prose plus a DSH adaptation. A sync must merge upstream's changes into them by hand; do not take either side wholesale.

- Entry skills: `skills/poteto-mode/SKILL.md`, `skills/setup-pstack/SKILL.md`, `skills/poteto-help/SKILL.md`
- `skills/poteto-mode/worker.md`, `skills/poteto-mode/scripts/worktree-audit.sh`
- `skills/poteto-help/references/prompting.md`, `skills/poteto-help/references/recipes.md`
- Delegation skills: `skills/arena/SKILL.md`, `skills/swarm/SKILL.md`, `skills/interrogate/SKILL.md`, `skills/how/SKILL.md`, `skills/no-comments/SKILL.md`
- History and memory skills: `skills/recall/SKILL.md`, `skills/reflect/SKILL.md`, `skills/show-me-your-work/SKILL.md`, `skills/automate-me/SKILL.md`
- Verification skills: `skills/create-verification-skill/SKILL.md`, `skills/maintain-verification-skill/SKILL.md`, `skills/no-prose/SKILL.md`
- `skills/make-bot-ui/SKILL.md` (marked Cursor-only)
- `skills/poteto-mode/playbooks/`: `bug-fix.md`, `feature.md`, `refactoring.md`, `perf-issue.md`, `hillclimb.md`, `eval.md`, `shipping.md`, `autopilot-full.md`, `session-pickup.md`, `pause-safely.md`, `worktree-cleanup.md`, `opening-a-pr.md`, `autonomous-run.md`, `authoring-a-skill.md`, `visual-parity.md`
- `agents/poteto-agent.md`, `agents/comment-sicko.md`
- `docs/guide/*.md` (banner, paths, model/mode/cloud substitutions)

Everything else under `skills/`, `docs/guide/`, `automations/`, `assets/`, `plugin.json`, and `.cursor-plugin/` is upstream, except for the mechanical path replacements applied to the files above.

## Sync

```bash
git clone https://github.com/cursor/plugins.git /tmp/cursor-plugins
git -C /tmp/cursor-plugins subtree split --prefix=pstack -b pstack-split
git fetch /tmp/cursor-plugins pstack-split
git switch -c upstream-sync
git merge --no-ff --no-commit -X theirs FETCH_HEAD
```

Then:

1. Re-apply the DSH edits to every hand-adapted file listed above, using the upstream version as the prose base. Keep the DeepSeek Harness note banner at the top of each `docs/guide` page.
2. Run `node scripts/check-adaptation.js` and fix every hit.
3. Run `node scripts/check-skills.js` and `node --test "test/*.test.js"`.
4. Update the upstream commit and version in `NOTICE.md`, this file, and `README.md`.
5. Bump `version` in `package.json` to the new upstream version with a `-dsh.N` suffix.
6. Commit the merge. Never force-push or skip checks.
