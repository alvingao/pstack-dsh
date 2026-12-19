# Composer capsule

The composer capsule is one connected control in the left tool row of every session composer. Its left segment toggles pstack mode. Its right segment selects a profile for this session only, or shows a hint when no profile is usable. Both segments send normal slash commands, so command rows can appear in Chat. The route file never changes.

## Sub-features

- `capsule-visible` shows one connected capsule in each composer that renders `conversation.input.left` while the host exposes the `pstack` projection. Before the options arrive, the right segment reads `Loading…`.
- `capsule-mode-toggle` sends `/pstack-mode on` or `/pstack-mode off`, disables during the command, and reads `aria-pressed` from the host `pstack` projection.
- `capsule-profile-select` shows `Follow file default (<active>)` or `Follow file default (no active profile)` and the usable profile names. Selecting a name sends `/pstack-profile <name>`; selecting follow sends `/pstack-profile off`. The route file and its `activeProfile` never change.
- `capsule-session-tag` shows the `this session` tag beside the select when the session has an override, including an override equal to the file default.
- `capsule-missing-pick` keeps the stored pick selected in a disabled option that names the fallback, for example `small (missing; using large)` or `small (missing; no active profile)`.
- `capsule-unconfigured` replaces the select with a keyboard-focusable `Not configured` button when the file is missing, malformed, or holds no usable profile. Hover, focus, and click reveal the `/setup-pstack` and Configure hint. A second click, blur, an outside click, or Escape closes the hint. The mode segment still works.
- `capsule-unavailable` shows `Unavailable` with the read error instead of `Not configured` for a failed options read: an HTTP or network failure, an invalid response, or an existing route file that cannot be read.
- `capsule-command-errors` relies on the Chat row for a handler error and shows a transient capsule error with a live status for an RPC or transport failure, a result with no value, or a result kind outside `success` and `error`. Both refresh options.
- `capsule-locale` uses English and Simplified Chinese strings, including `未配置` and `不可用`.
- `capsule-layout` keeps labels concise with ellipsis and titles on long names. The capsule uses the host theme tokens.

## How to get to it (user POV)

- Open any session composer. Find the connected `pstack` capsule in the left tool row.
- Click the left `pstack` segment to toggle mode. Read the `pstack-mode` command row in Chat and inspect the session log.
- Open the right select. Pick a profile name to use it for this session only, or pick the file-default option to clear the pick. Read the `pstack-profile` command row and the `this session` tag.
- Remove the route file or leave it malformed. The right segment shows `Not configured`. Hover, focus, or click the button to read the hint.
- Edit the route file to remove the picked profile, then reload. The select keeps the missing pick shown with the fallback named.

## Driving it with verify.mjs

Preconditions:

- The branch is built and installed in a disposable run. Use `node "$VERIFY" launch --run composer-capsule` and require `node "$VERIFY" doctor --run composer-capsule` to exit `0`.
- Open a session composer. The helper's launch baseline lands on the home composer.
- The baseline requires no project or user route file. `<workspaceDir>` is the `workspaceDir` field from the launch output. The Drive `Seed profiles` step defines the seeded route file at `<workspaceDir>/.dsh/pstack-models.json`.
- No provider credential is needed for command rows. Do not sign in or add a key.

Drive:

- **Baseline without a route file.** Run `node "$VERIFY" snapshot --name capsule-01-baseline --run composer-capsule` and `node "$VERIFY" screenshot --name capsule-01-baseline --run composer-capsule`. The left composer tool row shows the `pstack mode` button and a `Not configured` button in place of the combobox.
- **Open the hint.** Click `Not configured`, then snapshot. Expect the tooltip `No pstack profile is available. Run /setup-pstack or create one on the pstack Configure page under Plugins.` The hint is not clipped by the composer.
- **Toggle on.** Click `pstack mode`, then run `inspect`. Expect a `pstack-mode` command with kind `success` and the text for enabling sticky mode. The mode button shows the pressed state and accent background from the host projection.
- **Seed profiles.** Write version 2 with `activeProfile: "large"` and profiles `large`, `small`, and `profile 2` to `<workspaceDir>/.dsh/pstack-models.json`. Reload, then snapshot. The combobox reads `Follow file default (large)` and lists `large`, `small`, and `profile 2`.
- **Pick a profile.** Run `node "$VERIFY" select --role combobox --name "Session pstack profile" --value "small" --run composer-capsule`, then run `node "$VERIFY" expect-value --role combobox --name "Session pstack profile" --value "small" --run composer-capsule`. Run `inspect`. Expect a `pstack-profile` command with kind `success` and the text `pstack profile for this session: small. New sessions still use large.`. A snapshot shows the `this session` tag. The route file still has `activeProfile: "large"`.
- **Pick a spaced name.** Select `profile 2` and wait for its value. `inspect` shows a `pstack-profile` command with args ` profile 2`, kind `success`. The route file still has `activeProfile: "large"`.
- **Follow the file default.** Select `Follow file default (large)` and inspect. Expect a `pstack-profile` command with kind `success` and the text `This session follows the file's active profile again.`. The `this session` tag disappears.
- **Toggle off.** Click `pstack mode` and inspect. Expect a `pstack-mode` command with kind `success` and the text `pstack mode is off for this session.`.
- **Missing pick.** Pick `small`, remove `small` from the route file by hand, and reload. The combobox keeps a disabled selected option `small (missing; using large)`. The follow option and `large` remain selectable. The `this session` tag stays because the stored pick is still present.

## Gotchas

- The mode segment reads the host `pstack` projection. It does not flip on click; wait for the command event or the projection update.
- The pick is session-only. The route file and `activeProfile` must not change. A pick equal to `activeProfile` still counts as an override and shows the tag.
- Selecting follow sends `/pstack-profile off`. It does not edit the file.
- `Not configured` covers a missing route file, a malformed file, and a parsed file with no usable profiles. `Unavailable` covers an HTTP or network read failure, an invalid options response, and an existing file that cannot be read; it shows the error.
- A handler error already has a Chat row. Do not require an inline capsule error for it. A command that cannot be sent shows the transient status `Command not sent: <error>`. A result with no value or a result kind outside `success` and `error` shows `Command not sent: The command did not run.`.
- The helper does not simulate window focus, hover, or HTTP failures. Unit tests cover window focus, hover, and the `Unavailable` states. A live drive can check click help but does not prove those other paths.
- The option list filters out blank, reserved, and padded profile names. A stored active profile that is a reserved key still appears as the file default because it is an own key of the parsed profiles, provided the file also holds at least one addressable profile. Without one, the capsule shows `Not configured`.
- The capsule does not poll the route file. It reads options again on mount, on a session or `cwd` change, on window focus, on hint or select focus or click, and after a command settles. A hand edit needs `reload` or one of those events.
- The helper's `snapshot` and `inspect` write no route-file edits. Seed and edit the workspace route file by hand at `<workspaceDir>/.dsh/pstack-models.json`.
