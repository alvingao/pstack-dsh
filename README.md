# pstack for DeepSeek Harness

> "if you want to go fast, go deep first. pstack helps you write less, but higher quality code."

**[pstack](https://github.com/cursor/plugins/tree/main/pstack) is poteto's engineering methodology for coding agents.** This repository ports it to **[DeepSeek Harness](https://www.deepseek.com/)** as the plugin `@tanyun/pstack-dsh`. All of the skills, playbooks, principles, agents, and prose are poteto's work. The port changes only what is tied to Cursor, so the same workflows run in DSH.

[中文文档](README.zh.md)

## Credit

pstack is created and maintained by **Lauren Tan ([poteto](https://x.com/poteto))** and published in [`cursor/plugins`](https://github.com/cursor/plugins) under the MIT License.

- Upstream: <https://github.com/cursor/plugins/tree/main/pstack>
- Upstream version: **0.15.51** · commit [`c6a1d76`](https://github.com/cursor/plugins/commit/c6a1d764ee9eb0308ee099e17c04e566c76128b9)
- This is an independent port, not an official Cursor or DeepSeek project. See [NOTICE.md](NOTICE.md) for attribution and the list of changes.

If pstack helps you, star and support the [original project](https://github.com/cursor/plugins/tree/main/pstack).

## What you get

- **`/poteto-mode`** with **23 playbooks**: investigation, bug fix, perf, hillclimb, runtime and trace forensics, feature, refactoring, prototype, visual parity, authoring a skill, eval, babysit, shipping, autonomous run, autopilot-full, autopilot-stack, session pickup, pause safely, multi-phase plan, worktree cleanup, and opening a PR.
- **61 skills**: workflow skills such as `/how`, `/why`, `/teach`, `/architect`, `/arena`, `/swarm`, `/interrogate`, `/recall`, `/reflect`, `/tdd`, `/deslop`, `/unslop`, `/technical-writing`; 24 `principle-*` skills; verification, formal verification, statechart, and review skills.
- **`/pstack-mode on|off|status`**, a per-session sticky mode that replaces Cursor Custom Modes. The full skill is not re-injected every turn; a short reminder points at it.
- **`/pstack-profile <profile>|off|status`**, a per-session pick of one model-route profile. The file's `activeProfile` stays unchanged for other sessions and new sessions.
- **Composer capsule**, a connected `pstack` control in each session composer. Its left segment toggles mode and its right segment picks the session-only profile. It sends the same `/pstack-mode` and `/pstack-profile` commands and writes no route file. Without a usable profile it shows **Not configured** with a `/setup-pstack` and Configure hint. Commands can appear as normal Chat rows.
- **Dynamic model routes**, discovered from DSH and written to `.dsh/pstack-models.json` for one project or `~/.dsh/pstack-models.json` for every workspace. pstack passes a route per role, or inherits the session route when you have not configured one.
- **Two role briefs** for delegates: `agents/poteto-agent.md` and `agents/comment-sicko.md`.
- **Bilingual project docs**. The ported skills, playbooks, and the upstream guide stay in English.

## Install

Requirements: DeepSeek Harness with the Desktop or Web profile, and Node.js 22 or newer for the Host plugin.

### From this checkout

1. In DSH, open **Plugins** and choose **Add plugin**.
2. Select the local `pstack-dsh` directory.
3. Confirm the **pstack** row is enabled.
4. Start a new session so the skill catalog is assembled, then type `/poteto-help`.

The local directory is linked, not copied. Edits to `index.js` or a skill need a plugin disable/enable or an app restart to take effect.

### From npm (after publication)

```bash
dsh plugin --profile desktop add @tanyun/pstack-dsh
```

The package is not published yet; this command will start working once it is.

## Quick start

```text
/setup-pstack                          configure role routes and reasoning budget
/poteto-mode fix the flaky test in src/queue.test.ts. repro first, then fix and verify.
/pstack-mode on                        keep poteto-mode on for every turn in this session
/pstack-profile small                  use the `small` profile for this session only
/poteto-help                           ask which skill or playbook fits
```

`/poteto-mode` matches the task to one playbook, copies its steps into `todo_write`, and runs the other skills as steps need them. A good prompt states the goal and how to tell it is done; it does not list skills.

## How the port maps to DSH

Read [docs/harness/dsh.md](docs/harness/dsh.md) for the full mapping. The essentials:

| Cursor | DeepSeek Harness |
| --- | --- |
| `Task` subagent, `subagent_type`, `readonly`, `environment` | `subagent` with a role brief; no read-only/cloud fields, use a `git worktree` for isolation |
| `Shell`, `Read`, `Write`, `Edit`, `Grep`, `Glob`, `AskQuestion` | `bash`, `read`, `write`, `edit`, `grep`, `glob`, `ask_user_question` |
| Custom Modes | `/pstack-mode on` |
| Cursor model slugs | DSH `provider`/`model`/`reasoning_effort` routes from `/setup-pstack` |
| Bugbot | Replaced for non-trivial PRs by `opening-a-pr.md`'s flat root-led blinded adversarial review-fix loop, run on the open PR after cleanup and before reporting ready (and before code-ready in Autopilot-full and Autopilot-stack); triage GitHub review threads with `gh` |
| `cursor-team-kit` (`/deslop`, `control-ui`, `control-cli`) | `/deslop` ships as a bundled DSH skill; use the project's `verify-*` skill or real-surface checks for UI and CLI |
| Automations, other Cursor-only features | Skipped with one line: `Skipped on DSH: <step>. <reason>.` (use `create_goal` and `schedule_create` for `/loop`) |

Skills keep upstream's relative references (`../arena/SKILL.md`) and resolve them from the base directory the skill loader prints. You can invoke any skill with `/name`; the model can also read `<pstack-root>/skills/<name>/SKILL.md` directly.

## Model routing

DSH authorizes child routes per session. To let pstack use GLM, a gateway, or another provider:

1. In DSH, open **Plugins → Subagent → Model selection**, enable it, and select the routes subagents may use.
2. Start a new session. The policy is sampled when a top-level session is created.
3. Run `/setup-pstack`. It calls `list_subagent_models`, asks for a `large`/`medium`/`small` reasoning budget, and writes one route per role to `.dsh/pstack-models.json` (or the user-wide file).
4. pstack reads that file on the next skill load. Every role route is listed in the loaded skill, and each `subagent` call passes `provider`, `model`, and `reasoning_effort` together. `inherit-parent` means omit all three.

The route file is version 2. It holds named profiles; each profile carries its own `budget` and `routes`, and one profile is `activeProfile`. Open the **Configure** page on the **Plugins → pstack** row to edit profiles, switch the active profile, or change routes without a conversation. The same editor also opens in DSH Settings under **pstack models**, editing the user-wide `~/.dsh/pstack-models.json` only. `/setup-pstack` writes the same file.

The Configure page keeps an unsaved draft in the browser tab's `sessionStorage`, keyed by the file path. Return to the same file in that tab and the draft is offered back. Close the tab and the draft is gone.

With model selection off, only the session's current route is available. Setup then uses that route for every role, repeats panel seats, and says that vendor diversity is reduced. With one route you still get useful effort routing: code and judgment can run at `high` or `max` while exploration runs at `low`.

## Commands

| Command | What it does |
| --- | --- |
| `/poteto-mode <task>` | Run one task under a playbook |
| `/pstack-mode on\|off\|status` | Sticky mode for the session, durable across resume and fork |
| `/pstack-profile <profile>\|off\|status` | Use one model-route profile for this session only, durable across resume and fork |
| `/setup-pstack` | Discover routes and write `.dsh/pstack-models.json` or the user-wide file |
| `/poteto-help` | Route a question to the right skill, playbook, or guide page |
| `/how`, `/why`, `/teach`, `/architect`, `/arena`, `/swarm`, `/interrogate`, `/recall`, `/reflect`, `/tdd`, `/deslop`, `/unslop`, ... | The individual skills; see [`skills/`](skills/) |

## Repository layout

```text
index.js                 DSH Host plugin: skill provider + /pstack-mode + models API
lib/skills.js            discovery and frontmatter parsing
lib/routes.js            role-route file reading and rendering
lib/mode.js              sticky mode state, command, per-turn reminder
lib/session-state.js     shared mode/profile fold and the pstack session projection
lib/models.js            profile file format: parse, validate, write
lib/models-api.js        pure JSON handlers for /pstack/api/models
lib/session-options-api.js  read-only JSON handler for /pstack/api/session-options
client.js                Plugins → pstack Configure page and composer capsule (web client)
cordis.patch.yml         bundle patch row
skills/                  61 bundled skills (English)
agents/                  role briefs for delegates (English)
docs/guide/              upstream guide (English) + DSH preface
docs/harness/dsh.md      Cursor-to-DSH mapping
docs/DETAIL.md           plugin detail page (English)
docs/DETAIL.zh.md        plugin detail page (Chinese)
automations/benny/       upstream Cursor Automations example (reference only)
```

## Development

```bash
node --test test/             # provider, route rendering, mode state
node scripts/check-skills.js  # every SKILL.md parses and has a valid name
```

The upstream pstack history is preserved. [UPSTREAM.md](UPSTREAM.md) lists the hand-adapted files and how to sync a newer upstream release. The Cursor plugin manifests (`plugin.json`, `.cursor-plugin/`) are kept for traceability and are not published to npm.

## License

MIT. Original Copyright (c) 2026 Lauren Tan; port modifications Copyright (c) 2026 pstack-dsh contributors. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
