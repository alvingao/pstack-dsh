#!/usr/bin/env bash
# Read-only worktree prune audit. Classifies every git worktree by size, merge
# state, uncommitted work, remote/PR state, and the most recent chat that
# operated in it. Emits a table sorted by size with a suggested bucket. Never
# deletes anything; deletion stays a human-gated step in the playbook.
#
# Usage: worktree-audit.sh [-b|--base <ref>] [repo-path]
#   repo-path defaults to the current repo.
#   -b sets the ref the MERGED column checks against (e.g. origin/integration).
#   Without it the base is origin/HEAD, then origin/main, then origin/master.
#   origin/HEAD is the remote's default branch, not necessarily the branch PRs
#   merge into; pass -b when they differ.
set -u

base=""
while [ $# -gt 0 ]; do
	case "$1" in
	-b|--base) [ $# -ge 2 ] || { echo "error: $1 needs a ref" >&2; exit 2; }; base="$2"; shift 2 ;;
	-h|--help) sed -n '2,/^set -u/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
	-*) echo "error: unknown option: $1" >&2; exit 2 ;;
	*) break ;;
	esac
done

if [ -n "${1:-}" ]; then
	repo="$1"
	cd "$repo" || exit 1
	git rev-parse --git-dir >/dev/null 2>&1 || { echo "error: not a git repo: $repo" >&2; exit 1; }
else
	git rev-parse --git-dir >/dev/null 2>&1 || { echo "not in a git repo; pass a repo path" >&2; exit 1; }
fi

logical_dir=$(pwd -L)
physical_dir=$(pwd -P)
git_prefix=$(git rev-parse --show-prefix 2>/dev/null)
if [ -n "$git_prefix" ]; then
	git_prefix="${git_prefix%/}"
	case "$physical_dir" in
	*"/$git_prefix") physical_dir="${physical_dir%"/$git_prefix"}" ;;
	esac
	case "$logical_dir" in
	*"/$git_prefix") logical_dir="${logical_dir%"/$git_prefix"}" ;;
	*) logical_dir="$physical_dir" ;;
	esac
fi

phys_pfx=""
log_pfx=""
if [ "$logical_dir" != "$physical_dir" ]; then
	phys_pfx="$physical_dir"
	log_pfx="$logical_dir"
	while [ "${phys_pfx##*/}" = "${log_pfx##*/}" ] && [ -n "${log_pfx%/*}" ] && [ -n "${phys_pfx%/*}" ]; do
		phys_pfx="${phys_pfx%/*}"
		log_pfx="${log_pfx%/*}"
	done
fi

macos_tmp_alias=0
macos_var_alias=0
[ -L /tmp ] && [ "$(cd /tmp 2>/dev/null && pwd -P)" = "/private/tmp" ] && macos_tmp_alias=1
[ -L /var ] && [ "$(cd /var 2>/dev/null && pwd -P)" = "/private/var" ] && macos_var_alias=1

# Main worktree is the first entry; everything else is a candidate.
main_wt=$(git worktree list --porcelain | sed -n 's/^worktree //p' | head -n 1)

if [ -z "$base" ]; then
	for cand in "$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null)" origin/main origin/master; do
		[ -n "$cand" ] && git rev-parse --verify --quiet "$cand^{commit}" >/dev/null && { base="$cand"; break; }
	done
	[ -z "$base" ] && { echo "error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>" >&2; exit 1; }
	echo "warn: no -b given; MERGED checks against $base" >&2
fi

# The base drives the merge check. The fetch is best-effort (stale is fine for
# a first pass) and runs before the check, since -b may name a branch not
# fetched yet. The explicit refspec creates it even in a single-branch clone.
case "$base" in
origin/*) git fetch origin "+refs/heads/${base#origin/}:refs/remotes/$base" --quiet 2>/dev/null \
	|| echo "warn: could not fetch $base; merged column may be stale" >&2 ;;
esac
git rev-parse --verify --quiet "$base^{commit}" >/dev/null 2>&1 || { echo "error: base ref not found: $base" >&2; exit 1; }

# GNU coreutils (Linux, Homebrew gnubin) reads `stat -f` as file system status
# and `date -r` as a file, so pick the stat and date flags once.
if stat -c %Y / >/dev/null 2>&1; then
	file_mtime() { stat -c %Y "$1" 2>/dev/null; }
	fmt_day() { date -d "@$1" '+%Y-%m-%d'; }
else
	file_mtime() { stat -f %m "$1" 2>/dev/null; }
	fmt_day() { date -r "$1" '+%Y-%m-%d'; }
fi

# PR state by branch, fetched once as [{number, state, head}] with a lowercase
# state. Origin when its CLI can read this repo's PRs, otherwise gh. Empty when
# neither can.
prs=$(mktemp)
if command -v origin >/dev/null 2>&1 \
	&& raw=$(origin pr list --author "@me" --state all --limit 1000 \
		--json number,status,headRef 2>/dev/null); then
	printf '%s' "$raw" | jq '[.[] | {number, state: .status, head: .headRef}]' > "$prs" 2>/dev/null
elif raw=$(gh pr list --author "@me" --state all --limit 1000 \
	--json number,state,headRefName 2>/dev/null); then
	printf '%s' "$raw" | jq '[.[] | {number, state: (.state | ascii_downcase), head: .headRefName}]' > "$prs" 2>/dev/null
fi
[ -s "$prs" ] || echo "[]" > "$prs"

# DSH stores session logs under ~/.dsh/sessions/<projectKey(cwd)>/<uuid>/,
# where projectKey is DSH's exact encoding of the workspace path from
# @deepseek-ai/dsh-session-persistence-jsonl. Session dirs hold
# session*.jsonl (compression "none") or session*.jsonl.zstd.
session_key() {
	if command -v node >/dev/null 2>&1; then
		node -e '
let readable = "", sepRun = false
const cwd = process.argv[1]
for (let i = 0; i < cwd.length; i++) {
  const code = cwd.charCodeAt(i), ch = String.fromCharCode(code)
  if (ch === "/" || ch === "\\" || ch === ":") { if (!sepRun) readable += "-"; sepRun = true }
  else if (ch !== "~" && /^[A-Za-z0-9._-]$/.test(ch)) { readable += ch; sepRun = false }
  else { readable += "~" + code.toString(16).toUpperCase().padStart(4, "0"); sepRun = false }
}
process.stdout.write("--" + (readable.replace(/^-+/, "") || "root").slice(0, 251) + "--")
' "$1"
	else
		printf '%s' "$1" | LC_ALL=C awk '
BEGIN { for (i = 1; i < 256; i++) ord[sprintf("%c", i)] = i }
{
	readable = ""; sepRun = 0; n = length($0)
	for (i = 1; i <= n; i++) {
		ch = substr($0, i, 1); code = ord[ch]
		if (code >= 192) {
			if (code >= 240) { cp = code - 240; len = 3 }
			else if (code >= 224) { cp = code - 224; len = 2 }
			else { cp = code - 192; len = 1 }
			for (j = 0; j < len; j++) {
				cc = ord[substr($0, i + 1 + j, 1)]
				cp = cp * 64 + (cc >= 128 && cc < 192 ? cc - 128 : 0)
			}
			i += len
			if (cp > 65535) {
				cp -= 65536
				readable = readable "~" sprintf("%04X", 55296 + int(cp / 1024)) "~" sprintf("%04X", 56320 + (cp % 1024))
			} else readable = readable "~" sprintf("%04X", cp)
			sepRun = 0
		} else if (ch == "/" || ch == "\\" || ch == ":") {
			if (!sepRun) readable = readable "-"
			sepRun = 1
		} else if (ch ~ /^[A-Za-z0-9._-]$/) {
			readable = readable ch
			sepRun = 0
		} else {
			readable = readable "~" sprintf("%04X", code)
			sepRun = 0
		}
	}
	sub(/^-+/, "", readable)
	if (readable == "") readable = "root"
	if (length(readable) > 251) readable = substr(readable, 1, 251)
	printf "--%s--\n", readable
}'
	fi
}

add_unique_alias() {
	local cand="$1" existing
	[ -z "$cand" ] && return
	for existing in "${path_aliases[@]}"; do
		[ "$existing" = "$cand" ] && return
	done
	path_aliases+=("$cand")
}

collect_path_aliases() {
	local p="$1" alias
	path_aliases=("$p")
	if [ -n "$phys_pfx" ]; then
		if [ "$p" = "$phys_pfx" ]; then
			add_unique_alias "$log_pfx"
		elif [ "${p#"$phys_pfx/"}" != "$p" ]; then
			add_unique_alias "$log_pfx/${p#"$phys_pfx/"}"
		fi
	fi
	for alias in "${path_aliases[@]}"; do
		if [ "$macos_tmp_alias" -eq 1 ]; then
			if [ "$alias" = "/private/tmp" ]; then
				add_unique_alias "/tmp"
			elif [ "${alias#/private/tmp/}" != "$alias" ]; then
				add_unique_alias "/tmp/${alias#/private/tmp/}"
			fi
		fi
		if [ "$macos_var_alias" -eq 1 ]; then
			if [ "$alias" = "/private/var" ]; then
				add_unique_alias "/var"
			elif [ "${alias#/private/var/}" != "$alias" ]; then
				add_unique_alias "/var/${alias#/private/var/}"
			fi
		fi
	done
}

collect_path_aliases "$main_wt"
main_session_dirs=()
for p in "${path_aliases[@]}"; do
	main_session_dirs+=("$HOME/.dsh/sessions/$(session_key "$p")")
done
now=$(date +%s)

zstd_unchecked=0
if command -v zstd >/dev/null 2>&1; then
	zstd_cat() { zstd -dc "$1" 2>/dev/null; }
elif command -v node >/dev/null 2>&1 \
	&& node -e 'process.exit(typeof require("zlib").zstdDecompressSync === "function" ? 0 : 1)'; then
	# DSH appends one zstd frame per write, so a log file is many concatenated
	# frames. zstdDecompressSync stops after the first frame; walk the file with
	# engine.bytesWritten instead. The stdout error handler exits cleanly on
	# EPIPE when the reader (grep -Fq) quits after its first match.
	zstd_cat() {
		node -e 'const fs = require("fs"), zlib = require("zlib")
process.stdout.on("error", () => process.exit(0))
const buf = fs.readFileSync(process.argv[1])
for (let off = 0; off < buf.length; ) {
  const { buffer, engine } = zlib.zstdDecompressSync(buf.subarray(off), { info: true })
  process.stdout.write(buffer)
  if (!engine.bytesWritten) break
  off += engine.bytesWritten
}' "$1" 2>/dev/null
	}
else
	zstd_cat() { return 1; }
	for d in "${main_session_dirs[@]}"; do
		if [ -d "$d" ] && ls "$d"/*/session*.jsonl.zstd >/dev/null 2>&1; then
			echo "warn: neither the zstd CLI nor Node zlib zstd is available; main-checkout session logs unchecked" >&2
			zstd_unchecked=1
			break
		fi
	done
fi

# In DSH's JSONL logs a worktree path is terminated by "/" (something inside
# the worktree), a quote (top-level JSON string), or a backslash (JSON-in-JSON
# escaped strings such as tool/call arguments ending in \" or \n), so
# glint-482 does not match glint-482-r37.
log_mentions_worktree() {
	local file="$1" p
	shift
	local grep_args=()
	for p in "$@"; do
		grep_args+=(-e "$p/" -e "$p\"" -e "$p\\")
	done
	case "$file" in
	*.jsonl.zstd) zstd_cat "$file" | grep -Fq "${grep_args[@]}" ;;
	*.jsonl) grep -Fq "${grep_args[@]}" "$file" 2>/dev/null ;;
	*) return 1 ;;
	esac
}

latest_session_mtime() {
	local latest=0 ts f
	for f in "$1"/*/session*.jsonl "$1"/*/session*.jsonl.zstd; do
		[ -f "$f" ] || continue
		ts=$(file_mtime "$f")
		[ -n "$ts" ] && [ "$ts" -gt "$latest" ] && latest=$ts
	done
	echo "$latest"
}

echo "# base: $base"
printf "SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE\n"

git worktree list --porcelain | sed -n 's/^worktree //p' | while IFS= read -r wt; do
	[ "$wt" = "$main_wt" ] && continue

	size=$(du -sh "$wt" 2>/dev/null | awk '{print $1}')
	head=$(git -C "$wt" rev-parse HEAD 2>/dev/null)
	head_ts=$(git -C "$wt" log -1 --format='%ct' HEAD 2>/dev/null || echo 0)
	age=$([ "$head_ts" -gt 0 ] 2>/dev/null && echo "$(( (now - head_ts) / 86400 ))d" || echo "?")

	# Squash-merged branches are not ancestors of the base, so PR state is the
	# real signal; merge-base only catches fast-forward/rebase merges.
	git merge-base --is-ancestor "$head" "$base" 2>/dev/null && merged=YES || merged=no

	# Distinguish real WIP (tracked edits) from disposable untracked scratch.
	porcelain=$(git -C "$wt" status --porcelain 2>/dev/null)
	if [ -z "$porcelain" ]; then dirty=clean
	elif printf '%s\n' "$porcelain" | grep -qv '^??'; then
		dirty="wip:$(printf '%s\n' "$porcelain" | grep -cv '^??')"
	else dirty="scratch:$(printf '%s\n' "$porcelain" | grep -c '^??')"; fi

	branch=$(git -C "$wt" symbolic-ref --quiet --short HEAD 2>/dev/null || echo "")
	if [ -z "$branch" ]; then remote=detached
	elif git -C "$wt" show-ref --verify --quiet "refs/remotes/origin/$branch"; then
		[ "$(git -C "$wt" rev-parse "origin/$branch" 2>/dev/null)" = "$head" ] \
			&& remote=pushed \
			|| remote="ahead$(git -C "$wt" rev-list --count "origin/$branch..HEAD" 2>/dev/null)"
	else remote=no-remote; fi

	pr=$([ -n "$branch" ] && jq -r --arg b "$branch" \
		'.[] | select(.head==$b) | "#\(.number)/\(.state)"' "$prs" 2>/dev/null | head -1)
	[ -z "$pr" ] && pr="-"

	collect_path_aliases "$wt"
	last_ts=0
	for p in "${path_aliases[@]}"; do
		ts=$(latest_session_mtime "$HOME/.dsh/sessions/$(session_key "$p")")
		[ -n "$ts" ] && [ "$ts" -gt "$last_ts" ] && last_ts=$ts
	done
	for d in "${main_session_dirs[@]}"; do
		for f in "$d"/*/session*.jsonl "$d"/*/session*.jsonl.zstd; do
			[ -f "$f" ] || continue
			log_mentions_worktree "$f" "${path_aliases[@]}" || continue
			ts=$(file_mtime "$f")
			[ -n "$ts" ] && [ "$ts" -gt "$last_ts" ] && last_ts=$ts
		done
	done
	last="-"
	if [ "$last_ts" -gt 0 ]; then
		day=$(fmt_day "$last_ts" 2>/dev/null)
		[ -n "$day" ] && last=$day
	fi
	recent=$([ "$last_ts" -gt 0 ] 2>/dev/null && [ $(( (now - last_ts) / 86400 )) -le 4 ] && echo yes || echo no)

	case "$dirty" in wip:*) bucket=hold-wip ;; *)
		case "$pr" in */open|*/draft) bucket=hold-open-pr ;; *)
			if [ "$recent" = yes ]; then bucket=verify-recent-chat
			elif [ "$merged" = YES ] || [ "$pr" != "-" ]; then
				[ "$zstd_unchecked" -eq 1 ] && bucket=review || bucket=safe
			else bucket=review; fi ;;
		esac ;;
	esac

	printf "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n" \
		"$size" "$age" "$merged" "$dirty" "$remote" "$pr" "$last" "$bucket" "$wt"
done | sort -t$'\t' -k1,1 -rh

rm -f "$prs"
