# pstack for DeepSeek Harness

pstack is poteto's engineering methodology for coding agents. This plugin ports it to DeepSeek Harness: 61 skills (including DSH-native `/deslop`), 23 playbooks, two delegate briefs, and a per-session sticky mode.

**Credit:** pstack is created by Lauren Tan ([poteto](https://x.com/poteto)) and published in [`cursor/plugins`](https://github.com/cursor/plugins) under the MIT License. Upstream: <https://github.com/cursor/plugins/tree/main/pstack>. This is an independent port; all methodology and prose are poteto's.

## Use

- `/poteto-mode <task>` matches the task to one playbook and runs the other skills as its steps need them.
- `/pstack-mode on` keeps poteto-mode on for every turn in the session; `/pstack-mode status` reports it; `/pstack-mode off` stops it. State survives resume and fork.
- `/pstack-profile <name>` uses that profile's role routes for this session only; `/pstack-profile off` returns to the file's active profile; `/pstack-profile status` reports the choice. State survives resume and fork.
- The **composer capsule** sits in the left composer tool row. Its left segment toggles pstack mode and its right segment picks the profile for this session only. Both send the same slash commands, so command rows can appear in Chat. The pick never edits the route file. Without a usable profile the right segment shows **Not configured** with a `/setup-pstack` and Configure hint; a failed options read shows **Unavailable**.
- `/setup-pstack` discovers the model routes DSH authorizes, asks for a reasoning budget, and writes named profiles to `.dsh/pstack-models.json` or the user-wide `~/.dsh/pstack-models.json`.
- The **Configure** page on the **Plugins → pstack** row edits the same profiles, switches the active profile, and validates routes against the session's authorized catalog. An unsaved draft is kept in the tab's sessionStorage and offered back when the same file opens again in that tab.
- `/poteto-help` routes a question to the right skill, playbook, or guide page.
- Every bundled skill is available as `/name`; the model can also read `<pstack-root>/skills/<name>/SKILL.md`.

## DSH mapping

The plugin prepends a DeepSeek Harness header and the current role routes to every loaded skill. That header maps Cursor tools, subagent fields, paths, and model slugs to DSH. The long form is in `docs/harness/dsh.md`.

- Subagents use `subagent`; there are no `subagent_type`, `readonly`, `run_in_background`, or `environment` fields.
- Isolation uses `git worktree` instead of Cursor cloud agents.
- Model roles use exact `provider`/`model`/`reasoning_effort` routes; `inherit-parent` omits them.
- Bugbot is replaced for non-trivial PRs by `skills/poteto-mode/playbooks/opening-a-pr.md`'s flat root-led blinded adversarial review-fix loop, run on the open PR after cleanup and before reporting ready (and before code-ready in Autopilot-full and Autopilot-stack), `/deslop` ships as a bundled DSH skill, and `/loop` maps to `create_goal` and `schedule_create`. Remaining Cursor-only features (such as Automations) are skipped with one line: `Skipped on DSH: <step>. <reason>.`

## Limitations

- The skills and guide are in English. Only the project documentation is bilingual.
- pstack's model diversity depends on DSH's Subagent model-selection setting. With one authorized route, panel seats repeat and vendor diversity is reduced.
- The session's model-selection policy is sampled at creation; changing it requires a new session.
- DSH session logs are zstd-compressed. Transcript-dependent steps are skipped with a line when a log cannot be read.
- `make-bot-ui` and the bundled benny automations are Cursor-only; they ship for reference and are skipped on DSH.
- The Cursor plugin manifests are retained for provenance and ignored by DSH.

## License

MIT, Copyright (c) 2026 Lauren Tan; port modifications Copyright (c) 2026 pstack-dsh contributors. See `LICENSE` and `NOTICE.md`.
