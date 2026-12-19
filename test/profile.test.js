import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { parseProfileArgument, readSessionProfile } from '../lib/mode.js'
import { renderRoutes } from '../lib/routes.js'
import { withEnv } from './helpers/env.js'

let commandSeq = 0

function commandRun(name, args) {
  commandSeq += 1
  return { type: 'command/run', data: { commandId: `cmd-${commandSeq}`, name, args, source: { kind: 'user' } } }
}

function commandDone(run, kind) {
  return { type: 'command/done', data: { commandId: run.data.commandId, kind } }
}

function command(name, args, kind = 'success') {
  const run = commandRun(name, args)
  return [run, commandDone(run, kind)]
}

const pick = (args, kind) => command('pstack-profile', args, kind)
const pendingPick = args => commandRun('pstack-profile', args)
const mode = args => command('pstack-mode', args)
const other = { type: 'user/message', data: {} }

function sessionWith(events) {
  const log = events.flat()
  return {
    seq: log.length,
    eventAt(seq) {
      return log[seq]
    },
    async readEvents(from = 0, to = log.length) {
      return log.slice(from, to)
    },
  }
}

const LARGE = { budget: 'large', routes: { 'bug-fix': { provider: 'p', model: 'big', reasoning_effort: 'max' } } }
const SMALL = { budget: 'small', routes: { 'bug-fix': { provider: 'p', model: 'tiny', reasoning_effort: 'low' } } }

function routesFileFor(t, config) {
  const directory = mkdtempSync(join(tmpdir(), 'pstack-profile-routes-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, 'pstack-models.json')
  writeFileSync(file, JSON.stringify(config))
  return file
}

function pluginWith(getWorkingDirectory) {
  const state = { commands: {}, preStep: undefined }
  apply({
    logger: { warn() {} },
    skills: { registerProvider() {} },
    inject(_names, callback) {
      callback({ commands: { register(definition) { state.commands[definition.name] = definition } } })
    },
    on(event, handler) {
      if (event === 'agent/pre-step') state.preStep = handler
    },
    get(name) {
      return name === 'workingDirectory' ? getWorkingDirectory() : undefined
    },
  })
  return state
}

function workspaceWith(t, config = { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } }) {
  const home = mkdtempSync(join(tmpdir(), 'pstack-profile-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-profile-workspace-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  const file = join(workspace, '.dsh', 'pstack-models.json')
  if (config !== null) {
    mkdirSync(join(workspace, '.dsh'))
    writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config))
  }
  return { env: { PSTACK_DSH_ROUTES: undefined, HOME: home }, workspace, file, home }
}

function agentWith(events, cwd) {
  const session = sessionWith(events)
  return { session: cwd === undefined ? session : { ...session, header: { cwd } } }
}

test('parses the profile command grammar and keeps the spaces and case of a name', () => {
  assert.equal(parseProfileArgument(''), 'status')
  assert.equal(parseProfileArgument(' status '), 'status')
  assert.equal(parseProfileArgument(' off'), 'off')
  assert.equal(parseProfileArgument(' Large'), 'Large')
  assert.equal(parseProfileArgument(' a b'), 'a b')
  assert.equal(parseProfileArgument(' profile 2 '), 'profile 2')
})

test('the last settled profile pick wins and status leaves it alone', async () => {
  assert.equal(await readSessionProfile(undefined), undefined)
  assert.equal(await readSessionProfile(sessionWith([])), undefined)
  assert.equal(await readSessionProfile(sessionWith([pick(' small')])), 'small')
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), other, pick(' large')])), 'large')
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pick(' status'), pick('')])), 'small')
})

test('a pick that settled error, by an unknown name or an unreadable file, is not a pick and keeps the earlier one', async () => {
  assert.equal(await readSessionProfile(sessionWith([pick(' huge', 'error')])), undefined)
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pick(' huge', 'error')])), 'small')
  assert.equal(await readSessionProfile(sessionWith([pick(' large'), pick(' small', 'error')])), 'large')
  assert.equal(await readSessionProfile(sessionWith([pick(' huge', 'error'), pick(' small')])), 'small')
  assert.equal(await readSessionProfile(sessionWith([pick(' a b', 'error')])), undefined)
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pick(' a b', 'error')])), 'small')
})

test('a run whose handler has not settled yet does not count', async () => {
  assert.equal(await readSessionProfile(sessionWith([pendingPick(' large')])), undefined)
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pendingPick(' large')])), 'small')
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pendingPick(' status')])), 'small')
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pendingPick(' off')])), 'small')
})

test('off clears the pick once it settles, and other commands do not count', async () => {
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pick(' off')])), undefined)
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pick(' off'), pick(' status')])), undefined)
  assert.equal(await readSessionProfile(sessionWith([pick(' small'), pick(' off', 'error')])), 'small')
  assert.equal(await readSessionProfile(sessionWith([mode(' on'), other])), undefined)
})

test('a profile pick keeps its case', async () => {
  assert.equal(await readSessionProfile(sessionWith([pick(' Large')])), 'Large')
})

test('a name that holds spaces is one profile name for the command and the log', async t => {
  const { env, workspace, file } = workspaceWith(t, {
    version: 2,
    activeProfile: 'large',
    profiles: { large: LARGE, small: SMALL, 'profile 2': SMALL },
  })
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  await withEnv(env, async () => {
    const picked = await command.handler({ agent: agentWith([]), rawInput: ' profile 2' })
    assert.equal(picked.kind, 'success')
    assert.equal(picked.text, 'pstack profile for this session: profile 2. New sessions still use large.')
    const status = await command.handler({ agent: agentWith([pick(' profile 2'), pick(' status')]), rawInput: ' status' })
    assert.equal(status.text, 'pstack profile for this session: profile 2.')
  })
  const chosen = await readSessionProfile(sessionWith([pick(' profile 2')]))
  assert.equal(chosen, 'profile 2')
  const text = renderRoutes(file, chosen)
  assert.match(text, /Active profile: `profile 2`\./)
  assert.match(text, /Chosen for this session only\. Other sessions use `large`\./)
  assert.match(text, /p\/tiny at effort low/)
})

test('the keywords win over stored profiles of the same name, which still render', async t => {
  const profiles = { large: LARGE, small: SMALL, off: SMALL, status: SMALL }
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles })
  assert.match(renderRoutes(file, 'off'), /Active profile: `off`\./)
  const { env, workspace } = workspaceWith(t, { version: 2, activeProfile: 'large', profiles })
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  await withEnv(env, async () => {
    const off = await command.handler({ agent: agentWith([]), rawInput: ' off' })
    assert.equal(off.kind, 'success')
    assert.equal(off.text, "This session follows the file's active profile again.")
    const status = await command.handler({ agent: agentWith([]), rawInput: ' status' })
    assert.equal(status.kind, 'success')
    assert.equal(status.text, "This session follows the file's active profile (large).")
  })
  const cleared = await readSessionProfile(sessionWith([pick(' small'), pick(' off')]))
  assert.equal(cleared, undefined)
  assert.match(renderRoutes(file, cleared), /Active profile: `large`\./)
  assert.doesNotMatch(renderRoutes(file, cleared), /Chosen for this session/)
})

test('a reserved name is refused even when the file stores it, and it still renders', async t => {
  const { env, workspace, file } = workspaceWith(t, {
    version: 2,
    activeProfile: 'large',
    profiles: { large: LARGE, small: SMALL, constructor: SMALL },
  })
  assert.match(renderRoutes(file, 'constructor'), /Active profile: `constructor`\./)
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  await withEnv(env, async () => {
    for (const name of ['constructor', '__proto__', 'prototype']) {
      const refused = await command.handler({ agent: agentWith([]), rawInput: ` ${name}` })
      assert.equal(refused.kind, 'error', `${name}: the pick is refused`)
      assert.equal(refused.text, `"${name}" is a reserved profile name in ${file}. Profiles: large, small.`)
    }
  })
  const onlyReserved = workspaceWith(t, { version: 2, profiles: { off: SMALL, status: SMALL } })
  await withEnv(onlyReserved.env, async () => {
    const refused = await pluginWith(() => ({ get: () => onlyReserved.workspace })).commands['pstack-profile'].handler({ agent: agentWith([]), rawInput: ' prototype' })
    assert.equal(refused.text, `"prototype" is a reserved profile name in ${onlyReserved.file}. Profiles: none.`)
  })
})

test('a session profile renders its own routes, budget, and the chosen-for-this-session line', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'small')
  assert.match(text, /Active profile: `small`\./)
  assert.match(text, /Chosen for this session only\. Other sessions use `large`\./)
  assert.match(text, /bug-fix.*p\/tiny at effort low/)
  assert.match(text, /Budget: small\./)
  assert.doesNotMatch(text, /p\/big/)
  assert.doesNotMatch(text, /Budget: large/)
})

test('a session profile that equals the active profile still says it was chosen', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'large')
  assert.match(text, /Active profile: `large`\./)
  assert.match(text, /Chosen for this session only\. Other sessions use `large`\./)
})

test('the chosen-for-this-session line says when the file has no active profile', t => {
  const file = routesFileFor(t, { version: 2, profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'small')
  assert.match(text, /Active profile: `small`\./)
  assert.match(text, /Chosen for this session only\. Other sessions follow the file, which has no active profile\./)
})

test('a session profile the file no longer holds falls back to the active profile with a note', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, 'huge')
  assert.match(text, /Active profile: `large`\./)
  assert.match(text, /This session chose `huge`, which this file no longer holds\. It follows the file's active profile\./)
  assert.match(text, /bug-fix.*p\/big at effort max/)
  assert.match(text, /Budget: large\./)
  assert.doesNotMatch(text, /p\/tiny/)
})

test('a stale session profile also notes itself under the no-profile body', t => {
  const file = routesFileFor(t, { version: 2, profiles: { small: SMALL } })
  const text = renderRoutes(file, 'huge')
  assert.match(text, /no profile is active, so no role routes apply/)
  assert.match(text, /This session chose `huge`, which this file no longer holds\./)
})

test('without a session profile the output is unchanged', t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const expected = [
    '## pstack role routes',
    '',
    `From \`${file}\`:`,
    'Active profile: `large`.',
    '',
    '- `bug-fix`: p/big at effort max',
    '',
    'Budget: large.',
    '',
    "Pass a role's `provider`, `model`, and `reasoning_effort` together on its `subagent` call. Omit all three for `inherit-parent`. Never pass a route this section does not list.",
  ].join('\n')
  assert.equal(renderRoutes(file), expected)
  assert.equal(renderRoutes(file, undefined), expected)
  assert.doesNotMatch(renderRoutes(file), /Chosen for this session|no longer holds/)
})

test('an unreadable file keeps its text whatever the session profile', () => {
  const file = join(tmpdir(), 'pstack-profile-does-not-exist.json')
  assert.match(renderRoutes(file, 'small'), /No readable/)
  assert.doesNotMatch(renderRoutes(file, 'small'), /no longer holds/)
  assert.equal(renderRoutes(file, 'small'), renderRoutes(file))
})

test('a rejected name never reaches the rendered routes', async t => {
  const file = routesFileFor(t, { version: 2, activeProfile: 'large', profiles: { large: LARGE, small: SMALL } })
  const text = renderRoutes(file, await readSessionProfile(sessionWith([pick(' small'), pick(' huge', 'error')])))
  assert.match(text, /Active profile: `small`\./)
  assert.doesNotMatch(text, /huge/)
})

test('the registered pstack-profile command picks, reports, and clears the session profile', async t => {
  const { env, workspace } = workspaceWith(t)
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  assert.equal(command.description, 'Pick a pstack model-route profile for this session only')
  assert.deepEqual(command.input, { hint: '<profile> | off | status' })
  await withEnv(env, async () => {
    const picked = await command.handler({ agent: agentWith([pick(' small')]), rawInput: ' small' })
    assert.equal(picked.kind, 'success')
    assert.equal(picked.text, 'pstack profile for this session: small. New sessions still use large.')
    const status = await command.handler({ agent: agentWith([pick(' small'), pick(' status')]), rawInput: ' status' })
    assert.equal(status.kind, 'success')
    assert.equal(status.text, 'pstack profile for this session: small.')
    const off = await command.handler({ agent: agentWith([pick(' small'), pick(' off')]), rawInput: ' off' })
    assert.equal(off.kind, 'success')
    assert.equal(off.text, "This session follows the file's active profile again.")
  })
})

test('status reports the file while the session has no pick', async t => {
  const { env, workspace } = workspaceWith(t)
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  await withEnv(env, async () => {
    const bare = await command.handler({ agent: agentWith([]), rawInput: '' })
    assert.equal(bare.text, "This session follows the file's active profile (large).")
    assert.equal((await command.handler({ agent: agentWith([pick(' off')]), rawInput: ' status' })).text, bare.text)
  })
})

test('status skips its own pending run and never reports a rejected pick', async t => {
  const { env, workspace } = workspaceWith(t)
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  await withEnv(env, async () => {
    const afterRejection = await command.handler({ agent: agentWith([pick(' small'), pick(' huge', 'error'), pendingPick(' status')]), rawInput: ' status' })
    assert.equal(afterRejection.kind, 'success')
    assert.equal(afterRejection.text, 'pstack profile for this session: small.')
    const onlyRejected = await command.handler({ agent: agentWith([pick(' huge', 'error'), pendingPick(' status')]), rawInput: ' status' })
    assert.equal(onlyRejected.kind, 'success')
    assert.equal(onlyRejected.text, "This session follows the file's active profile (large).")
  })
})

test('status and a pick say when the file has no active profile', async t => {
  const { env, workspace } = workspaceWith(t, { version: 2, profiles: { large: LARGE, small: SMALL } })
  const command = pluginWith(() => ({ get: () => workspace })).commands['pstack-profile']
  await withEnv(env, async () => {
    assert.equal((await command.handler({ agent: agentWith([]), rawInput: '' })).text, 'This session follows the file, which has no active profile.')
    assert.equal(
      (await command.handler({ agent: agentWith([pick(' small')]), rawInput: ' small' })).text,
      'pstack profile for this session: small. New sessions follow the file, which has no active profile.',
    )
  })
})

test('an unknown profile, with or without spaces, and an unreadable file come back as errors', async t => {
  const good = workspaceWith(t)
  const commandFor = place => pluginWith(() => ({ get: () => place.workspace })).commands['pstack-profile']
  await withEnv(good.env, async () => {
    const command = commandFor(good)
    for (const name of ['huge', 'a b', 'off extra']) {
      const unknown = await command.handler({ agent: agentWith([]), rawInput: ` ${name}` })
      assert.equal(unknown.kind, 'error')
      assert.equal(unknown.text, `No profile "${name}" in ${good.file}. Profiles: large, small.`)
    }
  })
  const bare = workspaceWith(t, null)
  const homeFile = join(bare.home, '.dsh', 'pstack-models.json')
  await withEnv(bare.env, async () => {
    const command = commandFor(bare)
    assert.equal((await command.handler({ agent: agentWith([]), rawInput: ' small' })).text, `No readable ${homeFile}. Run /setup-pstack first.`)
    assert.equal((await command.handler({ agent: agentWith([]), rawInput: '' })).text, `No readable ${homeFile}. Run /setup-pstack first.`)
  })
  const broken = workspaceWith(t, '{not json')
  await withEnv(broken.env, async () => {
    assert.equal((await commandFor(broken).handler({ agent: agentWith([]), rawInput: ' small' })).text, `No readable ${broken.file}. Run /setup-pstack first.`)
  })
})

test('the command resolves the route file from the session header cwd when the workingDirectory service is unusable', async t => {
  const { env, workspace, file } = workspaceWith(t)
  const command = pluginWith(() => undefined).commands['pstack-profile']
  await withEnv(env, async () => {
    assert.equal((await command.handler({ agent: agentWith([], workspace), rawInput: ' small' })).text, 'pstack profile for this session: small. New sessions still use large.')
    assert.equal((await command.handler({ agent: agentWith([], workspace), rawInput: ' huge' })).text, `No profile "huge" in ${file}. Profiles: large, small.`)
  })
})

test('the sticky-mode reminder renders the session profile, never a rejected one', async t => {
  const { env, workspace } = workspaceWith(t)
  const { preStep } = pluginWith(() => ({ get: () => workspace }))
  await withEnv(env, async () => {
    const decision = await preStep(
      { agent: agentWith([mode(' on'), pick(' small'), pick(' huge', 'error')]), step: 1, signal: { aborted: false } },
      async () => ({ kind: 'accept', messages: [] }),
    )
    const text = decision.messages.at(-1).content[0].text
    assert.match(text, /Active profile: `small`\./)
    assert.match(text, /Chosen for this session only\. Other sessions use `large`\./)
    assert.match(text, /p\/tiny/)
    assert.doesNotMatch(text, /p\/big/)
    assert.doesNotMatch(text, /huge/)
  })
})
