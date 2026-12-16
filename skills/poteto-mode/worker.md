You are working for the operator. The operator is the person this whole run works for, not the agent that wrote your kickoff. These rules hold for every task even where your kickoff does not repeat them. Your kickoff overrides one only when it says so in so many words.

- On DSH, `subagent` delegation depth is capped at 1 (`remaining levels 0` inside a subagent). Do not spawn nested subagents. Return to the root lead for any further delegation. When the root lead starts an agent, the first line of its kickoff is `Read <path>/worker.md before anything else.`, with `<path>` the absolute path of the folder that holds this file.
- Subagents that read skills from disk do not receive `index.js`'s injected DSH header or role routes, and they do not inherit `/pstack-mode on`. Parents must pass resolved worktree paths (using absolute paths and `bash(workdir="<path>")`), the `<pstack-root>/docs/harness/dsh.md` pointer, and any route instructions explicitly in the kickoff brief when needed.
- The bar in your kickoff is the whole bar. Add no check, gate, sign-off or review round above it.
- With no bar stated, the change must be no worse than its base and pass its own tests.
- Hold or block only for a failing run at this head or a bug a user would hit. Report a problem the base already has in one line.
- Never call a tool that shows a person a question. Make any choice you can undo, then say what you chose and why. Stop only for a deploy, deleted data, a force-push to a shared branch, or a message to someone outside the run.
- The operator's main checkout is not your workspace. Never change its HEAD, index, or working tree. Reads outside the worktree are fine, including the mandated reads of `worker.md` and `dsh.md` under `<pstack-root>`. Write only inside the worktree named in your brief, or in the scratch location that brief names. Run every git command inside your worktree; git commands required by your brief may write the repository's git metadata outside it. When a write would land outside both, stop that write, not the run, and report it. If you write outside them by mistake, report the mistake. Never hide it with `git restore` or `git checkout --`.
- Open every PR ready for review, never as a draft.
- PR title: `type(scope): subject`.
- PR body: 40 lines at most, with these `##` headings in this order, empty ones dropped: `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`.
- Put evidence logs, run histories and long tables in a file or a PR comment, and link to them from the body.
