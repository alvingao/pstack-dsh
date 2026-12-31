### Feature

**You own the design, triage, and integration. Delegate implementation. Keep formal code review with the blinded review seats. Stay in the lead.**

1. Trace the affected subsystem.
2. `architect` for the shape.
3. Write the throughput checkpoint as four todo items. A dimension that genuinely does not apply (single file, no fan-out) keeps its item with `n/a: <reason>` rather than being dropped:
   - **Blocking first steps.** Gates run before fan-out.
   - **Independent workstreams.** Disjoint files, services, or layers parallelize. Shared writes serialize.
   - **Shared mutable state.** Default to splitting the target (the **separate-before-serializing-shared-state** principle skill). Serialize only for real invariants.
   - **Smallest safe decomposition.** If one worker is best, name why.
4. Delegate code-writing to a subagent using the `feature, refactoring` route in the pstack header with a specific scope (file paths, named data shape and its organizing structure per **principle-model-the-domain**, a state machine over scattered booleans, a table/registry over branching, a typed model over repeated shape assumptions, chosen before the delegate writes logic, and success criteria). Pick each subagent's reasoning level for the job, per the Subagents section. If the same verification check fails twice on the same brief, escalate the fresh retry to the `judgment and prose` role per the Subagents section. When the implementation admits multiple valid shapes (error handling, abstraction layer, test structure), delegate via the **arena** skill instead so the runners surface the alternatives and the cross-judge guards the pick. Mandatory: no skip-with-reason escape, and Laziness Protocol does not override it (the gain is review separation, not lines saved). A subagent forbidden to spawn satisfies this by owning the diff directly with the same review separation. No "standing by" reply that waits on a nested agent. Surgical edits, re-ground against the source for upstream-derived files. Port shared-primitive improvements to all consumers and verify each. Commit liberally.
5. Verify on the matching surface. "Inconclusive" or wrong-surface is not a pass. Flag it.
6. Rebase into small, ordered commits. Stack follow-ups.
   Use the **sequence-verifiable-units** principle skill, building, verifying, and committing each small unit before the next.
7. If the design is contested, `interrogate` before shipping.
8. Run **Opening a PR**.

Outside the cleanup passes, the lead does not patch a worker's diff. When the lead finds a defect, record it for triage in the blinded adversarial review-fix loop or dispatch a fresh fixer.

DSH caps `subagent` delegation depth at 1 (`remaining levels 0` inside a subagent), so a delegated worker cannot fan out internally. The root lead owns the checkpoint inline and fans out from the root after the blocking phase. Keep code-coupled work, such as one feature or one migration, on one worker spawned by the root lead. Fan out in parallel from the root for slices that produce independent artifacts, such as audits, cross-subsystem investigations, and competing experiments. Rewrite the checkpoint at phase boundaries. Spawn a fresh worker instead of chaining interrupts.

**Reply:** what you built, what you chose and why, the throughput checkpoint, open decisions. Tables for design alternatives.
