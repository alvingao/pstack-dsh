---
name: swarm
description: "Fan out N parallel workers, drain them, and return one report. Use for /swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration."
disable-model-invocation: true
---

# Swarm

## Start

Open a todolist with one entry per phase before launching anything.

1. Frame
2. Fan out
3. Aggregate
4. Report

## Phase A: Frame

1. State the done predicate and the artifact or report the swarm must return.
2. Choose the shape. Partition into slices, race N workers on identical briefs, or mix both. For a race or mixed shape, declare `first pass`, `rank all`, or `best-of` before spawning.
3. Pick the worker route from the `swarm workers` role in the pstack header, which `/setup-pstack` fills from `.dsh/pstack-models.json` or the user-wide file. Pass `provider`, `model`, and `reasoning_effort` together on every worker's `subagent` call, or omit all three for `inherit-parent`. For a route race, name each arm's route up front. If DSH rejects a route, do not pass it again: use `inherit-parent` and say so. Pick each subagent's reasoning level per the Subagents section of the **poteto-mode** skill.
4. Give each worker its own writable output when it writes. When workers verify or measure commits, each brief names the exact SHAs. A measurement brief also names the method (sample count, what one sample is, order). The worker records both in its result.

## Phase B: Fan out

Spawn all N workers directly from the root lead in one assistant message with the `subagent` tool and the step 3 route. DSH caps `subagent` delegation depth at 1, so workers cannot spawn nested subagents. DSH subagents always run asynchronously. Do not wait for them in the same message. When workers write, give each one its own `git worktree` through `bash`, and instruct it to use only absolute paths inside that worktree and `bash(workdir="<path>")`. When a worker must start from a non-default pushed branch, tell it to fetch and check out that branch inside its worktree.

Every brief stands alone. Include the goal, scope, exact slice or race arm, how to verify, and what to report. Reports use `PASS`, `ISSUES`, or `BLOCKED` with evidence. A worker that can prove a defect reports `ISSUES` and lists every issue it can prove, not only the first.

If a worker drops out, proceed with N-1 and note it.

## Phase C: Aggregate

Read the terminal results. Drop a result that does not record the SHAs and method its brief names, and respawn that worker once. After a second miss, record a gap. A gap does not count as a pass. For coverage, every required slice needs a result. For a race, apply the selection rule declared up front. Use first pass, rank all, or best-of. Do not paste raw worker dumps.

## Phase D: Report

Return one consolidated in-chat report with a result table, issue one-liners, gaps or dropouts, and the race rule when used.
