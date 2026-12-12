/**
 * pstack skill discovery and frontmatter parsing for the DeepSeek Harness
 * port. Kept free of Harness imports so the package stays a plain ESM Host
 * bundle and can be tested with Node's built-in test runner.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

/** Parse the small YAML subset pstack frontmatter uses. */
export function parseFrontmatter(source) {
  const match = FRONTMATTER.exec(source)
  if (match === null) return { data: {}, body: source }
  const data = {}
  const lines = match[1].split(/\r?\n/)
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    index += 1
    const field = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]*(.*))?$/.exec(line)
    if (field === null) continue
    const key = field[1]
    const raw = field[2] ?? ''
    const blockScalar = /^[>|][+-]?$/.test(raw.trim())
    const hasIndentedBlock = index < lines.length && /^[ \t]+\S/.test(lines[index])
    if ((raw === '' || blockScalar) && hasIndentedBlock) {
      const block = []
      while (index < lines.length && (/^[ \t]+\S/.test(lines[index]) || lines[index].trim() === '')) {
        block.push(lines[index].replace(/^[ \t]{2}/, ''))
        index += 1
      }
      data[key] = block.join(raw.trim().startsWith('|') ? '\n' : ' ').trim()
      continue
    }
    data[key] = unquote(raw)
  }
  return { data, body: source.slice(match[0].length) }
}

/** Strip one layer of YAML quotes and resolve escaped quotes. */
function unquote(value) {
  const text = value.trim()
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try {
      return JSON.parse(text)
    } catch {
      return text.slice(1, -1)
    }
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'")
  }
  return text
}

/** Resolve the strict boolean forms DSH accepts. */
function readBoolean(value, fallback) {
  if (value === undefined) return fallback
  const normalized = String(value).trim().toLowerCase()
  if (['true', 'yes', 'on', '1'].includes(normalized)) return true
  if (['false', 'no', 'off', '0'].includes(normalized)) return false
  return fallback
}

/**
 * Discover every `<root>/skills/<name>/SKILL.md` bundle.
 * @returns {{ candidates: object[], warnings: string[] }}
 */
export function discoverSkills(root) {
  const skillsRoot = join(root, 'skills')
  const candidates = []
  const warnings = []
  let entries
  try {
    entries = readdirSync(skillsRoot, { withFileTypes: true })
  } catch (error) {
    warnings.push(`pstack: cannot read ${skillsRoot}: ${error instanceof Error ? error.message : String(error)}`)
    return { candidates, warnings }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const directory = join(skillsRoot, entry.name)
    const file = join(directory, 'SKILL.md')
    try {
      if (!statSync(file).isFile()) continue
      const source = readFileSync(file, 'utf8')
      const { data } = parseFrontmatter(source)
      const name = typeof data.name === 'string' ? data.name.trim() : ''
      const description = typeof data.description === 'string' ? data.description.trim() : ''
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        warnings.push(`pstack: ${file} has no valid kebab-case name; skipped`)
        continue
      }
      if (description === '') {
        warnings.push(`pstack: ${file} has no description; skipped`)
        continue
      }
      candidates.push({
        name,
        description,
        invocation: {
          modelInvocable: !readBoolean(data['disable-model-invocation'], false),
          userInvocable: readBoolean(data['user-invocable'], true),
        },
        provider: 'pstack',
        source: 'bundled',
        resourceBase: { kind: 'directory', path: directory },
        rank: 600,
        locator: pathToFileURL(file),
        directory,
        file,
      })
    } catch (error) {
      warnings.push(`pstack: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  candidates.sort((left, right) => left.name.localeCompare(right.name))
  return { candidates, warnings }
}

/** Read and strip frontmatter, returning the instruction body. */
export function readSkillBody(file) {
  const source = readFileSync(file, 'utf8')
  return parseFrontmatter(source).body.trimStart()
}
