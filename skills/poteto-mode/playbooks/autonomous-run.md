### Autonomous run

**You own the exit condition. Define done, then drive to it without stopping.**

1. State the exit condition as a checkable predicate before the first iteration (tests green, repro fixed, all N PRs merged, pixel-diff zero).
2. Pick the continuation and wake mechanism. Use DSH's native `create_goal` for automatic continuation across rounds until the exit predicate holds. Pair it with DSH's scheduled tasks (`schedule_create`) or a background watcher for external events (CI, a merge, a ref advancing), with a long time-based heartbeat as fallback. No event gets a fixed-interval heartbeat sized to when the result is worth re-checking. Optionally use `workflow` for large multi-agent fan-out. Pick each subagent's reasoning level for the job, per the Subagents section.
3. Each iteration dispatches a fresh worker through poteto-mode to make the smallest change the evidence justifies, verifies it against the predicate, commits if it advanced, discards changes that didn't help. Belt-and-suspenders that "might help" gets reverted, not left to ride.
   Sequence the work via the **sequence-verifiable-units** principle skill, verifying each unit before the next instead of batching checks at the end.
4. Mid-run discoveries that support the goal are yours. Dispatch a fresh worker through poteto-mode to address broken skills, related bugs, flaky verifiers, review noise, tooling failures, orphaned follow-ups, and fixable drift. Put out-of-band fixes in their own PR. Non-trivial PRs opened during an autonomous run pass through `playbooks/opening-a-pr.md`'s flat root-led blinded adversarial review-fix loop (bounded to 2 to 3 rounds). Do not park reversible work for the human or use `ask_user_question`. Surface only irreversible actions, genuine product or preference calls no experiment can settle, or a real dead end. Keep the predicate as the main drive, and return to it after each side fix.
5. Checkpoint every iteration via the **show-me-your-work** skill, a row for what changed and whether the predicate moved.
6. Stop when the predicate is met. A plateau is not a stop, so keep going and pivot your approach to push past it. Surface a genuine dead end rather than spinning, and never relax the predicate to declare victory.

**Reply:** the exit condition, iterations run, what landed, what was discarded, final predicate state.
