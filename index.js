/**
 * `@tanyun/pstack-dsh` — poteto's pstack, ported to DeepSeek Harness.
 *
 * Registers one skill provider for every bundled `<root>/skills/<name>/SKILL.md`
 * and the per-session `/pstack-mode` toggle. Every loaded skill carries the DSH
 * harness mapping and the current role routes, so a skill invoked with `/name`
 * or through DSH's `skill` tool works without the reader having to remember
 * Cursor's vocabulary.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { discoverSkills, parseFrontmatter } from './lib/skills.js'
import { renderRoutes, routesFile } from './lib/routes.js'
import { installMode } from './lib/mode.js'
import { installWorktreeGuard } from './lib/worktree-guard.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'pstack'

/** The skill registry is the one required service. */
export const inject = ['skills']

const PROVIDER = 'pstack'

function renderHeader(root) {
  return [
    '> **pstack on DeepSeek Harness.** pstack root: `' + root + '`. This repository is a port of [poteto\'s pstack](https://github.com/cursor/plugins/tree/main/pstack) from Cursor. Read `' + root + '/docs/harness/dsh.md` once per session for the full mapping; it overrides Cursor wording in this file.',
    '>',
    '> - Tools: `Task`/subagents → `subagent` (no working-directory parameter, max delegation depth 1); `Shell` → `bash`; `Read` → `read`; `Write` → `write`; `Edit` → `edit`; `Grep` → `grep`; `Glob` → `glob`; `AskQuestion` → `ask_user_question`; a todolist → `todo_write`.',
    '> - Run a bundled skill by reading `' + root + '/skills/<name>/SKILL.md`. `/name` also works in direct user input. DSH\'s `skill` tool only loads model-invocable skills; pstack skills are invoked by the user or read from disk.',
    '> - Cursor model slugs are not DSH routes. Use the role routes below, and pass `provider`, `model`, and `reasoning_effort` together on `subagent` calls; omit all three for `inherit-parent`.',
    '> - DSH substitutes: `/deslop` ships as a bundled skill for code slop, non-trivial PRs run `opening-a-pr.md`\'s root-led pre-PR adversarial review-fix loop in place of Bugbot, and `verify-*` skills replace `control-ui`/`control-cli`. Remaining Cursor-only steps (Automations, Custom Modes, cloud agents, other `cursor-team-kit` tools) are skipped: reply `Skipped on DSH: <step>. <reason>.` and continue.',
    '> - DSH session logs are zstd-compressed under `~/.dsh/sessions/`. When a step needs a transcript you cannot read, say it was skipped.',
  ].join('\n')
}

/** Build the immutable provider object registered on `ctx.skills`. */
function createProvider(root) {
  const { candidates, warnings } = discoverSkills(root)
  const byName = new Map(candidates.map(candidate => [candidate.name, candidate]))
  const header = renderHeader(root)

  const provider = {
    name: PROVIDER,
    list: () => Promise.resolve(candidates.map(({ directory, file, ...candidate }) => candidate)),
    async get(candidate, options) {
      const known = byName.get(candidate.name) ?? candidate
      const { data, body } = parseFrontmatter(readFileSync(known.file, 'utf8'))
      return {
        name: typeof data.name === 'string' ? data.name : known.name,
        description: typeof data.description === 'string' ? data.description : known.description,
        invocation: known.invocation,
        provider: PROVIDER,
        source: 'bundled',
        resourceBase: { kind: 'directory', path: known.directory },
        content: `${header}\n\n${renderRoutes(routesFile(options?.cwd))}\n\n${body.trimStart()}`,
      }
    },
  }
  return { provider, warnings }
}

/**
 * Mount the pstack skill provider and the sticky mode toggle.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  const root = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '')
  const { provider, warnings } = createProvider(root)
  for (const warning of warnings) {
    if (typeof ctx.logger?.warn === 'function') ctx.logger.warn(warning)
    else console.warn(warning)
  }
  ctx.skills.registerProvider(() => provider)
  installMode(ctx, { root, routes: cwd => renderRoutes(routesFile(cwd)) })
  installWorktreeGuard(ctx)
}
