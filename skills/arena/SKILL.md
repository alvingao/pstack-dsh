---
name: arena
description: "Spawn N parallel candidates at the same task, pick a base, graft the strongest parts of the losers into it. Use for /arena, 'arena this', 'throw it in the arena', or when one attempt at a non-trivial artifact would lock in the wrong shape."
disable-model-invocation: true
---

# Arena

Open a todolist with one entry per phase (Frame, Fan out, Cross-judge, Pick, Graft, Verify) before launching anything.

## Phase A: Frame

Every candidate gets the same prompt, so the prompt is the contract.

1. State the artifact each candidate is producing.
2. Derive the rubric, 3-6 concrete gradeable criteria for what success looks like on *this* task. It is the picker's tool in Phase D. Candidates only see the task.
3. Pick the runners from the `arena runners` role in the pstack header, which `/setup-pstack` fills from `.dsh/pstack-models.json` or the user-wide file. Pass each seat's `provider`, `model`, and `reasoning_effort` together on its `subagent` call. A seat set to `inherit-parent` omits all three. When DSH exposes fewer routes than seats, repeat a route and say that vendor diversity is reduced; keep at least two seats. Spawn more for multiple design directions, and repeat one route when the work is generation-bound, not judgment-sensitive. If DSH rejects a route, do not pass it again: drop that seat and report it. Pick each subagent's reasoning level per the Subagents section of the **poteto-mode** skill.
4. Give each candidate its own output location (a git worktree where possible, otherwise `/tmp/arena-<slug>/candidate-<n>/`), per the **separate-before-serializing-shared-state** principle skill.

## Phase B: Fan out

Spawn all N subagents in one assistant message. Give each the task, the path to the shared grounding, its own output path, its role route from step 3, and instructions to produce the artifact and a short rationale naming the alternatives it considered and what it rejected. DSH subagents always run asynchronously; do not wait for them in the same message.

If a candidate produces no output, proceed with N-1 and note the dropout.

## Phase C: Cross-judge

After all Phase B candidates complete, spawn one judge from the `arena cross-judge pool` role in the pstack header. Prefer a provider other than the parent route's provider, in list order; when the pool has only the parent's route, use it and say that the vendor check did not run. A read-only judge still needs the read-only brief from the Subagents section, because DSH has no read-only subagent mode. Pass the judge its route's `provider`, `model`, and `reasoning_effort`, or omit all three for `inherit-parent`. If DSH rejects a route, try the next pool entry once, then skip the judge and say so. While you read in Phase D, the judge scores each candidate, by path label, on each rubric criterion and recommends a base.

## Phase D: Pick a base

Read every candidate end to end before picking. Score each against the rubric criterion by criterion, not on holistic feel, and compare with the cross-judge when Phase C ran one. Agreement on the base confirms the pick. Disagreement means one of you is biased or the rubric was ambiguous. Read both rationales before deciding.

Pick the base a future maintainer can extend most easily without breaking invariants. When two feel tied, prefer the cleaner boundary or smaller API, per the Laziness Protocol.

## Phase E: Graft

Walk each losing candidate once more for what is worth porting into the base, usually one or two things per candidate, not most of it. Hand each graft to a fresh worker on the `feature, refactoring` route, naming the base and the graft, then read the result and verify it in Phase F, per the **redesign-from-first-principles** principle skill, so the result stays coherent under one mental model. Don't paste mechanically.

If the candidates converge on one shape, that is strong agreement. Note it and ship the consensus shape. No graft is needed. If they wildly diverge, Phase A was under-specified. Reframe and re-run rather than averaging the divergence.

## Phase F: Verify

Verify the synthesized artifact like any other output, per the **prove-it-works** principle skill. If verification finds a problem the arena missed, either Phase A was wrong (re-frame and re-run) or a candidate caught it and you missed the graft (go back to Phase E). Don't paper over it.

## Outputs

One synthesized artifact, with a short synthesis note alongside naming the base and why, the cross-judge's verdict or that Phase C skipped the judge, each graft with its source candidate, what was rejected and why, any convergence or dropouts, and the verification result.
