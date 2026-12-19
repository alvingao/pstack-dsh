# pstack DSH plugin verification map

This directory is the maintained source for verifying the user-facing behavior of the pstack DSH plugin. Read this index before a drive, then use the matching feature file as the recipe.

## Baseline preconditions

- Run from the repository root with `VERIFY="$PWD/.dsh/skills/verify-pstack/scripts/verify.mjs"`.
- Use the DSH shell environment. `DSH_INSTALL_DIR` and `DSH_NODE_EXECUTABLE` must identify DSH `0.3.0-rc.4`.
- Run `node "$VERIFY" launch` for a fresh disposable run. Run `node "$VERIFY" doctor` and require exit code `0`.
- The baseline is a fresh DSH home, a fresh user home, the run-local workspace, English UI, light theme, and no pstack route file.
- The fresh model catalog has the visible provider `DeepSeek API` and model `deepseek-flash`. Selecting that model sets effort `high`.
- No provider credential is configured. Do not sign in, add a key, or send a model task for verification.
- Start each feature from this baseline unless its preconditions say otherwise. Run `node "$VERIFY" cleanup` after a failed attempt before you start again.

## Driving conventions

- Use accessible roles and names. `--name` matches the full accessible name. `--name-contains` matches part of it.
- Use `select --value` with the visible option label or the option value. The role selects are named `feature, refactoring: Provider`, `bug-fix: Model`, and so on.
- Use `send --text` for composer input. It clicks the `Send message` button.
- Use `expect-text`, `expect-aria`, and `expect-value` for state. They wait for the state. Do not add fixed sleeps.
- Use `snapshot` and `screenshot` for the visible surface. Use `inspect` for route files and session evidence.
- Use a new `launch` for a new baseline. Do not reuse a run after cleanup.
- Pass `--run <id>` in a multi-run session. Without it, the helper uses the latest run.

## Proof and skip reporting

- Capture the action and the resulting state, not only the final screen.
- Confirm a save in the written route file. A `Saved.` status alone is not proof.
- Confirm slash commands and skill loads in the session log. A UI row alone is not proof.
- Keep the accepted artifacts in `.verify-artifacts/pstack/<run-id>/`.
- Record the feature ID, entry point, run ID, and artifact path with every report.
- Report an unmet precondition as a failed path. Mark a path that needs a provider as `precondition-blocked`; do not report a model answer when DSH logs `MISSING_CREDENTIAL`.
- The `proof` command covers the Configure page, sticky mode, and bundled skill loading. Drive the Settings section, the session profile pick, and the composer capsule by hand from their feature files. A manual drive of one feature is evidence for that feature only.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify.mjs`, and `Gotchas`.

## Features

- [Configure model routes](models-configuration.md) covers the Plugins → pstack Configure page, profile creation, rename, duplicate, and delete, role routes, both scopes, and the shadow notice.
- [pstack models in DSH Settings](settings-models.md) covers the Settings section, its compact profile card, panel seat stacking, and the user-file save.
- [Sticky pstack mode](pstack-mode.md) covers `/pstack-mode on|off|status`, invalid input, and durable command evidence.
- [Session profile pick](session-profile.md) covers `/pstack-profile <profile>|off|status`, the chosen and stale lines in skill loads and the reminder, the unknown-name error, and the new-session reset.
- [Composer capsule](composer-capsule.md) covers the connected composer control: the mode toggle, the session-only profile select and tag, missing-pick fallback, `Not configured` help, `Unavailable` read errors, and command rows.
- [Bundled skill loading](bundled-skills.md) covers `/how` loading, the DSH header, route injection, the sticky reminder, and the provider precondition.
