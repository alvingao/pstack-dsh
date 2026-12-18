# Bundled skill loading

The plugin supplies 61 bundled skills. DSH exposes each one as `/name` in user input. A `/how` load puts the skill content into a user message after the pstack DSH header and the active role routes. With sticky mode on, the first step of that turn also gets a short pstack reminder.

## Sub-features

- `skill-load` loads a bundled skill by its `/name` command.
- `skill-header` prepends the pstack DSH mapping header to the loaded skill.
- `skill-routes` inserts the active profile's role routes between the DSH header and the skill body.
- `skill-shadow` uses the project route file before the user route file.
- `skill-reminder` adds the sticky reminder with the same role routes.
- `skill-model-reply` is `precondition-blocked` without a provider credential.

## How to get to it (user POV)

- Type `/how <question>` in a session composer and send it. Other bundled skills use the same `/name` form.
- Read the loaded skill content in the session log, or read the `how` skill at `skills/how/SKILL.md`.
- Enable `/pstack-mode on` before the turn to receive the sticky reminder.

## Driving it with verify.mjs

Preconditions:

- The run is fresh and `node "$VERIFY" doctor` exits `0`.
- Complete [Configure model routes](models-configuration.md) through the project save. The project profile is `verify-project` with the `bug-fix` route. The user file holds `verify-user`.
- Enable sticky mode as in [Sticky pstack mode](pstack-mode.md).

- **Load `/how`.** Run `node "$VERIFY" send --text "/how what does this plugin do?"`. Run `node "$VERIFY" inspect`. The `sessions[].skills` array has an entry with `name` `how`, `hasHarnessHeader` true, and `hasRoleRoutes` true.
- **Check the injected route.** The same `roleRoutes` text contains ``Active profile: `verify-project`.`` and ``- `bug-fix`: deepseek-official/deepseek-flash at effort high``. It names the run-local project file and does not contain `verify-user` or `ambient-should-not-appear`.
- **Check the reminder.** The `sessions[].reminders` array has an entry whose `roleRoutes` has the same active profile and `bug-fix` line. Its `seq` is one more than the `how` skill `seq`.
- **Check the model boundary.** Run `node "$VERIFY" inspect`. The `sessions[].errors` array has an entry with code `MISSING_CREDENTIAL` at a later `seq` than the skill and the reminder. The Chat view shows `Failed` and `Injected context`. `node "$VERIFY" snapshot --name 07-skill-invoked` and `node "$VERIFY" screenshot --name 07-skill-invoked` capture that state.
- **Model reply precondition-blocked.** A real model answer needs a provider credential. The observed run stops with `MISSING_CREDENTIAL` and the message names `deepseek-official` and `DEEPSEEK_API_KEY`. Do not claim a model answer or add a credential.
- **Proof.** Run `node "$VERIFY" proof`. Its `state-after-mode-and-skill.json` records the `how` skill, the reminder, and the credential error.

## Gotchas

- The missing credential is not a plugin failure. DSH records the skill content and the reminder before the provider call fails. Use `inspect` and the session log for proof; do not add a key.
- Sixty of the 61 skills set `disable-model-invocation: true`. Invoke them with `/name` in user input, or read `skills/<name>/SKILL.md`. The DSH `skill` tool lists only `setup-pstack`.
- The loaded skill uses the project route file when it exists. A user-file route is `shadowed` for a session in that workspace.
- A `Failed` Chat row after the turn does not mean the skill load failed. Check the `user/message` with `<skill_content name="how">` in the session log.
- The role-route section ends with the rule to pass `provider`, `model`, and `reasoning_effort` together. The seeded proof checks the active profile and the `bug-fix` line, not every line of the section.
- `PSTACK_DSH_ROUTES` overrides both route files. The helper scrubs it from the launch environment, and `proof` injects a conflicting value to confirm the scrub.
- The workspace file wins when it exists. A workspace file that cannot be read prints `No readable` and does not fall back to the user file.
- A panel role with several seats prints `seat 1: ...; seat 2: ...`. An `inherit-parent` seat prints `inherit-parent (omit provider, model, and effort)`. A profile budget prints `Budget: <budget>.`
