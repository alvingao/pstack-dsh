import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { withEnv } from './helpers/env.js'

function harness() {
  process.env.PSTACK_DSH_ROUTES = '/nonexistent/pstack-routes.json'
  const state = { provider: undefined, command: undefined, preStep: undefined }
  const ctx = {
    skills: { registerProvider(create) { state.provider = create({}) } },
    inject(_deps, callback) { callback(ctx) },
    commands: { register(definition) { state.command = definition } },
    on(event, listener) { if (event === 'agent/pre-step') state.preStep = listener },
    logger: { warn() {} },
  }
  apply(ctx)
  return state
}

function agentWith(events) {
  return {
    session: {
      seq: events.length,
      eventAt(seq) { return events[seq] },
    },
  }
}

const run = args => ({ type: 'command/run', data: { name: 'pstack-mode', args } })
const next = messages => async () => ({ kind: 'enter', messages })

test('apply registers the provider and the pstack-mode command', async t => {
  const { provider, command } = harness()
  const list = await provider.list()
  assert.equal(list.length, 61)
  const definition = await provider.get(list.find(skill => skill.name === 'poteto-mode'))
  assert.match(definition.content, /pstack on DeepSeek Harness/)
  assert.match(definition.content, /pstack role routes/)
  assert.equal(definition.resourceBase.kind, 'directory')
  assert.equal(command.name, 'pstack-mode')
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'))
  writeFileSync(join(workspace, '.dsh', 'pstack-models.json'), JSON.stringify({
    version: 1,
    access: 'workspace',
    routes: { 'swarm workers': { provider: 'ws', model: 'route', reasoning_effort: 'low' } },
  }))
  const previous = process.env.PSTACK_DSH_ROUTES
  delete process.env.PSTACK_DSH_ROUTES
  try {
    const scoped = await provider.get(list.find(skill => skill.name === 'poteto-mode'), { cwd: workspace })
    assert.match(scoped.content, /ws\/route at effort low/)
  } finally {
    if (previous !== undefined) process.env.PSTACK_DSH_ROUTES = previous
  }
  assert.equal(command.handler({ agent: agentWith([run('on')]), rawInput: 'status' }).text, 'pstack mode is on for this session.')
  assert.equal(command.handler({ agent: agentWith([]), rawInput: 'garbage' }).kind, 'error')
})

test('the role routes sit between the injected header and the skill body', async t => {
  const { provider } = harness()
  const list = await provider.list()
  const skill = list.find(candidate => candidate.name === 'poteto-mode')
  const definitions = [await provider.get(skill)]
  const workspace = mkdtempSync(join(tmpdir(), 'pstack-workspace-'))
  t.after(() => rmSync(workspace, { recursive: true, force: true }))
  mkdirSync(join(workspace, '.dsh'))
  writeFileSync(join(workspace, '.dsh', 'pstack-models.json'), JSON.stringify({
    version: 1,
    routes: { 'swarm workers': { provider: 'ws', model: 'route', reasoning_effort: 'low' } },
  }))
  await withEnv({ PSTACK_DSH_ROUTES: undefined }, async () => {
    const scoped = await provider.get(skill, { cwd: workspace })
    assert.match(scoped.content, /ws\/route at effort low/)
    definitions.push(scoped)
  })
  for (const { content } of definitions) {
    const header = content.indexOf('pstack on DeepSeek Harness')
    const routes = content.indexOf('## pstack role routes')
    const body = content.indexOf('# Poteto mode')
    assert.notEqual(header, -1)
    assert.notEqual(routes, -1)
    assert.notEqual(body, -1)
    assert.ok(header < routes, 'routes render after the header')
    assert.ok(routes < body, 'routes render before the skill body')
  }
})

test('an active mode appends one reminder at the first step of a turn', async () => {
  const { preStep } = harness()
  const agent = agentWith([run('on')])
  const decision = await preStep({ agent, step: 1, signal: new AbortController().signal }, next([{ role: 'user' }]))
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[1].source.kind, 'pstack-mode')
  assert.match(decision.messages[1].content[0].text, /poteto-mode/)

  const later = await preStep({ agent, step: 2, signal: new AbortController().signal }, next([{ role: 'user' }]))
  assert.equal(later.messages.length, 1)
})

test('an inactive mode, a rejected step, or an already-loaded skill adds nothing', async () => {
  const { preStep } = harness()
  const off = agentWith([])
  const signal = new AbortController().signal
  assert.equal((await preStep({ agent: off, step: 1, signal }, next([{ role: 'user' }]))).messages.length, 1)

  const on = agentWith([run('on')])
  const rejected = await preStep({ agent: on, step: 1, signal }, async () => ({ kind: 'reject' }))
  assert.equal(rejected.kind, 'reject')

  const loaded = await preStep(
    { agent: on, step: 1, signal },
    next([{ role: 'user', content: [{ type: 'text', text: '<skill_content name="poteto-mode">x</skill_content>' }] }]),
  )
  assert.equal(loaded.messages.length, 1)
})
