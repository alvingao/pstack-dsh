#!/usr/bin/env node
/** Verify every bundled SKILL.md parses and carries the fields DSH requires. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFrontmatter } from '../lib/skills.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const skillsRoot = join(root, 'skills')
const errors = []
let count = 0
for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const file = join(skillsRoot, entry.name, 'SKILL.md')
  try {
    if (!statSync(file).isFile()) continue
  } catch {
    errors.push(`${entry.name}: missing SKILL.md`)
    continue
  }
  count += 1
  const { data } = parseFrontmatter(readFileSync(file, 'utf8'))
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name ?? '')) errors.push(`${entry.name}: invalid name ${JSON.stringify(data.name)}`)
  if (data.name !== entry.name) errors.push(`${entry.name}: name ${JSON.stringify(data.name)} does not match directory`)
  if (typeof data.description !== 'string' || data.description.trim() === '') errors.push(`${entry.name}: missing description`)
}
if (count !== 60) errors.push(`expected 60 skills, found ${count}`)
if (errors.length > 0) {
  for (const error of errors) console.error(`FAIL ${error}`)
  process.exitCode = 1
} else {
  console.log(`ok: ${count} skills`)
}
