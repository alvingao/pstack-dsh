# pstack on DeepSeek Harness

This file maps pstack's Cursor vocabulary onto DeepSeek Harness. Read it once per session. It overrides any Cursor term in a skill, playbook, or the upstream guide.

## Skills

pstack ships 61 directory skills under `skills/<name>/SKILL.md`, including the DSH-native `/deslop` skill. DSH discovers them through this plugin's skill provider.

- Type `/poteto-mode`, `/how`, `/why`, or any other pstack name in direct user input. DSH injects that skill's full body into the turn.
- The model can also run a bundled skill by reading `<pstack-root>/skills/<name>/SKILL.md`, where `<pstack-root>` is the absolute base directory printed in the loaded skill.
- DSH's `skill` tool lists only model-invocable skills. Nearly every pstack skill sets `disable-model-invocation: true` upstream, so it is user-invoked or read from disk. `setup-pstack` is the exception and appears in the catalog.
- Skill bodies keep upstream's relative references such as `../arena/SKILL.md`. They resolve from the skill's own base directory.

## Tools

| Cursor | DeepSeek Harness |
| --- | --- |
| `Task` tool or `Task` subagent | `subagent` |
| `AskQuestion` | `ask_user_question` |
| `Shell` | `bash` |
| `Read` | `read` |
| `Write` | `write` |
| `Edit` | `edit` |
| `Grep` | `grep` |
| `Glob` | `glob` |
| Open a todolist, or copy steps into it | `todo_write` |
| `WebFetch` | `web_fetch` |
| `WebSearch` | `web_search` |
| `Skill` tool for a pstack skill | Read `<pstack-root>/skills/<name>/SKILL.md` |
| Plan Mode | DSH plan mode, `/plan` |
| `/loop` | No direct equivalent. Use `create_goal` for automatic unattended continuation across rounds, paired with a scheduled task (`schedule_create`) or the Autonomous run playbook. |
| `/create-skill` | The `authoring-a-skill` playbook under `skills/poteto-mode/playbooks/` |

## Subagents

DSH's `subagent` tool accepts only `description`, `prompt`, optional `name`, and optional route fields (`provider`, `model`, and `reasoning_effort`). It has no working-directory parameter, and no `subagent_type`, `readonly`, `run_in_background`, `environment`, `cloud_base_branch`, or `resume` field.

| Cursor field or phrase | DSH |
| --- | --- |
| `subagent_type: "poteto-agent"` | A normal `subagent` whose prompt begins `Read <pstack-root>/agents/poteto-agent.md and <pstack-root>/skills/poteto-mode/worker.md before anything else.` |
| `subagent_type: "comment-sicko"` | A normal `subagent` whose prompt begins `Read <pstack-root>/agents/comment-sicko.md before anything else.` |
| `subagent_type: "generalPurpose"` | A normal `subagent`. |
| `readonly: true` | No field. Say in the prompt that the brief is read-only, point it at `read`, `grep`, `glob`, and read-only `bash`, then check `git status` afterward. |
| `readonly: false` | Omit; the child has normal tools. |
| `run_in_background: true` | Omit. Every DSH subagent runs asynchronously; its completion notice arrives as a new turn. |
| `environment: "cloud"` | No cloud agents. For a worker worktree, use the worktree rules in `skills/poteto-mode/SKILL.md`. When the parent itself works in an isolated worktree, enter it per the same rules. |
| `environment: "local"` | Omit. Children inherit the parent session's working directory. When a child needs a separate worktree, see the worktree rules in `skills/poteto-mode/SKILL.md`. |
| `cloud_base_branch` | Tell the child to fetch and check out that branch inside its worktree. |
| `resume` | `send_message` to the named child, only while it is active or after it settles if its backend supports continuation. |
| `file_attachments` | List the paths in the prompt. |

Start independent delegations together in one assistant message. Do not poll for results: end the turn and let a completion notice start the next one.

DSH caps `subagent` delegation depth at 1 (`remaining levels 0` inside a subagent). Nested subagent calls fail. Multi-layer playbooks such as `skills/poteto-mode/playbooks/autopilot-full.md` use flat root-led orchestration. The root lead spawns workers, reviewers, and fixers directly, sequentially or in parallel.

The root session's own working directory is its write boundary under `workspace-write`, together with `/tmp`. See the worktree rules in `skills/poteto-mode/SKILL.md` and `skills/poteto-mode/playbooks/opening-a-pr.md`.

## Models and role routes

Cursor model slugs (`claude-*`, `gemini-*`, `gpt-*`, `grok-*`, `cursor-*`) do not exist on DSH. A child route is an exact `provider`/`model` pair, with an optional `reasoning_effort`.

1. In DSH, open **Plugins → Subagent → Model selection**, enable it, and select the routes subagents may use. This setting is sampled when a top-level session is created, so start a new session after changing it.
2. Run `/setup-pstack`. It calls `list_subagent_models`, asks for a reasoning budget, and writes one value per pstack role to `<project>/.dsh/pstack-models.json` by default, or `~/.dsh/pstack-models.json` for every workspace. The file is version 2: named profiles, each with a `budget` and `routes`, and one `activeProfile`. The **Plugins → pstack** Configure page edits the same file through `/pstack/api/models`. The page keeps an unsaved draft in the tab's sessionStorage and offers it back when the same file opens again in that tab.
3. Every loaded pstack skill includes the active profile's role routes in its injected header. When no profile is active, the header says so and every role inherits the session route. Workspace `.dsh/pstack-models.json` wins over user-wide `~/.dsh/pstack-models.json` when both exist, and `PSTACK_DSH_ROUTES` overrides both. Pass `provider`, `model`, and `reasoning_effort` together on the `subagent` call for a real route. For `inherit-parent`, omit all three.
4. A route not authorized for the session fails. Report the failure; do not retry it blindly or invent a fallback provider.
5. After two consecutive failures of the same verification check on a code role (`feature, refactoring`, `bug-fix`, `perf-issue`, or `hillclimb`) for the same brief, escalate the next fresh retry to the `judgment and prose` role route (seat 1 if multiple seats are listed). This is DSH's equivalent of upstream's deep-reasoner escalation. Apply **Attack the Premise** before writing the third attempt, and state the escalation explicitly in the kickoff brief and report.

With model selection off, `list_subagent_models` reports only the parent's current route. Setup then writes the same route for every role, panel seats repeat, and vendor diversity is reduced. That is expected. The Configure page reads the session that the main view retains. With selection off, it offers that session's current route and `inherit-parent`. When no live session is available, it offers the configured default model route and `inherit-parent`. Prefer `inherit-parent` for a route that must not depend on a session, because a session that switched its model rejects the default route.

DeepSeek reasoning efforts are model-owned. A model may expose `off`, `low`, `high`, `max`, or a different set. `/setup-pstack` validates every effort against what the tool reported. Do not pass `medium` or `xhigh` unless that model listed it.

## Paths

| Cursor | DeepSeek Harness |
| --- | --- |
| `.cursor/skills/` | `.dsh/skills/` |
| `~/.cursor/skills/` | `~/.dsh/skills/` |
| `~/.cursor/rules/pstack-models.mdc` | `.dsh/pstack-models.json` (workspace) or `~/.dsh/pstack-models.json` (user-wide) |
| `.cursor/worktrees/` | Any path you choose; `git worktree` owns it |
| `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.dsh/sessions/<projectKey>/<session-id>/session*.jsonl.zstd` (default) or `session*.jsonl` (plaintext) |
| `~/\.cursor/plugins/` | The installed plugin package, or `~/.dsh/profiles/<profile>/node_modules/` |

DSH computes `<projectKey>` from the workspace path. It collapses runs of `/`, `\`, and `:` into `-`, keeps `[A-Za-z0-9._-]` except `~`, and escapes other UTF-16 code units as `~XXXX` uppercase hex. It then strips leading `-` characters, falls back to `"root"` when empty, truncates to 251 characters, and wraps the result in `--...--`.

Session logs are `session*.jsonl.zstd` under default zstd compression, or plaintext `session*.jsonl` when `compression` is `"none"`. Compressed logs store multiple concatenated zstd frames. Read them with `zstd -dc` or a Node `zlib.zstdDecompressSync` frame loop. When a step depends on reading a transcript and the log is unavailable or unreadable, write `Skipped on DSH: <step>. <reason>.` and continue from the live state.

## Cursor-only features

When a step needs one of these, write one line, `Skipped on DSH: <step>. <reason>.`, and go on. Do not stop, ask, or retry. If a later step needs the skipped step's product, such as a URL or key, leave a placeholder and name it.

| Cursor feature | DSH handling |
| --- | --- |
| Bugbot | Absent on DSH. For non-trivial PRs, `skills/poteto-mode/playbooks/opening-a-pr.md` replaces it with a flat root-led blinded adversarial review-fix loop (blinded `interrogate reviewers` seats plus a fresh fixer on verified `P0` or `P1` findings, capped at 2 to 3 rounds). The loop runs on the early open PR after cleanup for all non-trivial PRs, before reporting ready (or before code-ready in Autopilot-full and Autopilot-stack). Triage ordinary GitHub review threads with `gh`. |
| Cursor Automations, routines, `api2.cursor.sh` webhooks | Skip. DSH scheduled tasks are a different mechanism and are not set up by pstack. |
| Custom Modes | Use `/pstack-mode on` for per-session sticky mode. |
| Cursor cloud agents | Use a `git worktree` with `subagent`. |
| `cursor-team-kit` (`/deslop`, `control-ui`, `control-cli`) | `/deslop` is restored as a bundled DSH skill (`skills/deslop/SKILL.md`) for code-level slop. Use `/no-comments` to audit comments, `/unslop` to edit prose, and the project's `verify-*` skill (or direct real-surface CLI or UI checks) in place of `control-ui` and `control-cli`. |
| Cursor's built-in babysit or PR tool | Use the Babysit playbook and `gh`. |
| Transcripts | Use the DSH session log recipe above, or skip the step. |

## Sticky mode

`/pstack-mode on` makes poteto-mode apply to every new turn in the session. The state is derived from the logged `/pstack-mode` commands, so resume and fork preserve it.

- `/pstack-mode on` turns it on.
- `/pstack-mode off` turns it off.
- `/pstack-mode status` reports the current state.

At the first step of each turn while the mode is on, DSH appends one short reminder with the poteto-mode file, the `docs/harness/dsh.md` pointer, the compact DSH tool mapping, and the role routes. The full skill is not re-injected, so the mode costs one small message per turn, not the whole skill. `/pstack-mode on` applies to the parent session. Subagents that read skills from disk do not receive the injected header or role routes. A spawned subagent (`subagent`) does not inherit sticky mode. A forked subagent (`subagent_fork`) inherits the parent's events only through the last completed turn, so `/pstack-mode on` recorded after that turn does not reach it. `/poteto-mode` on one message still works exactly as before.

## Session profile

`/pstack-profile <name>` uses that profile's role routes for the current session only. The route file and its `activeProfile` do not change, so new sessions and other sessions still use the active profile. The state is derived from the logged `/pstack-profile` commands, so resume and fork preserve it.

- `/pstack-profile <name>` picks a profile from the file that a skill load reads: `PSTACK_DSH_ROUTES`, then `<project>/.dsh/pstack-models.json`, then `~/.dsh/pstack-models.json`. Profile names are case-sensitive file keys; a name may contain inner spaces but no leading or trailing whitespace, and `off` and `status` are reserved. `__proto__`, `constructor`, and `prototype` are reserved too, and the command refuses a reserved name even when a hand-written file holds it.
- `/pstack-profile off` makes the session follow the file's active profile again.
- `/pstack-profile` or `/pstack-profile status` reports the current choice.

Every loaded pstack skill and the sticky-mode reminder then render the chosen profile's routes and budget with one line `Chosen for this session only`. When the file no longer holds the chosen profile, both fall back to the file's active profile and say so. A spawned subagent (`subagent`) has its own session without the parent's events, so it follows the file. A forked subagent (`subagent_fork`) inherits the parent's events only through the last completed turn, so a pick made after that turn does not reach it. A user session fork keeps the pick. Write the chosen profile's routes into a kickoff brief when a subagent must use them.
