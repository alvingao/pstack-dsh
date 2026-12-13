#!/usr/bin/env node
/** Fail when Cursor-only vocabulary or nonexistent subagent fields survive. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
  [/(?:^|[\s`('"])\/loop\b/, 'Cursor /loop command'],
  [/\bAskQuestion\b/, 'Cursor AskQuestion tool'],
  [/root agent's store/i, 'Cursor root agent store'],
  [/\bProject worker\b/, 'Cursor Project worker'],
  [/(?:^|[\s`('"])\/in-cloud\b/, 'Cursor /in-cloud command'],
  [/(?:^|[\s`('"])\/deslop\b/, 'Cursor /deslop command'],
  [/agent-transcripts/, 'Cursor agent-transcripts path'],
]

// DSH's `subagent` has no working-directory parameter, so prose that passes or
// sets a `cwd` for a child documents a field that does not exist. No allowlist
// applies here: docs/harness/dsh.md may map real Cursor vocabulary, but it
// must never reintroduce this.
const cwdPattern = /`cwd`/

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

export function checkAdaptation(rootDir) {
  const hits = []
  for (const directory of ['skills', 'agents', 'docs/guide', 'scripts']) {
    for (const file of walk(join(rootDir, directory))) {
      const rel = relative(rootDir, file)
      if (allow.has(rel) || (!rel.endsWith('.md') && !rel.endsWith('.sh'))) continue
      const text = readFileSync(file, 'utf8')
      for (const [pattern, label] of patterns) {
        if (pattern.test(text)) hits.push(`${rel}: ${label}`)
      }
    }
  }
  for (const directory of ['skills', 'agents', 'docs']) {
    for (const file of walk(join(rootDir, directory))) {
      const rel = relative(rootDir, file)
      if (!rel.endsWith('.md')) continue
      if (cwdPattern.test(readFileSync(file, 'utf8'))) hits.push(`${rel}: DSH subagent has no cwd parameter`)
    }
  }
  return hits
}

const invokedAsScript =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedAsScript) {
  const hits = checkAdaptation(fileURLToPath(new URL('..', import.meta.url)))
  if (hits.length > 0) {
    for (const hit of hits) console.error(`FAIL ${hit}`)
    process.exitCode = 1
  } else {
    console.log('ok: no Cursor-only vocabulary outside the allowlist')
  }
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
