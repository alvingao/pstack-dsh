# pstack models in DSH Settings

The DSH Settings panel lists a `pstack models` section (Chinese UI: `pstack 模型`). It shows the compact route editor in the narrow settings column and edits the user-wide `~/.dsh/pstack-models.json` file only. The Plugins page keeps the wide Configure page.

## Sub-features

- `settings-open` opens Settings from the Account menu and shows the `pstack models` navigation entry.
- `settings-profile` creates a profile through the inline name row and makes it the active profile.
- `settings-budget` sets the profile's reasoning budget.
- `settings-route` expands a role row and selects a provider and model for a seat.
- `settings-seats` adds seats and shows every seat of a panel role stacked under its row.
- `settings-save` saves the user file and reports `Saved.`.

## How to get to it (user POV)

- Choose the account menu, then `Settings`.
- Choose `pstack models` in the settings navigation.
- Choose `New`, enter a profile name in `Profile name`, and confirm with the inline `New` button.
- Choose a value in `Reasoning budget`.
- Choose a role row to expand its editor. Choose `Custom` for a seat, pick Provider and Model, then choose `Add seat` for another seat. Choose the role row again to collapse it.
- Choose `Save`.

## Driving it with verify.mjs

Preconditions:

- The run is fresh, `node "$VERIFY" doctor` exits `0`, and no `~/.dsh/pstack-models.json` exists.
- The UI is English at the baseline. Switch to Chinese in General → language button `English` → menuitem `中文`; the navigation entry becomes `pstack 模型`.

- **Open the section.** Run `node "$VERIFY" click --role button --name "Account menu"`, `node "$VERIFY" click --role menuitem --name "Settings"`, `node "$VERIFY" click --role button --name "pstack models"`, `node "$VERIFY" expect-text --text "Role routes"`, `node "$VERIFY" snapshot --name 01-settings-baseline`, and `node "$VERIFY" screenshot --name 01-settings-baseline`. The section shows the Profiles card, `Role routes`, the user file path in the footer, and `No profile is active`.
- **Create a profile.** Run `node "$VERIFY" click --role button --name "New"`, `node "$VERIFY" fill --role textbox --name "Profile name" --value default`, `node "$VERIFY" expect-aria --role textbox --name "Profile name"`. The inline confirm button also has the accessible name `New`, so the helper's name match picks the first `New` button. Confirm with a scripted click on the last `New` button, or by DOM order. The row list appears with all ten roles.
- **Set the budget.** Run `node "$VERIFY" select --role combobox --name "Reasoning budget" --value "large · Highest reasoning"` and `node "$VERIFY" expect-text --text "Unsaved changes"`.
- **Edit a panel role.** Run `node "$VERIFY" click --role button --name-contains "Arena runners"`, `node "$VERIFY" click --role button --name "arena runners: Custom"`, `node "$VERIFY" select --role combobox --name "arena runners: Provider" --value "DeepSeek API"`, `node "$VERIFY" select --role combobox --name "arena runners: Model" --value "deepseek-flash"`, and `node "$VERIFY" expect-value --role combobox --name "arena runners: Effort" --value high`. Run `node "$VERIFY" click --role button --name "＋ Add seat"`, `node "$VERIFY" click --role button --name "Seat 2: Custom"`, `node "$VERIFY" select --role combobox --name "Seat 2: Provider" --value "DeepSeek API"`, `node "$VERIFY" select --role combobox --name "Seat 2: Model" --value "deepseek-flash"`, then `node "$VERIFY" click --role button --name "＋ Add seat"` again. Click the `Arena runners` row button to collapse it. The row shows three stacked numbered chips, and its seat badge reads `3 seats`.
- **Save.** Run `node "$VERIFY" click --role button --name "Save"`, `node "$VERIFY" expect-text --text "Saved."`, `node "$VERIFY" snapshot --name 02-settings-saved`, `node "$VERIFY" screenshot --name 02-settings-saved`, and `node "$VERIFY" inspect`. The user file has `activeProfile` `default`, `profiles.default.budget` `large`, and three `arena runners` seat values: two objects with provider `deepseek-official`, model `deepseek-flash`, and effort `high`, then `inherit-parent`.
- **Wide page still renders.** Run `node "$VERIFY" press --key Escape`, close the first-use dialog if it is present, then `node "$VERIFY" click --role button --name "Plugins"`, `node "$VERIFY" click --role button --name "View pstack"`, and `node "$VERIFY" click --role button --name "Configure pstack"`. Run `node "$VERIFY" expect-text --text "Model routes"` and `node "$VERIFY" inspect`.

## Gotchas

- This DSH release opens Settings from the account menu. The sidebar foot shows the account menu, not a Settings trigger.
- The Settings section always edits the user-wide file, even when the session workspace has a project file. The notice reports the shadowing project file. Use the Plugins → pstack Configure page to edit the project file.
- The Settings section always uses the compact layout at every width; it never switches to the wide Configure layout.
- The `New` and `Rename` manage buttons share their names with the inline confirm buttons. Select the second button by DOM order when the inline row is open.
- The Chinese labels are `pstack 模型`, `预设名称`, `推理预算`, `large · 最高推理`, `Arena 选手`, `arena runners: 自定义`, and `＋ 添加席位`.
- The `Role routes` hint says `up to 3`; `arena cross-judge pool` stops at two seats.
