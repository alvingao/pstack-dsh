# Sticky pstack mode

Sticky pstack mode keeps pstack's poteto-mode active for every later turn in one session. `/pstack-mode status` reports the state. `/pstack-mode on` and `/pstack-mode off` change it. While it is on, DSH adds a short reminder at the first step of the next turn.

## Sub-features

- `mode-status-off` reports off when the session has no earlier on toggle.
- `mode-on` enables sticky mode and states the next-turn reminder.
- `mode-status-on` reports on after the enable.
- `mode-invalid` rejects an argument outside `on`, `off`, and `status`.
- `mode-off` disables sticky mode again.
- `mode-reminder` adds the reminder to the first step of the next turn.

## How to get to it (user POV)

- Type `/pstack-mode status`, `/pstack-mode on`, or `/pstack-mode off` in a session composer and send it.
- Read the `pstack-mode` row in Chat, or inspect the session log.
- Start a turn while mode is on to receive the reminder. The bundled-skill path in [Bundled skill loading](bundled-skills.md) starts that turn.

## Driving it with verify.mjs

Preconditions:

- The run is fresh. `node "$VERIFY" doctor` exits `0`.
- A session composer is open. From the Configure page, run `node "$VERIFY" click --role button --name "New session"`.

- **Status before any toggle.** Run `node "$VERIFY" send --text "/pstack-mode status"` and `node "$VERIFY" inspect`. A `pstack-mode` command has kind `success` and the text `pstack mode is off for this session.`.
- **Enable.** Run `node "$VERIFY" send --text "/pstack-mode on"` and `node "$VERIFY" inspect`. The command has kind `success` and the text `pstack mode is on for this session. Every new turn starts with a short poteto-mode reminder. Run /pstack-mode off to stop it.`.
- **Status after enable.** Run `node "$VERIFY" send --text "/pstack-mode status"` and `node "$VERIFY" inspect`. The command has kind `success` and the text `pstack mode is on for this session.`.
- **Reject an unknown argument.** Run `node "$VERIFY" send --text "/pstack-mode bogus"` and `node "$VERIFY" inspect`. The command has kind `error` and the text `Usage: /pstack-mode on | off | status`.
- **Disable.** Run `node "$VERIFY" send --text "/pstack-mode off"`, `node "$VERIFY" inspect`, `node "$VERIFY" send --text "/pstack-mode status"`, and `node "$VERIFY" inspect`. The `on` path is gone: the commands report `pstack mode is off for this session.`.
- **See the reminder.** Enable again with `node "$VERIFY" send --text "/pstack-mode on"`. Then follow [Bundled skill loading](bundled-skills.md). `node "$VERIFY" inspect` shows a `reminders` entry with the sticky text and the role routes from the project file.

## Gotchas

- DSH records the command argument with a leading space, for example the `args` field for `/pstack-mode status` is not the bare word. Compare `args` after a trim.
- The `pstack-mode` row in Chat is not proof by itself. Use `inspect` to read the session log.
- A slash command does not start a model turn. The reminder appears only on the first step of a turn that starts while mode is on.
- The state comes from `command/run` events. Resume and fork use the same log, so do not add another state field to prove the state.
