---
name: verify-pstack
description: Verify the pstack DSH plugin in a disposable DeepSeek Harness Web instance with Chrome. Use for the Plugins → pstack Configure page, the Settings section, /pstack-mode, /pstack-profile, the composer capsule, bundled skill loading, role routes, and route-file persistence.
---

# Verify pstack

Use this skill to prove the `@tanyun/pstack-dsh` bundle in a real DeepSeek Harness Web UI. The primary surface is DSH Web: the Plugins → pstack Configure page and slash commands in the composer. The helper also checks the pstack models API and the route files on disk.

Run all commands from the repository root. Set the helper path for the shell:

```sh
VERIFY="$PWD/.dsh/skills/verify-pstack/scripts/verify.mjs"
```

Read [the feature map](features/README.md) before a drive.

## Launch

Use the DSH session shell for this workspace. `DSH_INSTALL_DIR` and `DSH_NODE_EXECUTABLE` must identify DSH `0.3.0-rc.4`. Use Node.js 22 or newer, Chrome at the default macOS path or `CHROME_PATH`, and `zstd` on `PATH`.

```sh
node "$VERIFY" launch
```

Add `--run <id>` to name the run. The helper creates `/private/tmp/pstack-verify-<run-id>/` with a fresh DSH home, a fresh user home, a fresh workspace tree, and a fresh Chrome profile. It does this work in that isolated tree:

- Runs `node --test test/*.test.js` and `node scripts/check-skills.js` with the run-local homes.
- Installs this repository as a real bundle with `dsh plugin --profile web add`.
- Sets `workspace-controller.documentsDirectory` to the run-local workspace root.
- Starts DSH Web on a random `127.0.0.1` port.
- Opens the token URL in headless Chrome and closes the first-use dialogs.
- Waits for the composer to appear.

The helper scrubs `DSH_HOME`, `DSH_PROFILE`, `DSH_PROFILE_DIR`, `DSH_SESSION_ID`, `DSH_WEB_URL`, `DSH_SHELL`, and `PSTACK_DSH_ROUTES` from the DSH child environment. It sets `DSH_HOME` and `HOME` to run-local directories. It resolves the repository from its own location, so the same command works in a checkout or a worktree.

Ready means exit code `0`. The command prints JSON with `ok`, `runId`, `origin`, `evidenceDir`, `dshVersion`, `pluginVersion`, and `workspaceDir`. The baseline `00-launched` snapshot and screenshot show the home composer.

Teardown is `node "$VERIFY" cleanup`. A failed launch removes its own runtime tree and writes `launch-failure.log` into the evidence directory. See Cleanup for the normal teardown.

## Doctor

```sh
node "$VERIFY" doctor
```

Run this first when the page or state looks wrong. Doctor is read-only. It checks both recorded processes, the disposable runtime root, the DSH version, the plugin source hashes, the profile bundle link, the run-local documents path, the Chrome target origin, authenticated `GET /`, and `GET /pstack/api/models?scope=user` with the run-local path. It writes no file, starts no install, and does not build. It exits `1` with a reason on failure.

The map is proved on DSH `0.3.0-rc.4`. Doctor fails on another DSH version. Recheck the selectors and the map before you use a newer DSH release. If the source changed after launch, start a new run.

## Drive

Use the matching file in [features](features/README.md) for exact user paths. `--name` matches the full accessible name and `--name-contains` matches part of it. Use `--run <id>` for every command in a multi-run session; without it, the helper uses the latest run.

```sh
node "$VERIFY" click --role button --name "Plugins"
node "$VERIFY" click --role button --name "View pstack"
node "$VERIFY" click --role button --name "Configure pstack"
node "$VERIFY" snapshot --name 01-configure-baseline
node "$VERIFY" screenshot --name 01-configure-baseline
node "$VERIFY" fill --role textbox --name "Profile name" --value verify-user
node "$VERIFY" click --role button --name "New"
node "$VERIFY" click --role button --name "feature, refactoring: Custom"
node "$VERIFY" select --role combobox --name "feature, refactoring: Provider" --value "DeepSeek API"
node "$VERIFY" select --role combobox --name "feature, refactoring: Model" --value "deepseek-flash"
node "$VERIFY" expect-value --role combobox --name "feature, refactoring: Effort" --value high
node "$VERIFY" click --role button --name "Save"
node "$VERIFY" expect-text --text "Saved."
node "$VERIFY" send --text "/pstack-mode status"
node "$VERIFY" inspect
```

`select` accepts the visible option label or the option value. `send` focuses the composer, enters the text, and clicks the `Send message` button. Every `expect-*` command waits for its state. Do not add fixed sleeps.

The Configure page uses the `Project` and `User` scope buttons. The role selects use `<role>: Provider`, `<role>: Model`, and `<role>: Effort` as accessible names. For example, use `bug-fix: Provider`. The Save status alone is not proof. Run `inspect` and read the route files.

The composer records slash commands and skill loads in the DSH session log. Run `inspect` to read `commands`, `skills`, `reminders`, and `errors` from the decompressed log. A command row in the UI is optional evidence. The session log is the durable evidence.

## Evidence

Proof artifacts stay in `.verify-artifacts/pstack/<run-id>/`. Cleanup never removes this directory.

- `launch` writes `00-launched.png`, `00-launched.aria.txt`, `00-launched.aria.json`, `00-launched.text.txt`, `00-launched.meta.json`, and `00-dsh-version.txt`.
- `snapshot --name name` writes `name.aria.json`, `name.aria.txt`, `name.text.txt`, and `name.meta.json`.
- `screenshot --name name` writes `name.png`.
- `inspect` prints the two route files and the session evidence. It does not write files.
- `proof` writes `proof-summary.json`, `state-after-*.json`, and captures every mapped path.

Prove the real user path. Capture the action and the resulting state. Use the UI snapshots and screenshots for the visible surface, then confirm the durable side effects. For a save, confirm the written route file and its JSON fields. For a slash command, confirm the `command/run` and `command/done` event text. For a skill load, confirm the `user/message` content with the skill name, header, and role routes. For sticky mode, confirm the reminder message in the next turn.

A live model answer needs a provider credential. In this environment the `/how` turn stops with `MISSING_CREDENTIAL` after DSH records the skill load and the sticky reminder. Treat that model reply as `precondition-blocked`. Do not sign in, add a key, or claim a model answer.

Run the complete seeded proof after a plugin or harness change:

```sh
node "$VERIFY" proof
```

`proof` makes a fresh run. It covers the Configure page with rename, duplicate, and delete, sticky mode, and bundled skill loading. Drive the Settings section, the session profile pick, and the composer capsule by hand from their feature files. `proof` confirms that Doctor is read-only with a repository and runtime snapshot, runs the repository checks under the isolated environment, injects a conflicting `PSTACK_DSH_ROUTES` value into the launch environment, confirms the helper scrubs it, and then cleans up. It fails on any missing assertion, Doctor write, or lost evidence. It keeps every artifact.

## Cleanup

```sh
node "$VERIFY" cleanup
```

Add `--run <id>` for a specific run. Cleanup stops the Chrome and DSH PIDs recorded by this run, then removes `/private/tmp/pstack-verify-<run-id>/`. It never kills by process name and never removes the evidence directory. If a runtime tree exists without its state file, cleanup refuses to remove it.

Run cleanup after every failed drive before another attempt. Confirm that `.verify-artifacts/pstack/<run-id>/` still exists after cleanup.

## Helpers

The skill ships one helper: `.dsh/skills/verify-pstack/scripts/verify.mjs`. Invoke it with Node. Run `node "$VERIFY" --help` for the command list.

```sh
node "$VERIFY" --help
```

Its commands are `launch`, `doctor`, `snapshot`, `screenshot`, `click`, `fill`, `select`, `send`, `press`, `expect-text`, `expect-aria`, `expect-value`, `reload`, `inspect`, `cleanup`, and `proof`.

The helper has the executable bit and a `#!/usr/bin/env node` shebang. A direct invocation through a symlink works. It has no npm dependencies.

Use `/maintain-verification-skill` to keep this map true when the plugin surface changes.
