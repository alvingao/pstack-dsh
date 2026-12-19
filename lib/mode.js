/**
 * Per-session sticky pstack mode and profile pick.
 *
 * Both are derived from the `command/run` events DSH already logs for
 * `/pstack-mode` and `/pstack-profile`, so resume and fork recover them
 * without appending a new event type.
 */

import { randomUUID } from 'node:crypto'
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

/**
 * Parse `/pstack-profile`'s grammar. Empty input reports status, `off`
 * clears the choice, one other token names a profile, and more tokens are
 * a usage error. The name keeps its case because it is a file key.
 */
export function parseProfileArgument(rawInput) {
  const tokens = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return 'status'
  if (tokens.length !== 1) return undefined
  return tokens[0]
}

/**
 * Resolve the profile this session chose with `/pstack-profile`, or
 * `undefined` when it follows the file's active profile. Status and usage
 * errors leave the earlier choice in place.
 */
export function readSessionProfile(session) {
  const last = session?.seq
  if (typeof last !== 'number') return undefined
  for (let seq = last - 1; seq >= 0; seq -= 1) {
    const event = session.eventAt(seq)
    if (event?.type !== 'command/run' || event.data?.name !== PROFILE_COMMAND_NAME) continue
    const argument = parseProfileArgument(event.data.args)
    if (argument === 'status') continue
    if (argument === 'off') return undefined
    if (argument !== undefined) return argument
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

/** The session's working directory: the `workingDirectory` service, else the session header. */
function sessionCwd(ctx, session) {
  let cwd
  try {
    cwd = ctx.get('workingDirectory')?.get(session)
  } catch {
    cwd = undefined
  }
  return cwd ?? session?.header?.cwd
}

/**
 * Answer `/pstack-profile`: pick, clear, or report this session's profile.
 * The route file resolves the same way a skill load resolves it.
 */
function runProfileCommand(ctx, agent, rawInput) {
  const argument = parseProfileArgument(rawInput)
  if (argument === undefined) {
    return { kind: 'error', text: 'Usage: /pstack-profile <profile> | off | status' }
  }
  if (argument === 'off') {
    return { kind: 'success', text: "This session follows the file's active profile again." }
  }
  const chosen = readSessionProfile(agent.session)
  if (argument === 'status' && chosen !== undefined) {
    return { kind: 'success', text: `pstack profile for this session: ${chosen}.` }
  }
  const path = routesFile(sessionCwd(ctx, agent.session))
  const config = readRoutes(path)
  if (config === undefined) {
    return { kind: 'error', text: `No readable ${path}. Run /setup-pstack first.` }
  }
  const active = typeof config.activeProfile === 'string' ? config.activeProfile : undefined
  if (argument === 'status') {
    return {
      kind: 'success',
      text: active === undefined
        ? 'This session follows the file, which has no active profile.'
        : `This session follows the file's active profile (${active}).`,
    }
  }
  if (!Object.hasOwn(config.profiles, argument)) {
    const names = Object.keys(config.profiles)
    return { kind: 'error', text: `No profile "${argument}" in ${path}. Profiles: ${names.join(', ') || 'none'}.` }
  }
  return {
    kind: 'success',
    text: `pstack profile for this session: ${argument}. ${active === undefined ? 'New sessions follow the file, which has no active profile.' : `New sessions still use ${active}.`}`,
  }
}

/**
 * Register the commands and the per-turn reminder.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ root: string, routes: (cwd?: string, session?: object) => string }} options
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
    const text = renderReminder({ root, routes: routes(sessionCwd(ctx, agent.session), agent.session) })
    return {
      ...decision,
      messages: [...decision.messages, createUserMessage(text)],
    }
  }, { prepend: true })
}
