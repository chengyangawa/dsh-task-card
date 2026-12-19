import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, inject, name } from '../src/plugin.js'
import { emptyTaskCardState } from '../src/projection.js'

function message(sourceKind, text) {
  return { role: 'user', source: { kind: sourceKind }, content: [{ type: 'text', text }] }
}

function makeSession({ origin = 'user', events = [] } = {}) {
  return {
    header: origin === null ? {} : { origin },
    seq: events.length,
    eventAt: seq => events[seq],
    surface: { nodes: [] },
  }
}

function harness({ goalView } = {}) {
  let definition
  let handler
  const states = new WeakMap()
  const handle = {
    stateOf(session) {
      if (!states.has(session)) throw new Error('state not seeded')
      return states.get(session)
    },
  }
  const ctx = {
    sessionProjections: {
      register(value) {
        definition = value
        return Promise.resolve(handle)
      },
    },
    on(event, listener, options) {
      if (event === 'agent/pre-step') handler = { listener, options }
    },
    fiber: { assertActive() {} },
    logger: {
      warnings: [],
      warn(value) {
        this.warnings.push(value)
      },
    },
    get(service) {
      if (service === 'goals' && goalView !== undefined) {
        return { get: () => goalView }
      }
      return undefined
    },
  }
  return {
    ctx,
    handle,
    states,
    get definition() {
      return definition
    },
    get handler() {
      return handler
    },
  }
}

async function setUp(options = {}, config) {
  const value = harness(options)
  await apply(value.ctx, config)
  return value
}

const activeGoal = { phase: 'active', objective: '完成登录修复' }

test('inserts the task card immediately before the current user input', async () => {
  const h = await setUp({}, undefined)
  const session = makeSession()
  h.states.set(session, {
    ...emptyTaskCardState(),
    task: '目标：修复 auth 测试。',
    checkpointSeq: 11,
  })
  const realUser = message('user', '请继续')
  const runtime = message('runtime-context', 'runtime')
  const decision = {
    kind: 'enter',
    messages: [realUser, runtime],
    startsRequestSeries: true,
  }
  const result = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )

  assert.equal(result.kind, 'enter')
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.messages.length, 3)
  assert.equal(result.messages[0].source.kind, 'task-card')
  assert.equal(result.messages[1], realUser)
  assert.equal(result.messages[2], runtime)
  assert.equal(decision.messages.length, 2)
  assert.equal(result.messages[0].source.form, 'snapshot')
  assert.equal(result.messages[0].source.sections[0].name, 'task-card')
  assert.match(result.messages[0].content[0].text, /当前任务状态/)
  assert.match(result.messages[0].content[0].text, /修复 auth 测试/)
  assert.equal(h.handler.options.prepend, true)
  assert.equal(h.definition.key, 'taskCard')
  assert.equal(name, 'task-card')
  assert.deepEqual(inject, ['sessionProjections'])
})

test('does not inject when the current turn already has a card or another card is entering', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  const decision = { kind: 'enter', messages: [message('user', '继续')] }

  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true, cardSeq: 7 })
  assert.equal(await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  ), decision)

  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true })
  const withCard = {
    kind: 'enter',
    messages: [message('user', '继续'), message('task-card', '已有卡片')],
  }
  assert.equal(await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => withCard,
  ), withCard)
})

test('does not inject into turns without a real user message', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, emptyTaskCardState())
  const decision = { kind: 'enter', messages: [message('runtime-context', 'only runtime')] }
  assert.equal(await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  ), decision)
})

test('re-injects at the tail when a mid-turn compaction removed the card', async () => {
  const h = await setUp()
  const session = makeSession()
  h.states.set(session, {
    ...emptyTaskCardState(),
    task: '目标：继续修复。',
    checkpointSeq: 11,
    hasRealUser: true,
    cardSeq: null,
  })
  const runtime = message('runtime-context', 'compacted step context')
  const decision = { kind: 'enter', messages: [runtime] }
  const result = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.equal(result.messages[0], runtime)
  assert.equal(result.messages[1].source.kind, 'task-card')
  assert.match(result.messages[1].content[0].text, /继续修复/)
})

test('task state takes priority over an active goal', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, {
    ...emptyTaskCardState(),
    task: '来自检查点的任务',
    checkpointSeq: 12,
    hasRealUser: true,
    cardSeq: null,
  })
  const decision = { kind: 'enter', messages: [message('runtime-context', 'runtime')] }
  const result = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.match(result.messages[1].content[0].text, /来自检查点的任务/)
  assert.doesNotMatch(result.messages[1].content[0].text, /完成登录修复/)
})

test('falls back to an active goal when there is no visible task state', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true, cardSeq: null })
  const decision = { kind: 'enter', messages: [message('runtime-context', 'runtime')] }
  const goalResult = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.match(goalResult.messages.at(-1).content[0].text, /当前目标：\n完成登录修复/)
})

test('falls back to the latest user message when there is no task state or goal', async () => {
  const h = await setUp({}, { useGoalFallback: false })
  const session = makeSession({
    events: [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: message('user', '修好登录接口') },
    ],
  })
  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true, cardSeq: null })
  const decision = { kind: 'enter', messages: [message('runtime-context', 'runtime')] }
  const userResult = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.match(userResult.messages.at(-1).content[0].text, /本轮用户原话：\n修好登录接口/)
})

test('a paused goal is ignored', async () => {
  const h = await setUp({ goalView: { phase: 'paused', objective: '暂停的目标' } })
  const session = makeSession({
    events: [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: message('user', '请处理当前问题') },
    ],
  })
  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true, cardSeq: null })
  const decision = { kind: 'enter', messages: [message('runtime-context', 'runtime')] }
  const result = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.match(result.messages.at(-1).content[0].text, /请处理当前问题/)
  assert.doesNotMatch(result.messages.at(-1).content[0].text, /暂停的目标/)
})

test('subagents are skipped by default and can be included', async () => {
  const session = makeSession({ origin: 'subagent' })
  const decision = { kind: 'enter', messages: [message('user', '继续')] }

  const skipped = await setUp({ goalView: activeGoal })
  skipped.states.set(session, { ...emptyTaskCardState(), hasRealUser: true, cardSeq: null })
  assert.equal(await skipped.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  ), decision)

  const included = await setUp({ goalView: activeGoal }, { includeSubagents: true })
  included.states.set(session, { ...emptyTaskCardState(), hasRealUser: true, cardSeq: null })
  const result = await included.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.equal(result.messages[0].source.kind, 'task-card')
  assert.equal(result.messages[1], decision.messages[0])
})

test('rejected and aborted steps are left alone', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true })
  const reject = { kind: 'reject' }
  assert.equal(await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => reject,
  ), reject)

  const controller = new AbortController()
  controller.abort()
  const decision = { kind: 'enter', messages: [message('user', '继续')] }
  assert.equal(await h.handler.listener(
    { agent: { session }, signal: controller.signal },
    async () => decision,
  ), decision)
})

test('a projection read failure is logged and the step continues unchanged', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, { ...emptyTaskCardState(), hasRealUser: true })
  h.handle.stateOf = () => {
    throw new Error('boom')
  }
  const decision = { kind: 'enter', messages: [message('user', '继续')] }
  const result = await h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => decision,
  )
  assert.equal(result, decision)
  assert.match(h.ctx.logger.warnings.at(-1), /boom/)
})
