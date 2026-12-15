#!/usr/bin/env bash
# Reserve a worktree name for one DSH session before enter_worktree runs.
# enter_worktree enters an existing worktree by name with no collision
# error, so two sessions that use one name share one checkout, and the
# second can revert the first session's uncommitted edits.
#
# Usage: worktree-claim.sh <name>            reserve <name> for this session
#        worktree-claim.sh --release <name>  drop the reservation (idempotent)
#        worktree-claim.sh --adopt <name>    claim an existing worktree that has no claim
set -u

usage() {
	echo "usage: worktree-claim.sh <name> | --release <name> | --adopt <name>" >&2
	exit 2
}

release=
adopt=
case "${1:-}" in
	--release)
		[ $# -eq 2 ] || usage
		release=1
		name=$2
		;;
	--adopt)
		[ $# -eq 2 ] || usage
		adopt=1
		name=$2
		;;
	"") usage ;;
	*)
		[ $# -eq 1 ] || usage
		name=$1
		;;
esac

git check-ref-format --branch "$name" >/dev/null 2>&1 || { echo "error: invalid name" >&2; exit 2; }

if [ -z "$release" ] && [ -z "${DSH_SESSION_ID:-}" ]; then
	echo "error: DSH_SESSION_ID is unset; run this from a DSH session" >&2
	exit 2
fi

common_dir=$(git rev-parse --git-common-dir 2>/dev/null) || { echo "error: not a git repository" >&2; exit 2; }
# Linked worktrees report an absolute path; the main worktree may report a
# path relative to the caller's directory.
case "$common_dir" in
	/*) ;;
	*) common_dir="$(pwd)/$common_dir" ;;
esac
claims_dir="$common_dir/pstack-worktree-claims"
claim="$claims_dir/$name"

if [ -n "$release" ]; then
	rm -f "$claim" || { echo "error: cannot release $name" >&2; exit 1; }
	[ "$(dirname "$claim")" = "$claims_dir" ] || rmdir "$(dirname "$claim")" 2>/dev/null
	echo "released: $name"
	exit 0
fi

owner=$(sed -n 's/^session=\(.*\)$/\1/p' "$claim" 2>/dev/null)

# enter_worktree resolves <name> under the calling checkout, so the pool is
# the caller's toplevel, which is a linked worktree when the caller sits in one.
root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "error: cannot find the worktree root" >&2; exit 2; }
pool="$root/.agents/worktrees"
found_path=""
found_branch=""
wt_path=""
wt_branch=""
check_block() {
	[ -n "$wt_path" ] || return 0
	if [ "$wt_branch" = "refs/heads/$name" ] || [ "${wt_path#"$pool"/}" = "$name" ]; then
		found_path=$wt_path
		found_branch=$wt_branch
	fi
}
while IFS= read -r line; do
	case "$line" in
		"worktree "*)
			check_block
			wt_path=${line#worktree }
			wt_branch=""
			;;
		"branch "*) wt_branch=${line#branch } ;;
		detached|bare) [ -n "$wt_branch" ] || wt_branch=$line ;;
	esac
done < <(git worktree list --porcelain 2>/dev/null)
check_block

refuse_claimed() {
	at=$(sed -n 's/^at=\(.*\)$/\1/p' "$claim" 2>/dev/null)
	[ -n "$at" ] || at=unknown
	echo "claimed-by: $name is reserved by session $owner at $at; pick another name" >&2
	exit 1
}

if [ -n "$found_path" ] && [ "$owner" != "$DSH_SESSION_ID" ] && { [ -z "$adopt" ] || [ -n "$owner" ]; }; then
	holder=$owner
	[ -n "$holder" ] || holder=unknown
	echo "occupied: $name is a worktree at $found_path (branch $found_branch) held by session $holder; pick another name" >&2
	exit 1
fi

if [ -n "$owner" ] && [ "$owner" != "$DSH_SESSION_ID" ]; then
	refuse_claimed
fi

if [ "$owner" = "$DSH_SESSION_ID" ]; then
	echo "resume: $name"
	exit 0
fi

if [ -z "$found_path" ] && git show-ref --verify --quiet "refs/heads/$name"; then
	echo "branch-exists: $name is already a branch, so enter_worktree cannot create its worktree; pick another name" >&2
	exit 1
fi

# The noclobber create is atomic, so a race on one name yields one claimed
# and one refusal.
mkdir -p "$(dirname "$claim")" || { echo "error: cannot create $claims_dir" >&2; exit 1; }
if (set -C; printf 'session=%s\nat=%s\n' "$DSH_SESSION_ID" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$claim") 2>/dev/null; then
	echo "claimed: $name"
	exit 0
fi
owner=$(sed -n 's/^session=\(.*\)$/\1/p' "$claim" 2>/dev/null)
if [ -n "$owner" ] && [ "$owner" != "$DSH_SESSION_ID" ]; then
	refuse_claimed
fi
if [ "$owner" = "$DSH_SESSION_ID" ]; then
	echo "resume: $name"
	exit 0
fi
echo "error: could not write $claim" >&2
exit 1
