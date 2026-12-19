# pstack models in DSH Settings

The DSH Settings panel lists a `pstack models` section (Chinese UI: `pstack 模型`). It shows the compact route editor in the narrow settings column and edits the user-wide `~/.dsh/pstack-models.json` file only. The Plugins page keeps the wide Configure page.

## Sub-features

- `settings-open` opens Settings from the Account menu and shows the `pstack models` navigation entry.
- `settings-profile` creates a profile through the inline name row and makes it the active profile.
- `settings-budget` sets the profile's reasoning budget.
- `settings-route` expands a role row and selects a provider and model for a seat.
- `settings-seats` adds seats and shows every seat of a panel role stacked under its row.
- `settings-save` saves the user file and reports `Saved.`.
- `settings-delete` asks for confirmation, removes the active profile from the draft, and lets `Restore` bring it back.
- `settings-locale` shows the same section in Chinese after the language switch.

## How to get to it (user POV)

- Choose the account menu, then `Settings`.
- Choose `pstack models` in the settings navigation.
- Choose `New`, enter a profile name in the inline `New` field, and confirm with `Enter` or the inline `New` button.
- Choose a value in `Reasoning budget`.
- Choose a role row to expand its editor. Choose `Custom` for a seat, pick Provider and Model, then choose `Add seat` for another seat. Choose the role row again to collapse it.
- Choose `Save`. `Restore` discards the unsaved draft and reloads the saved file.
- Choose `Delete` to remove the active profile after a confirmation. The wide Configure page asks nothing.

## Driving it with verify.mjs

Preconditions:

- The run is fresh, `node "$VERIFY" doctor` exits `0`, and no `~/.dsh/pstack-models.json` exists.
- The catalog offers `DeepSeek API` and `deepseek-flash`. Choosing that model sets effort to `high`.
- The UI is English at the baseline. The last step switches to Chinese and back.

- **Open the section.** Run `node "$VERIFY" click --role button --name "Account menu"`, `node "$VERIFY" click --role menuitem --name "Settings"`, `node "$VERIFY" click --role button --name "pstack models"`, `node "$VERIFY" expect-text --text "Role routes"`, `node "$VERIFY" snapshot --name 01-settings-baseline`, and `node "$VERIFY" screenshot --name 01-settings-baseline`. The section shows the Profiles card, `Role routes`, the user file path in the footer, and `No profile is active`.
- **Create a profile.** Run `node "$VERIFY" click --role button --name "New"`, `node "$VERIFY" fill --role textbox --name "New" --value default`, and `node "$VERIFY" press --key Enter`. The inline input carries the mode name `New` and opens focused, so `Enter` confirms. The row list appears with all ten roles.
- **Set the budget.** Run `node "$VERIFY" select --role combobox --name "Reasoning budget" --value "large · Highest reasoning"`, `node "$VERIFY" expect-value --role combobox --name "Reasoning budget" --value "large · Highest reasoning"`, and `node "$VERIFY" expect-text --text "Unsaved changes"`.
- **Edit a panel role.** Run `node "$VERIFY" click --role button --name-contains "Arena runners"`, `node "$VERIFY" click --role button --name "arena runners: Custom"`, `node "$VERIFY" select --role combobox --name "arena runners: Provider" --value "DeepSeek API"`, `node "$VERIFY" select --role combobox --name "arena runners: Model" --value "deepseek-flash"`, and `node "$VERIFY" expect-value --role combobox --name "arena runners: Effort" --value high`. Run `node "$VERIFY" click --role button --name "＋ Add seat"`, `node "$VERIFY" click --role button --name "Seat 2: Custom"`, `node "$VERIFY" select --role combobox --name "Seat 2: Provider" --value "DeepSeek API"`, `node "$VERIFY" select --role combobox --name "Seat 2: Model" --value "deepseek-flash"`, then `node "$VERIFY" click --role button --name "＋ Add seat"` again. Run `node "$VERIFY" click --role button --name-contains "Arena runners"` to collapse the row. The row shows three stacked numbered chips, and its seat badge reads `3 seats`.
- **Save.** Run `node "$VERIFY" click --role button --name "Save"`, `node "$VERIFY" expect-text --text "Saved."`, `node "$VERIFY" snapshot --name 02-settings-saved`, `node "$VERIFY" screenshot --name 02-settings-saved`, and `node "$VERIFY" inspect`. The user file has `activeProfile` `default`, `profiles.default.budget` `large`, and three `arena runners` seat values: two objects with provider `deepseek-official`, model `deepseek-flash`, and effort `high`, then `inherit-parent`.
- **Wide page still renders.** Run `node "$VERIFY" press --key Escape`, close the first-use dialog if it is present, then `node "$VERIFY" click --role button --name "Plugins"`, `node "$VERIFY" click --role button --name "View pstack"`, and `node "$VERIFY" click --role button --name "Configure pstack"`. Run `node "$VERIFY" expect-text --text "Model routes"` and `node "$VERIFY" inspect`.
- **Delete and restore in the compact card.** Run `node "$VERIFY" click --role button --name "Account menu"`, `node "$VERIFY" click --role menuitem --name "Settings"`, and `node "$VERIFY" click --role button --name "pstack models"`. Run `node "$VERIFY" click --role button --name "Delete"` and `node "$VERIFY" expect-text --text "No profile is active"`. The helper accepts the delete dialog. Run `node "$VERIFY" snapshot --name 06-compact-delete`, `node "$VERIFY" click --role button --name "Restore"`, and `node "$VERIFY" expect-value --role combobox --name "Active profile" --value default`. Run `node "$VERIFY" inspect`. The file on disk still holds `default`.
- **Switch to Chinese.** Run `node "$VERIFY" click --role button --name "General"`, `node "$VERIFY" click --role button --name "English"`, and `node "$VERIFY" click --role menuitem --name "中文"`. Run `node "$VERIFY" expect-aria --role button --name "pstack 模型"` and click it. Run `node "$VERIFY" expect-text --text "推理预算"` and `node "$VERIFY" expect-text --text "large · 最高推理"`. Run `node "$VERIFY" snapshot --name 05-settings-zh`. Expand `Arena 选手`; the seat controls read `arena runners: 提供商`, `席位 2: 模型`, and `＋ 添加席位`. To return, choose `通用设置`, the `中文` language button, and `menuitem English`.

## Gotchas

- This DSH release opens Settings from the account menu. The sidebar foot shows the account menu, not a Settings trigger.
- The Settings section always edits the user-wide file, even when the session workspace has a project file. The notice reports the shadowing project file. Use the Plugins → pstack Configure page to edit the project file.
- The Settings section always uses the compact layout at every width; it never switches to the wide Configure layout.
- The `New` and `Rename` manage buttons share their names with the inline confirm buttons. Confirm with `press --key Enter` on the focused inline input instead of a click by name. The compact card has no `Duplicate`. `New` clicked again while the inline row is open resets the name and keeps the row open.
- `expect-value` reads the visible option label of a combobox, not its `value` attribute. Expect `large · Highest reasoning`, not `large`.
- A `Save` on an unchanged file asks nothing. A `Save` over a file changed outside the page asks nothing and overwrites it. `Save` never shows a confirmation dialog for an external change. The helper accepts every dialog. `Delete` in the compact card asks `Delete the active profile?`. When the card has unsaved changes, `Restore` asks `Discard unsaved changes and reload?` before it reloads the file; the helper accepts it.
- A pick in `Active profile` writes the pointer at once when the saved file holds the name and passes validation. The page moves the profile only when that write lands; a failed write leaves the profile as the file has it. A pick of a draft-only name, or a pick over a saved file with invalid routes or names, moves the pointer in the draft only and stays unsaved.
- Panel role rows do not render before an active profile exists. A single-seat panel role shows `1 seats`; roles outside the panel list show no seat badge.
- The Chinese labels are `设置`, `通用设置`, `pstack 模型`, `预设名称`, `推理预算`, `large · 最高推理`, `重命名`, `删除`, `Arena 选手`, `arena runners: 自定义`, `arena runners: 提供商`, `席位 N: 模型`, and `＋ 添加席位`. The Chinese dirty state is `有未保存的更改`, so `expect-text "Unsaved changes"` works only on the English baseline.
- The `Role routes` hint says `up to 3`; `arena cross-judge pool` stops at two seats.
