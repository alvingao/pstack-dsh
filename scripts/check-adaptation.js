#!/usr/bin/env node
/** Fail when Cursor-only vocabulary survives outside its allowed places. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const patterns = [
  [/~?\/?\.cursor\//, 'Cursor path'],
  [/\bsubagent_type\b/, 'Cursor subagent field'],
  [/\brun_in_background\b/, 'Cursor subagent field'],
  [/\breadonly:\s*true\b/, 'Cursor subagent field'],
  [/\bclaude-(?:opus|fable|sonnet|haiku)[-\w.]*/, 'Cursor model slug'],
  [/\bgemini-\d[-\w.]*/, 'Cursor model slug'],
  [/\bgrok-[-\w.]*/, 'Cursor model slug'],
  [/cursor-team-kit/, 'cursor-team-kit command'],
  [/\bCustom Mode/, 'Custom Mode'],
]
const allow = new Set([
  'skills/make-bot-ui/SKILL.md',
  'docs/harness/dsh.md',
  'docs/harness/claude-code.md',
  'NOTICE.md',
  'UPSTREAM.md',
  'README.md',
  'README.zh.md',
  'docs/DETAIL.md',
  'docs/DETAIL.zh.md',
])
const hits = []
for (const directory of ['skills', 'agents', 'docs/guide']) {
  for (const file of walk(join(root, directory))) {
    const rel = relative(root, file)
    if (allow.has(rel) || !rel.endsWith('.md')) continue
    const text = readFileSync(file, 'utf8')
    for (const [pattern, label] of patterns) {
      if (pattern.test(text)) hits.push(`${rel}: ${label}`)
    }
  }
}
if (hits.length > 0) {
  for (const hit of hits) console.error(`FAIL ${hit}`)
  process.exitCode = 1
} else {
  console.log('ok: no Cursor-only vocabulary outside the allowlist')
}

function* walk(directory) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else if (statSync(path).isFile()) yield path
  }
}
