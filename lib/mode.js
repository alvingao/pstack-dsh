/**
 * Per-session sticky pstack mode and profile pick.
 *
 * Both are derived from the command events DSH already logs for `/pstack-mode`
 * and `/pstack-profile`, so resume and fork recover them without appending a
 * new event type.
 */

import { randomUUID } from 'node:crypto'
import { PROFILE_KEYWORDS, RESERVED_PROFILE_NAMES } from './models.js'
import { readRoutes, routesFile } from './routes.js'

const COMMAND_NAME = 'pstack-mode'
const PROFILE_COMMAND_NAME = 'pstack-profile'
const SKILL_NAME = 'poteto-mode'

/** Parse the command's grammar. Empty input reports status. */
export function parseModeArgument(rawInput) {
  const argument = String(rawInput ?? '').trim().toLowerCase()
  if (argument === '') return 'status'
  if (argument === 'on' || argument === 'off' || argument === 'status') return argument
  return undefined
}

/** Resolve the last on/off toggle recorded in the session log. */
export function readModeState(session) {
  const last = session?.seq
  if (typeof last !== 'number') return 'off'
  for (let seq = last - 1; seq >= 0; seq -= 1) {
    const event = session.eventAt(seq)
    if (event?.type !== 'command/run' || event.data?.name !== COMMAND_NAME) continue
    const argument = parseModeArgument(event.data.args)
    if (argument === 'on') return 'on'
    if (argument === 'off') return 'off'
  }
  return 'off'
}

/** Parse the command's grammar. Empty input reports status; a name keeps its spaces and case because it is a file key. */
export function parseProfileArgument(rawInput) {
  const argument = String(rawInput ?? '').trim()
  if (argument === '') return PROFILE_KEYWORDS.status
  return argument
}

/** Resolve the profile this session last picked with `/pstack-profile`. Only a run that settled `success` counts, so a rejected or still-running pick keeps the earlier one; status leaves it alone. */
export async function readSessionProfile(session) {
  if (typeof session?.readEvents !== 'function') return undefined
  const events = await session.readEvents()
  const succeeded = new Set()
  for (const { type, data } of events) {
    if (type === 'command/done' && data?.kind === 'success') succeeded.add(data.commandId)
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const { type, data } = events[index]
    if (type !== 'command/run' || data?.name !== PROFILE_COMMAND_NAME) continue
    if (!succeeded.has(data.commandId)) continue
    const argument = parseProfileArgument(data.args)
    if (argument === PROFILE_KEYWORDS.status) continue
    if (argument === PROFILE_KEYWORDS.off) return undefined
    return argument
  }
  return undefined
}

function messageText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : []
  return blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

function alreadyLoaded(decision) {
  return decision.messages.some(message => messageText(message).includes(`<skill_content name="${SKILL_NAME}">`))
}

/**
 * Build the reminder appended at the first step of a turn.
 * @param {{ root: string, routes: string }} options
 */
export function renderReminder({ root, routes }) {
  return [
    'pstack mode is on for this session.',
    '',
    `Before acting on this turn, apply pstack's poteto-mode. If its instructions are not already in this conversation, read \`${root}/skills/${SKILL_NAME}/SKILL.md\` first. Match the task to one playbook, copy the playbook's steps into \`todo_write\`, and follow them. Skip the mode for casual conversation and say when you are not applying it.`,
    '',
    `Reading that file from disk skips the DSH header a slash load injects, so read \`${root}/docs/harness/dsh.md\` once per session for the full mapping. Compact form: \`Task\` → \`subagent\` (no working-directory parameter, max delegation depth 1); \`Shell\` → \`bash\`; \`Read\`/\`Write\`/\`Edit\`/\`Grep\`/\`Glob\` → lowercase; \`AskQuestion\` → \`ask_user_question\`; a todolist → \`todo_write\`.`,
    '',
    routes,
  ].join('\n')
}

function createUserMessage(text) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: COMMAND_NAME,
      form: 'snapshot',
      sections: [{ name: COMMAND_NAME, text }],
    },
  })
}

function sessionCwd(ctx, session) {
  let cwd
  try {
    cwd = ctx.get('workingDirectory')?.get(session)
  } catch {
    cwd = undefined
  }
  return cwd ?? session?.header?.cwd
}

async function runProfileCommand(ctx, agent, rawInput) {
  const argument = parseProfileArgument(rawInput)
  if (argument === PROFILE_KEYWORDS.off) {
    return { kind: 'success', text: "This session follows the file's active profile again." }
  }
  if (argument === PROFILE_KEYWORDS.status) {
    const chosen = await readSessionProfile(agent.session)
    if (chosen !== undefined) return { kind: 'success', text: `pstack profile for this session: ${chosen}.` }
  }
  const path = routesFile(sessionCwd(ctx, agent.session))
  const config = readRoutes(path)
  if (config === undefined) {
    return { kind: 'error', text: `No readable ${path}. Run /setup-pstack first.` }
  }
  const active = config.activeProfile
  if (argument === PROFILE_KEYWORDS.status) {
    return {
      kind: 'success',
      text: active === undefined
        ? 'This session follows the file, which has no active profile.'
        : `This session follows the file's active profile (${active}).`,
    }
  }
  if (RESERVED_PROFILE_NAMES.has(argument)) {
    const names = Object.keys(config.profiles).filter(name => !RESERVED_PROFILE_NAMES.has(name))
    return { kind: 'error', text: `"${argument}" is a reserved profile name in ${path}. Profiles: ${names.join(', ') || 'none'}.` }
  }
  if (!Object.hasOwn(config.profiles, argument)) {
    const names = Object.keys(config.profiles)
    return { kind: 'error', text: `No profile "${argument}" in ${path}. Profiles: ${names.join(', ') || 'none'}.` }
  }
  return {
    kind: 'success',
    text: `pstack profile for this session: ${argument}. ${
      active === undefined ? 'New sessions follow the file, which has no active profile.' : `New sessions still use ${active}.`
    }`,
  }
}

/**
 * Register the commands and the per-turn reminder.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ root: string, routes: (cwd?: string, session?: object) => Promise<string> }} options
 */
export function installMode(ctx, { root, routes }) {
  ctx.inject(['commands'], scoped => {
    scoped.commands.register({
      name: COMMAND_NAME,
      description: 'Keep pstack poteto-mode on for every turn in this session',
      input: { hint: 'on | off | status' },
      handler: ({ agent, rawInput }) => {
        const argument = parseModeArgument(rawInput)
        if (argument === undefined) {
          return { kind: 'error', text: 'Usage: /pstack-mode on | off | status' }
        }
        if (argument === 'status') {
          return { kind: 'success', text: `pstack mode is ${readModeState(agent.session)} for this session.` }
        }
        if (argument === 'on') {
          return {
            kind: 'success',
            text: 'pstack mode is on for this session. Every new turn starts with a short poteto-mode reminder. Run /pstack-mode off to stop it.',
          }
        }
        return { kind: 'success', text: 'pstack mode is off for this session.' }
      },
    })
    scoped.commands.register({
      name: PROFILE_COMMAND_NAME,
      description: 'Pick a pstack model-route profile for this session only',
      input: { hint: '<profile> | off | status' },
      handler: ({ agent, rawInput }) => runProfileCommand(ctx, agent, rawInput),
    })
  })

  ctx.on('agent/pre-step', async ({ agent, step, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (step !== 1) return decision
    if (readModeState(agent.session) !== 'on') return decision
    if (alreadyLoaded(decision)) return decision
    const text = renderReminder({ root, routes: await routes(sessionCwd(ctx, agent.session), agent.session) })
    return {
      ...decision,
      messages: [...decision.messages, createUserMessage(text)],
    }
  }, { prepend: true })
}
