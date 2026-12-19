# Configure model routes

The Configure page edits the pstack role-route files for one project or the user. It creates named profiles, selects an authorized provider and model for a role, saves a version 2 file, and reports when the project file shadows the user file.

## Sub-features

- `models-open` opens the pstack Configure page from the Plugins list.
- `models-empty` shows `No profile is active` for an empty route file.
- `models-profile` creates an active profile with the name in the `Profile name` field.
- `models-route` selects a provider and model for one role and applies the model's default effort.
- `models-save-user` saves the profile to the run-local user route file.
- `models-save-project` saves a separate profile to the project route file.
- `models-shadow` reports that the project file wins for the project.
- `models-rename` renames the active profile through an inline edit. `Enter` confirms and `Escape` cancels.
- `models-duplicate` copies the active profile under the name in the `Profile name` field and makes the copy active.
- `models-delete` removes the active profile with no confirmation. It leaves `No profile is active` while the draft differs from the saved file; if the draft matches the saved file again, it restores the saved active profile.

## How to get to it (user POV)

- Choose `Plugins` in the sidebar.
- Choose `View pstack`, then `Configure pstack`.
- Choose `Project` or `User` to select the file.
- Enter a name in `Profile name`, choose `New`, choose `Custom` on a role row, set the role selects, then choose `Save`.
- `Rename` opens an inline edit on the active profile card. Confirm with `Rename` or `Enter`. Cancel with `Cancel` or `Escape`. A used or reserved name shows an issue and keeps the edit open.
- `Duplicate` copies the active profile under the name in the `Profile name` field and makes the copy active. `Delete` removes the active profile with no confirmation.

## Driving it with verify.mjs

Preconditions:

- The run is fresh, `node "$VERIFY" doctor` exits `0`, and no pstack route file exists.
- The page starts in the `User` scope.
- The catalog offers `DeepSeek API` and `deepseek-flash`.

- **Open the page.** Run `node "$VERIFY" click --role button --name "Plugins"`, `node "$VERIFY" click --role button --name "View pstack"`, and `node "$VERIFY" click --role button --name "Configure pstack"`. Run `node "$VERIFY" snapshot --name 01-configure-baseline` and `node "$VERIFY" screenshot --name 01-configure-baseline`. The baseline shows `No profile is active` and the run-local user file path.
- **Create a user profile.** Run `node "$VERIFY" fill --role textbox --name "Profile name" --value verify-user`, `node "$VERIFY" click --role button --name "New"`, `node "$VERIFY" click --role button --name "feature, refactoring: Custom"`, `node "$VERIFY" select --role combobox --name "feature, refactoring: Provider" --value "DeepSeek API"`, `node "$VERIFY" select --role combobox --name "feature, refactoring: Model" --value "deepseek-flash"`, and `node "$VERIFY" expect-value --role combobox --name "feature, refactoring: Effort" --value high`. The profile is active and the model choice sets effort to `high`.
- **Save the user profile.** Run `node "$VERIFY" click --role button --name "Save"` and `node "$VERIFY" expect-text --text "Saved."`. Run `node "$VERIFY" snapshot --name 02-user-saved` and `node "$VERIFY" screenshot --name 02-user-saved`. Run `node "$VERIFY" inspect`. The user file exists with `"version": 2`. Its `activeProfile` is `verify-user`. The `feature, refactoring` route uses the provider `deepseek-official`, the model `deepseek-flash`, and `reasoning_effort` `high`.
- **Create a project profile.** Run `node "$VERIFY" click --role button --name "Project"`. The page shows `No profile is active` for the separate project file. Run `node "$VERIFY" snapshot --name 03-project-baseline` and `node "$VERIFY" screenshot --name 03-project-baseline`. Run `node "$VERIFY" fill --role textbox --name "Profile name" --value verify-project`, `node "$VERIFY" click --role button --name "New"`, `node "$VERIFY" click --role button --name "bug-fix: Custom"`, `node "$VERIFY" select --role combobox --name "bug-fix: Provider" --value "DeepSeek API"`, `node "$VERIFY" select --role combobox --name "bug-fix: Model" --value "deepseek-flash"`, `node "$VERIFY" click --role button --name "Save"`, and `node "$VERIFY" expect-text --text "Saved."`. Run `node "$VERIFY" inspect`. The project file has `activeProfile` `verify-project`. Its `bug-fix` route uses the provider `deepseek-official`, the model `deepseek-flash`, and `reasoning_effort` `high`. The user file still has `verify-user`.
- **See the shadow notice.** Run `node "$VERIFY" click --role button --name "User"`, `node "$VERIFY" expect-aria --role button --name-contains verify-user`, and `node "$VERIFY" expect-text --text "The project file wins for this project:"`. Run `node "$VERIFY" snapshot --name 05-user-scope-shadowed`. The user scope keeps its own profile and reports the project file as the winner.
- **Rename the user profile.** The page is in the `User` scope on `verify-user`. Run `node "$VERIFY" click --role button --name "Rename"`, `node "$VERIFY" expect-value --role textbox --name "Rename" --value verify-user`, `node "$VERIFY" fill --role textbox --name "Rename" --value verify-renamed`, `node "$VERIFY" press --key Enter`, `node "$VERIFY" expect-aria --role textbox --name "Rename" --not`, `node "$VERIFY" expect-aria --role button --name "verify-renamed"`, `node "$VERIFY" expect-aria --role button --name "verify-user" --not`, and `node "$VERIFY" expect-text --text "Unsaved changes"`. Run `node "$VERIFY" snapshot --name 06-user-rename`. Open `Rename` again, fill `discarded`, and press `Escape`; the card still reads `verify-renamed`.
- **Duplicate and delete.** Run `node "$VERIFY" fill --role textbox --name "Profile name" --value verify-copy` and `node "$VERIFY" click --role button --name "Duplicate"`. Run `node "$VERIFY" expect-aria --role button --name "verify-copy"`, `node "$VERIFY" expect-value --role combobox --name "feature, refactoring: Model" --value deepseek-flash`, `node "$VERIFY" expect-value --role combobox --name "feature, refactoring: Effort" --value high`, and `node "$VERIFY" expect-value --role textbox --name "Profile name" --value profile`. The copy is active with the same route, and the field resets. Run `node "$VERIFY" snapshot --name 07-user-duplicate`. Open `Rename` on the active copy, fill `verify-renamed`, and the page shows `That name is already used.`. Press `Enter`: the edit stays open. Press `Escape` to close the edit; `verify-copy` stays active. Fill `Profile name` with `verify-tmp`, open `Rename`, and choose `New`; the inline edit closes and `verify-tmp` is active. Run `node "$VERIFY" click --role button --name "Delete"`, `node "$VERIFY" click --role button --name "verify-copy"`, `node "$VERIFY" click --role button --name "Delete"`, and `node "$VERIFY" expect-text --text "No profile is active"`. Run `node "$VERIFY" snapshot --name 08-user-delete`. Run `node "$VERIFY" inspect`; the user file still holds `verify-user`, because the draft is not saved.
- **Save the profile changes.** Run `node "$VERIFY" click --role button --name "verify-renamed"`, `node "$VERIFY" click --role button --name "Save"`, and `node "$VERIFY" expect-text --text "Saved."`. The switch asks the unsaved-edits reminder once, and `Save` asks nothing. Run `node "$VERIFY" snapshot --name 09-user-resaved` and `node "$VERIFY" inspect`. The user file has `activeProfile` `verify-renamed` and no other profile. The project file is unchanged.
- **Proof.** Run `node "$VERIFY" proof`. It repeats every path above and records the files in `state-after-user-save.json`, `state-after-project-save.json`, and `state-after-profile-ops.json`.

## Gotchas

- On a fresh run the page starts in the `User` scope. When the workspace already has a project route file, the wide page opens on `Project`. The `Project` scope edits a different file and starts from its own empty state.
- An unset role row shows an inherit chip. Choose that row's `Custom` button to reveal its selects. The button's name is the role plus `Custom`, such as `bug-fix: Custom`.
- Choose the provider first. The model select fills after the provider changes.
- Choosing a model applies its default effort. The `deepseek-flash` model applies `high` in this environment.
- A profile switch or scope switch with unsaved edits asks once. A clean switch the server accepts asks nothing and writes the pointer at once; the page moves the active profile only when that write lands, so a failed write leaves the pointer as the file has it. A switch the server would reject, or a switch to a name the saved file lacks, moves the pointer only and stays unsaved. `Save` never asks a confirmation dialog. A `Save` or a switch over a file changed outside the page asks nothing and overwrites it. The helper accepts every dialog.
- The route selectors use exact role names. Use `bug-fix: Provider`, not `Provider`.
- The project file shadows the user file for sessions in this workspace. A user-scope save does not change the project file.
- The inline rename textbox is named `Rename`. Use `--role textbox --name "Rename"`. The opener button and the confirm button never show together.
- `Delete` asks no confirmation on this page. The active profile leaves the draft, and `No profile is active` shows until you choose another profile. If the delete makes the draft match the saved file again, the page restores the saved active profile instead.
- `New` while the inline rename is open closes the edit and discards the typed name. `Duplicate` is not reachable while the edit is open.
