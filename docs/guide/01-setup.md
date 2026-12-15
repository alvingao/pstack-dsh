# Set up pstack

> **DeepSeek Harness note:** this guide was written for Cursor. This port runs on DSH; read [`docs/harness/dsh.md`](../harness/dsh.md) for the tool, subagent, model, and path substitutions. Commands use `/name` without a prefix.


In this page you install the plugin, pick which models pstack uses, and run your first task. Setup is one command plus a short conversation.

## Install the plugin

In DSH, open **Plugins**, choose **Add plugin**, and select the local `pstack-dsh` directory. Confirm the **pstack** row is enabled, then start a new session. Once the package is published, the CLI path is:

```bash
dsh plugin --profile desktop add @tanyun/pstack-dsh
```

The local directory is linked, so a code change needs a plugin disable/enable or an app restart.

## Pick your models

Run:

```text
/setup-pstack
```

[`/setup-pstack`](../../skills/setup-pstack/SKILL.md) calls DSH's `list_subagent_models`, asks for a reasoning budget, shows each role (code delegates, judgment, review panels), and asks what you want. It writes `.dsh/pstack-models.json` for this project, or `~/.dsh/pstack-models.json` for every workspace. Every loaded pstack skill reads the chosen file.

The route file is version 2. It holds named profiles. Each profile has its own budget and routes, and one profile is active. Open the **Configure** page on the **Plugins → pstack** row to switch the active profile or edit routes without a conversation. `/setup-pstack` writes the same file.

To let pstack use GLM, a gateway, or another provider, first open **Plugins → Subagent → Model selection** in DSH, enable it, and select the routes subagents may use. The policy is sampled when a top-level session is created, so start a new session before running setup again.

With one authorized route, `/setup-pstack` uses it for every role, repeats panel seats, and says that vendor diversity is reduced. The budget still tunes reasoning: code and judgment can run at `high` or `max`, exploration at `low`. A role set to `inherit-parent` passes no route or effort and runs on the session's current model. Re-running `/setup-pstack` replaces the role file; the skill keeps the choices it recognizes.

## Accept the verification offers, or don't

At the end of setup, `/setup-pstack` looks for a way to prove app behavior in your project, either a `verify-*` skill or an existing harness. If it finds neither, it offers once to generate one with [`/create-verification-skill`](../../skills/create-verification-skill/SKILL.md).

Say yes and it writes `.dsh/skills/verify-<app>/`, a project-local skill that teaches agents to drive your app the way a user does. It proves the skill works once before handing it over. Say no and setup moves on. You can run `/create-verification-skill` yourself any time. [Verify and ship](./06-verify-and-ship.md#create-a-project-verification-skill) covers it in depth.

If you're new to pstack, say yes. An agent that can check its own work keeps going until the check passes. An agent that can't hands every result back to you to check by hand. Of everything in this guide, the verification skill pays off the most.

Then setup offers once to generate a formal verification skill with [`/create-formal-verification-skill`](../../skills/create-formal-verification-skill/SKILL.md), unless the project already has one. Tests check the cases someone thought to write. A formal verification skill checks one key property of your code, such as "a job never runs twice at once", in every case within a stated scope. Say yes when your code has concurrency, retries, a state machine, or a parser, where a bug is costly and tests rarely reach the case that breaks. Otherwise say no, and run it later if that changes. [Verify and ship](./06-verify-and-ship.md#prove-a-property-with-a-formal-verification-skill) covers it.

The route file is read on the next skill load. A model-selection policy change needs a new session.

## Keep the cost in check

pstack spends extra tokens on subagents and review panels. That's the price of the rigor. To spend fewer:

- Rerun `/setup-pstack` and pick a smaller reasoning budget or cheaper models. A strong model in the main chat with cheaper, faster models in the code roles is a good split.
- Set a role to `inherit-parent` so it runs on the session's own route.
- Shorten a panel list. Each entry runs one subagent.
- Save `/poteto-mode` for work that needs rigor. A small, obvious edit doesn't.

## Run your first task

Pick something real but small, and describe it the way you'd describe it to a colleague:

```text
/poteto-mode add a --json flag to this command. text output stays byte-identical. verify both.
```

Watch the todo list. Its first items are the matched playbook's steps copied in, the Feature playbook for this prompt.

From here you can type normal follow-ups. To keep `/poteto-mode` on for the whole session, run `/pstack-mode on`; every new turn then starts with a short reminder to apply it. `/pstack-mode off` stops it, and `/pstack-mode status` reports the state. `/poteto-mode` on its own message attaches the skill to that one message, and it fades as the chat moves on.

Next: [Route work through `/poteto-mode`](./02-poteto-mode.md).
