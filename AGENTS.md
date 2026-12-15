# pstack-dsh developer instructions

This repository builds the pstack-dsh plugin for DeepSeek Harness.

## Live verification of a linked plugin

A running DSH profile may link `@tanyun/pstack-dsh` to this checkout. Do not move the operator's main checkout to a feature branch to test it. Keep the main checkout on its own branch and leave its working tree alone.

Verify a branch live in a second DSH profile that links the plugin to the branch worktree. A temporary install that points at the worktree is also valid. If neither isolated option is available, report that the live check did not run.

The pstack skills define the general worktree and shared-checkout rules. This file defines the local procedure for this repository.
