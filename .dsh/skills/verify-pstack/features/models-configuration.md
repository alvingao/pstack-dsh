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

## How to get to it (user POV)

- Choose `Plugins` in the sidebar.
- Choose `View pstack`, then `Configure pstack`.
- Choose `Project` or `User` to select the file.
- Enter a name in `Profile name`, choose `New`, choose `Custom` on a role row, set the role selects, then choose `Save`.
- `Rename` opens an inline edit on the active profile card. Confirm with `Rename` or `Enter`. Cancel with `Cancel` or `Escape`.
- `Duplicate` copies the active profile under the name in the `Profile name` field. `Delete` removes the active profile.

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
- **Proof.** Run `node "$VERIFY" proof`. It repeats every path above and records the two files in `state-after-user-save.json` and `state-after-project-save.json`.

## Gotchas

- The page starts in the `User` scope. The `Project` scope edits a different file and starts from its own empty state.
- An unset role row shows an inherit chip. Choose that row's `Custom` button to reveal its selects. The button's name is the role plus `Custom`, such as `bug-fix: Custom`.
- Choose the provider first. The model select fills after the provider changes.
- Choosing a model applies its default effort. The `deepseek-flash` model applies `high` in this environment.
- A profile switch or scope switch can ask for confirmation. The seeded path switches only after a save, so no confirmation appears.
- The route selectors use exact role names. Use `bug-fix: Provider`, not `Provider`.
- The project file shadows the user file for sessions in this workspace. A user-scope save does not change the project file.
