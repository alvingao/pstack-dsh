---
name: setup-pstack
description: Configure which DeepSeek Harness routes pstack uses per role and at what reasoning effort. Detects the routes this session authorizes and writes .dsh/pstack-models.json or the user-wide file with named profiles. Use for /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
---

# Setup pstack

Write `.dsh/pstack-models.json` for this workspace (the default) or `~/.dsh/pstack-models.json` for every workspace. Every pstack skill reads it. This port runs on DeepSeek Harness, so routes come from DSH's `list_subagent_models` tool, not from Cursor model slugs.

The file is version 2. It holds named profiles. Each profile has a `budget` and `routes` for the ten roles. One profile is `activeProfile`, and pstack uses that profile unless a session picks another with `/pstack-profile <name>`. The **Plugins → pstack** Configure page edits the same file. Use this skill to build a profile through conversation; use that page to switch or fine-tune profiles.

## Steps

### 1. Detect the available routes

Call `list_subagent_models` with no arguments. It lists the providers this session authorizes for subagents. For each provider, call it again with just `provider` to list models; for each model you intend to use, call it once more with `provider` and `model` to read the reasoning efforts that model accepts.

The tool intersects DSH's catalog with this session's model-selection policy. Two consequences matter:

- A session that has model selection off reports only the parent's current route. Every role can still inherit that route; there is no vendor choice.
- A session that has model selection on reports every route the user authorized when the session started. If the list is shorter than the models the user expects, tell them to enable or widen **Plugins → Subagent → Model selection**, then start a new session. The policy is fixed when a top-level session is created.

If the tool is missing entirely, say so, set every role to `inherit-parent`, and continue to step 3 with effort-only advice. Never invent a provider, model, or effort.

### 2. Load current state

If `<project>/.dsh/pstack-models.json` or `~/.dsh/pstack-models.json` exists, read it. Workspace `<project>/.dsh/pstack-models.json` wins over user-wide `~/.dsh/pstack-models.json` when both exist, and `PSTACK_DSH_ROUTES` overrides both, so say which file you are updating.

The active profile supplies the `budget` and `routes` for new sessions. A `/pstack-profile` pick overrides it for one session only. Ask which profile to edit when the file holds several. A version-1 file has no profiles; treat its `budget` and `routes` as the `default` profile, and write version 2 on save. Keep every value the user chose. Keep the profiles you do not edit unchanged. Drop a role key this skill does not define, and say which keys you dropped. Otherwise start from the defaults in step 5.

### 3. Ask for a budget

Use `ask_user_question` rather than free text. Offer these three options, and name the budget of the profile you are editing when the file records one. With no file, say that `large` matches the defaults.

- `large — highest reasoning` (the model's top effort, such as `max` or `xhigh`)
- `medium — high reasoning`
- `small — low reasoning` (cheapest and fastest)

The budget moves each role's reasoning effort down the ladder the model actually reports. It never raises a role above the efforts DSH listed for that model, and it never changes a route's provider or model. The budget is stored on the profile, so two profiles can carry different budgets.

### 4. Map routes to roles

Build the working table for the profile you are editing. If the same route is the only one available, every role uses it and panel roles repeat it; say that vendor diversity is reduced. When several routes are available, spread panel seats across different providers first, then different models on one provider.

| Role key | What uses it | Default shape |
|---|---|---|
| `feature, refactoring` | the feature and refactoring playbooks | one route, code effort |
| `bug-fix` | the bug fix playbook | one route, code effort |
| `perf-issue` | the perf playbook | one route, code effort |
| `hillclimb` | the hillclimb playbook | one route, code effort |
| `judgment and prose` | prose, review judgment, final synthesis | one route, code effort |
| `arena runners` | Arena and Eval candidates | up to three routes, one per seat |
| `arena cross-judge pool` | Arena's cross-judge | up to two routes, ordered by preference |
| `swarm workers` | Swarm workers and every verification lane | one route, one step below code |
| `interrogate reviewers` | Interrogate's three adversarial reviewers | up to three routes, one per seat |
| `how explorer` | the how skill's single explorer | one route, exploration effort |

Use this shape for each role value:

```json
{ "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" }
```

Write the string `"inherit-parent"` instead of an object when the role should run on the session's current route and effort. A panel role may also hold an array of values, one per seat; a repeated entry is valid. Every other role holds exactly one value.

### 5. Confirm and validate

Show the profile name, every role, its route, and its effort. Mark a route that `list_subagent_models` did not report as needing a choice, and never write it. Ask whether to accept the table or change specific roles; offer only routes and efforts the tool reported, plus `inherit-parent`. Use `ask_user_question`.

Every written object needs `provider`, `model`, and `reasoning_effort`. Reject a route the tool did not list. Reject an effort the model did not list. A role may be `"inherit-parent"`, or an array of those values and objects. A single role never holds an array.

### 6. Choose where to save and write it

Default to `<project>/.dsh/pstack-models.json`, which sits inside the workspace and needs no extra approval. Offer the user-wide `~/.dsh/pstack-models.json` when they want every workspace to share the routes; writing there is outside the workspace, so DSH asks for approval. Workspace `<project>/.dsh/pstack-models.json` wins over user-wide `~/.dsh/pstack-models.json` when both exist, and `PSTACK_DSH_ROUTES` overrides both.

Write the chosen file with this shape, overwriting the whole file so re-runs stay idempotent. Keep the JSON valid; a malformed file makes every pstack skill fall back to session routes. Keep every profile you did not edit, and set `activeProfile` to the profile you wrote. A missing or unknown `activeProfile` makes every role inherit, so always name one. Do not write `updatedAt`.

```json
{
  "version": 2,
  "activeProfile": "default",
  "profiles": {
    "default": {
      "budget": "large",
      "routes": {
        "feature, refactoring": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "max" },
        "bug-fix": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "max" },
        "perf-issue": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "max" },
        "hillclimb": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "max" },
        "judgment and prose": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "max" },
        "arena runners": [
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" },
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" },
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" }
        ],
        "arena cross-judge pool": [
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" }
        ],
        "swarm workers": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" },
        "interrogate reviewers": [
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" },
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" },
          { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "high" }
        ],
        "how explorer": { "provider": "deepseek-official", "model": "deepseek-flash", "reasoning_effort": "low" }
      }
    }
  }
}
```

The example above reflects a single-route session. Replace the routes and efforts with what your session actually reported. Name a profile after what it is for, such as `default`, `large`, or `cheap`. Do not name a profile `off` or `status`, and do not pad the name with spaces.

### 7. Confirm

Tell the user whether the file is workspace-local or user-wide, its exact path, and that pstack reads it on the next skill load. If they changed the model-selection policy, tell them to start a new session so the new routes are authorized. Re-running this skill updates the file.

### 8. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with /create-verification-skill." On yes, invoke `/create-verification-skill`. On no, move on without pushing.

### 9. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill (a project skill that runs a model checker, a proof, or another verifier against the code). If not, offer once: "want a formal verification skill, so agents can prove a key property of your code holds in every case in scope, not only the cases tests reach? I can generate one with /create-formal-verification-skill." On yes, invoke `/create-formal-verification-skill`. On no, move on without pushing.
