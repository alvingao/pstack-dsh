# Session profile pick

The session profile pick uses one model-route profile for the current session only. `/pstack-profile <profile>` picks it. `/pstack-profile status` reports it. `/pstack-profile off` returns the session to the file's active profile. After a pick, every loaded pstack skill and the sticky reminder render the chosen profile with one line `Chosen for this session only`. The route file and its `activeProfile` do not change, so new sessions and other sessions still use the active profile.

## Sub-features

- `profile-pick` picks a profile from the route file for this session only and names the profile new sessions still use.
- `profile-header` renders a `/how` load with the file's active profile, then with the chosen profile and the chosen line after a pick.
- `profile-reminder` renders the sticky reminder with the chosen profile and the same chosen line.
- `profile-status` reports the pick, or the file's active profile when the session has no pick.
- `profile-unknown` rejects a name the file does not hold and lists the file's profiles.
- `profile-spaced-name` picks a profile whose name holds a space, because the whole argument is the name.
- `profile-off` returns the session to the file's active profile. A later skill load and reminder show no chosen line.
- `profile-stale` falls back to the file's active profile with a stale line when the file no longer holds the pick. `status` still reports the pick.
- `profile-new-session` starts a session with no pick, so it follows the file's active profile.

## How to get to it (user POV)

- Type `/pstack-profile <profile>`, `/pstack-profile off`, or `/pstack-profile status` in a session composer and send it.
- Read the `pstack-profile` row in Chat, or inspect the session log.
- Start a `/how` turn to read the chosen profile in the pstack role routes. Enable `/pstack-mode on` before the turn to read it in the sticky reminder.
- Choose `New session` to start a session without the pick.

## Driving it with verify.mjs

Preconditions:

- The run is fresh. Launch with `node "$VERIFY" launch --run session-profile`. `node "$VERIFY" doctor --run session-profile` exits `0`. Pass `--run session-profile` on every command below. After a failed attempt, run `node "$VERIFY" cleanup --run session-profile` before you start again.
- A session composer is open. From another page, run `node "$VERIFY" click --role button --name "New session" --run session-profile`.
- A project route file with three profiles is seeded by hand at `<workspaceDir>/.dsh/pstack-models.json`. `<workspaceDir>` is the `workspaceDir` field of the `launch` output. Write this file before the first turn:

  ```json
  {
    "version": 2,
    "activeProfile": "large",
    "profiles": {
      "large": {
        "budget": "large",
        "routes": {
          "bug-fix": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" }
        }
      },
      "small": {
        "budget": "small",
        "routes": {
          "bug-fix": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "low" }
        }
      },
      "profile 2": {
        "budget": "small",
        "routes": {
          "bug-fix": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "low" }
        }
      }
    }
  }
  ```

  `large` is active with `bug-fix` at effort `high` and budget `large`. `small` holds `bug-fix` at effort `low` and budget `small`. `profile 2` holds the same route and budget as `small`.
- No provider credential is configured. Every `/how` turn stops with `MISSING_CREDENTIAL`. That is `precondition-blocked`, not a plugin failure.

- **Header before a pick.** Run `node "$VERIFY" send --text "/how what is a worktree?" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The `sessions[].skills` array has a `how` entry whose `roleRoutes` contains ``Active profile: `large`.``, ``- `bug-fix`: deepseek-official/deepseek-flash at effort high``, and ``Budget: large.``. It has no `Chosen for this session only` line.
- **Pick.** Run `node "$VERIFY" send --text "/pstack-profile small" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The `pstack-profile` command has kind `success` and the text `pstack profile for this session: small. New sessions still use large.`.
- **Header after the pick.** Run `node "$VERIFY" send --text "/how what is a session?" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The new `how` entry has `roleRoutes` with ``Active profile: `small`.``, ``Chosen for this session only. Other sessions use `large`.``, ``- `bug-fix`: deepseek-official/deepseek-flash at effort low``, and ``Budget: small.``.
- **Reminder.** Run `node "$VERIFY" send --text "/pstack-mode on" --run session-profile`, `node "$VERIFY" send --text "/how what is a fork?" --run session-profile`, and `node "$VERIFY" inspect --run session-profile`. The `how` entry and the `reminders` entry after it both have `roleRoutes` with ``Active profile: `small`.``, the chosen line, the `effort low` line, and ``Budget: small.``.
- **Status with a pick.** Run `node "$VERIFY" send --text "/pstack-profile status" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The command has kind `success` and the text `pstack profile for this session: small.`.
- **Reject an unknown name.** Run `node "$VERIFY" send --text "/pstack-profile huge" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The command has kind `error` and the text `No profile "huge" in <project file>. Profiles: large, small, profile 2.`. `<project file>` is `<workspaceDir>/.dsh/pstack-models.json`.
- **Pick a spaced name.** Run `node "$VERIFY" send --text "/pstack-profile profile 2" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The `pstack-profile` command has kind `success` and the text `pstack profile for this session: profile 2. New sessions still use large.`. Run `node "$VERIFY" send --text "/how what is a profile?" --run session-profile` and `node "$VERIFY" inspect --run session-profile`. The new `how` entry has `roleRoutes` with ``Active profile: `profile 2`.``, ``Chosen for this session only. Other sessions use `large`.``, ``- `bug-fix`: deepseek-official/deepseek-flash at effort low``, and ``Budget: small.``.
- **Capture the status and the error.** Run `node "$VERIFY" snapshot --name sp-05-status-unknown --run session-profile` and `node "$VERIFY" screenshot --name sp-05-status-unknown --run session-profile`. Chat shows the `pstack-profile` rows with the status text and the error text. The error row carries the `Failed` status.
- **Off.** Run `node "$VERIFY" send --text "/pstack-profile off" --run session-profile`, `node "$VERIFY" send --text "/pstack-profile status" --run session-profile`, `node "$VERIFY" send --text "/how what is a route?" --run session-profile`, and `node "$VERIFY" inspect --run session-profile`. The `off` command has kind `success` and the text `This session follows the file's active profile again.`. The `status` command has kind `success` and the text `This session follows the file's active profile (large).`. The `how` entry and the reminder after it have `roleRoutes` with ``Active profile: `large`.``, the `effort high` line, ``Budget: large.``, and no chosen line.
- **Stale pick.** Run `node "$VERIFY" send --text "/pstack-profile small" --run session-profile`. Remove `small` from the file by hand and keep `large` active. Run `node "$VERIFY" send --text "/how what is a resume?" --run session-profile`, `node "$VERIFY" send --text "/pstack-profile status" --run session-profile`, and `node "$VERIFY" inspect --run session-profile`. The `how` entry and the reminder after it have `roleRoutes` with ``Active profile: `large`.``, ``This session chose `small`, which this file no longer holds. It follows the file's active profile.``, the `effort high` line, ``Budget: large.``, and no chosen line. The `status` command has kind `success` and the text `pstack profile for this session: small.`. Run `node "$VERIFY" snapshot --name sp-07-stale --run session-profile` and `node "$VERIFY" screenshot --name sp-07-stale --run session-profile`.
- **New session.** Restore `small` in the file. Run `node "$VERIFY" send --text "/pstack-profile small" --run session-profile` and `node "$VERIFY" click --role button --name "New session" --run session-profile`. Run `node "$VERIFY" send --text "/how what is a skill?" --run session-profile`, `node "$VERIFY" send --text "/pstack-profile status" --run session-profile`, and `node "$VERIFY" inspect --run session-profile`. The new session's `how` entry has `roleRoutes` with ``Active profile: `large`.``, the `effort high` line, ``Budget: large.``, and no chosen line. Its `status` command has kind `success` and the text `This session follows the file's active profile (large).`.
- **Evidence.** Keep the run's artifacts in `.verify-artifacts/pstack/session-profile/`. The observed run is recorded in `session-profile-drive.md` in that directory.

## Gotchas

- DSH records the command argument with a leading space, for example `args` for `/pstack-profile small` is not the bare word. Compare `args` after a trim.
- The pick stores a trimmed name. The command validates the name against the route file at pick time, and each skill load and reminder resolves the stored name against the file again at render time. A `status` after the file dropped the profile still reports the pick. The skill load and the reminder fall back to the active profile and add the stale line.
- The pick does not survive into a new session. Resume and fork keep it, because the state folds the logged `pstack-profile` `command/run` and matching `command/done` events with kind `success`. The observed run did not drive resume or fork.
- A spawned subagent (`subagent`) has its own session without the pick and falls back to the file. A forked subagent (`subagent_fork`) inherits the parent's events only through the last completed turn, so a pick made after that turn does not reach it. A user session fork keeps the pick. Write the chosen profile's routes into the kickoff brief when a subagent must use them.
- A plugin command such as `/pstack-profile` does not start a model turn. Drive the header with `/how`. Drive the reminder with `/pstack-mode on` and then `/how`.
- `MISSING_CREDENTIAL` after a `/how` turn is `precondition-blocked`. DSH records the skill load and the reminder before the provider call fails. Do not add a key.
- The `pstack-profile` row in Chat is not proof by itself. Use `inspect` to read the session log.
- Profile names are case-sensitive file keys. `Small` is not `small`.
- A name with leading or trailing whitespace is refused on write, and the command trims its argument, so such a name can never be picked.
- A reserved name (`off`, `status`, `__proto__`, `constructor`, `prototype`) cannot be picked even when a hand-written file holds it. The command answers `"<name>" is a reserved profile name in <project file>. Profiles: ...` and lists the stored profiles without the reserved ones. The unknown-name error lists every stored key. Neither list filters blank or padded names, which only a hand-written file holds. `off` and `status` keep their keyword meaning.
- A bare `/pstack-profile` also reports the status. The observed run used `status`.
- The pick resolves against the file a skill load reads: `PSTACK_DSH_ROUTES`, then the project file, then the user file. The helper scrubs `PSTACK_DSH_ROUTES`.
- The error text names the full run-local path of `<project file>`. The `Profiles:` list follows the file's key order.
