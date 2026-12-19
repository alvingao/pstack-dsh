/**
 * Per-session sticky pstack mode.
 *
 * The toggle is derived from the `command/run` events DSH already logs for
 * `/pstack-mode`, so resume and fork recover it without appending a new event
 * type.
 */

import { randomUUID } from 'node:crypto'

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

/**
 * Register the command and the per-turn reminder.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ root: string, routes: (cwd?: string) => string }} options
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
  })

  ctx.on('agent/pre-step', async ({ agent, step, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (step !== 1) return decision
    if (readModeState(agent.session) !== 'on') return decision
    if (alreadyLoaded(decision)) return decision
    let cwd
    try {
      cwd = ctx.get('workingDirectory')?.get(agent.session)
    } catch {
      cwd = undefined
    }
    cwd ??= agent.session?.header?.cwd
    const text = renderReminder({ root, routes: routes(cwd) })
    return {
      ...decision,
      messages: [...decision.messages, createUserMessage(text)],
    }
  }, { prepend: true })
}
