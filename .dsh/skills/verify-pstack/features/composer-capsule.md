# Composer capsule

The composer capsule is one connected control in the left tool row of every session composer. Its left segment toggles pstack mode. Its right segment selects the profile for this session only, or shows a hint when no profile is available. Both segments send normal slash commands, so command rows can appear in Chat. This branch verifies the host projection, the read-only options endpoint, and the client component with unit tests. Live UI verification is pending the root lead.

## Sub-features

- `capsule-visible` shows one connected capsule in each composer that renders `conversation.input.left`.
- `capsule-mode-toggle` sends `/pstack-mode on` or `/pstack-mode off`, disables during the command, and reads `aria-pressed` from the host `pstack` projection.
- `capsule-profile-select` shows `Follow file default (<active>)` or `Follow file default (no active profile)` and the usable profile names. Selecting a name sends `/pstack-profile <name>`; selecting follow sends `/pstack-profile off`. The route file and its `activeProfile` never change.
- `capsule-session-tag` shows the `this session` tag when the session has an override, including an override equal to the file default.
- `capsule-missing-pick` keeps the stored pick selected in a disabled option that names the fallback, for example `small (missing; using large)` or `small (missing; no active profile)`.
- `capsule-unconfigured` replaces the select with a keyboard-focusable `Not configured` button when the file is missing, malformed, or holds no usable profile. Hover, focus, and click reveal the `/setup-pstack` and Configure hint. The mode segment still works.
- `capsule-unavailable` shows `Unavailable` with the HTTP read error instead of `Not configured`.
- `capsule-command-errors` relies on the Chat row for a handler error and shows a transient capsule error with a live status for an RPC or transport failure. Both refresh options.
- `capsule-locale` uses English and Simplified Chinese strings, including `未配置` and `不可用`.
- `capsule-layout` keeps labels concise with ellipsis and titles on long names and checks narrow composer widths in light and dark themes.

## How to get to it (user POV)

- Open any session composer. Find the connected `pstack` capsule in the left tool row.
- Click the left `pstack` segment to toggle mode. Read the `pstack-mode` command row in Chat and inspect the session log.
- Open the right select. Pick a profile name to use it for this session only, or pick the file-default option to clear the pick. Read the `pstack-profile` command row and the `this session` tag.
- Remove the route file or leave it malformed. The right segment shows `Not configured`. Hover, focus, or click the button to read the hint.
- Edit the route file to remove the picked profile. The select keeps the missing pick shown with the fallback named.

## Driving it with verify.mjs

Preconditions:

- The branch is built and installed in a disposable run. Use `node "$VERIFY" launch --run composer-capsule` and require `node "$VERIFY" doctor --run composer-capsule` to exit `0`.
- Open a session composer. The helper's launch baseline lands on the home composer.
- Seed `<workspaceDir>/.dsh/pstack-models.json` with version 2, `activeProfile: "large"`, and profiles `large` and `small`. `<workspaceDir>` is the `workspaceDir` field from the launch output.
- No provider credential is needed for command rows. Do not sign in or add a key.

Suggested drive (live outcomes pending root-lead verification):

- **Baseline.** Run `node "$VERIFY" snapshot --name capsule-01-baseline --run composer-capsule` and `node "$VERIFY" screenshot --name capsule-01-baseline --run composer-capsule`. Look for the `pstack mode` button and the `Session pstack profile` combobox in the left composer tool row.
- **Toggle on.** Run `node "$VERIFY" click --role button --name "pstack mode" --run composer-capsule`, then `node "$VERIFY" inspect --run composer-capsule`. Expect a `pstack-mode` command with kind `success` and the text for enabling sticky mode. Take a snapshot and check that the mode segment shows the pressed state from the host projection.
- **Toggle off.** Click `pstack mode` again and inspect. Expect a second `pstack-mode` command with the disable text.
- **Pick a profile.** Run `node "$VERIFY" select --role combobox --name "Session pstack profile" --value "small" --run composer-capsule`, then `node "$VERIFY" inspect --run composer-capsule`. Expect a `pstack-profile` command with kind `success` and the text `pstack profile for this session: small. New sessions still use large.`. Take a snapshot and look for the `this session` tag. Inspect the route file and confirm `activeProfile` is still `large`.
- **Follow the file default.** Select `Follow file default (large)` in the same combobox and inspect. Expect a `pstack-profile` command with kind `success` and the text `This session follows the file's active profile again.`.
- **Unconfigured.** Start a fresh run with no route file, or remove the project file, then reload and snapshot. The right segment must be a button named `Not configured`, not a combobox. Click it and snapshot to read the hint. Click `pstack mode` and inspect to confirm the mode segment still logs its command.
- **Missing pick.** Pick `small`, then remove `small` from the route file by hand and reload. The combobox must keep a disabled selected option `small (missing; using large)` while the follow option and `large` remain selectable.
- **Narrow and theme checks.** Resize the composer to a narrow width and repeat the baseline snapshot in light and dark themes. Check for ellipsis on long profile names, title text, focus outlines, and no clipping of the hint.

## Gotchas

- The mode segment reads the host `pstack` projection. It does not flip on click; wait for the command event or the projection update.
- The pick is session-only. The route file and `activeProfile` must not change. A pick equal to `activeProfile` still counts as an override and shows the tag.
- Selecting follow sends `/pstack-profile off`. It does not edit the file.
- `Not configured` covers a missing route file, a malformed file, and a parsed file with no usable profiles. `Unavailable` covers an HTTP read failure and shows the error.
- A handler error already has a Chat row. Do not require an inline capsule error for it. Only a command that cannot be sent shows the transient capsule error.
- The helper does not simulate window focus, hover, or arbitrary HTTP failures. The branch unit tests cover those paths; the live drive should use a keyboard focus or pointer check where available and should not claim an unobserved `Unavailable` state.
- The option list filters out blank, reserved, and padded profile names. A stored active profile that is a reserved key still appears as the file default because it is an own key of the parsed profiles.
- The helper's `snapshot` and `inspect` write no route-file edits. Seed and edit the workspace route file by hand at `<workspaceDir>/.dsh/pstack-models.json`.
