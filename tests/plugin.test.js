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
    readEvents: async (start, end) => events.slice(start, end),
    surface: { nodes: [] },
  }
}

function harness({ goalView, todos, contextPolicy } = {}) {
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
      getProjections() {
        return { values: todos === undefined ? {} : { todos } }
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
      if (service === 'contextPolicy' && contextPolicy !== undefined) {
        return { effective: () => contextPolicy }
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

function recoveryState(overrides = {}) {
  return {
    ...emptyTaskCardState(),
    hasRealUser: true,
    userSeq: 0,
    planWritten: true,
    planSeq: 1,
    recoverySeq: 2,
    ...overrides,
  }
}

function decision(messages = [message('runtime-context', 'compacted step context')]) {
  return { kind: 'enter', messages }
}

async function run(h, session, input = decision()) {
  return h.handler.listener(
    { agent: { session }, signal: new AbortController().signal },
    async () => input,
  )
}

test('normal user input is never echoed as a task card, even with an old recovery flag', async () => {
  const h = await setUp({
    goalView: activeGoal,
    todos: [{ content: '旧计划', status: 'in_progress' }],
  })
  const session = makeSession()
  h.states.set(session, recoveryState())
  const realUser = message('user', '优化任务卡，不要每轮重复')
  const runtime = message('runtime-context', 'runtime')
  const input = {
    kind: 'enter',
    messages: [realUser, runtime],
    startsRequestSeries: true,
  }
  // The projection clears recovery on a later direct user input. This state is
  // equivalent to the committed event order, so the visible request is enough.
  h.states.set(session, recoveryState({ recoverySeq: null }))
  const result = await run(h, session, input)
  assert.equal(result, input)
  assert.equal(result.messages.length, 2)
  assert.equal(h.handler.options.prepend, true)
  assert.equal(h.definition.key, 'taskCard')
  assert.equal(name, 'task-card')
  assert.deepEqual(inject, ['sessionProjections'])

  h.states.set(session, emptyTaskCardState())
  const chat = decision([message('user', '这个问题为什么会出现？')])
  assert.equal(await run(h, session, chat), chat)
})

test('todo progress and step changes are silent while the model is executing', async () => {
  const h = await setUp({
    todos: [
      { content: '实现任务卡', status: 'completed' },
      { content: '补测试', status: 'in_progress' },
    ],
  })
  const session = makeSession()
  h.states.set(session, recoveryState({
    cardSeq: 8,
    cardStep: '实现任务卡',
    recoverySeq: null,
  }))
  const input = decision()
  assert.equal(await run(h, session, input), input)

  h.states.set(session, recoveryState({ cardSeq: null, recoverySeq: null }))
  assert.equal(await run(h, session, input), input)
})

test('after compaction, an open plan restores concise state instead of the user text', async () => {
  const h = await setUp({
    goalView: activeGoal,
    todos: [
      { content: '检查现有实现', status: 'completed' },
      { content: '实现按需恢复', status: 'in_progress' },
      { content: '补充回归测试', status: 'pending' },
      { content: '更新说明', status: 'pending' },
    ],
  })
  const session = makeSession()
  h.states.set(session, recoveryState())
  const input = decision()
  const result = await run(h, session, input)

  assert.equal(result.kind, 'enter')
  assert.equal(result.messages.length, 2)
  assert.equal(input.messages.length, 1)
  const card = result.messages[1]
  assert.equal(card.source.kind, 'task-card')
  assert.equal(card.source.form, 'snapshot')
  assert.equal(card.source.stepKey, '实现按需恢复')
  assert.equal(card.source.sections[0].name, 'task-card')
  assert.match(card.content[0].text, /^【任务状态｜自动生成，非用户发言】/)
  assert.match(card.content[0].text, /目标：\n完成登录修复/)
  assert.match(card.content[0].text, /进行中：\n实现按需恢复/)
  assert.match(card.content[0].text, /待办：\n补充回归测试；更新说明/)
  assert.match(card.content[0].text, /已完成 1 项。/)
  assert.doesNotMatch(card.content[0].text, /用户原话|多步骤任务先用 todo_write/)
})

test('a checkpoint task handoff or an already visible card suppresses recovery', async () => {
  const h = await setUp({
    goalView: activeGoal,
    todos: [{ content: '实现按需恢复', status: 'in_progress' }],
  })
  const session = makeSession()
  const input = decision()

  h.states.set(session, recoveryState({ task: '检查点已包含任务交接', checkpointSeq: 11 }))
  assert.equal(await run(h, session, input), input)

  h.states.set(session, recoveryState({ cardSeq: 8 }))
  assert.equal(await run(h, session, input), input)

  h.states.set(session, recoveryState())
  const withCard = decision([message('runtime-context', 'runtime'), message('task-card', '已有任务状态')])
  assert.equal(await run(h, session, withCard), withCard)
})

test('completed, cleared or unavailable plans end recovery instead of reviving through a goal', async () => {
  const h = await setUp({
    goalView: activeGoal,
    todos: [{ content: '实现按需恢复', status: 'completed' }],
  })
  const session = makeSession()
  const input = decision()
  h.states.set(session, recoveryState())
  assert.equal(await run(h, session, input), input)

  h.ctx.sessionProjections.getProjections = () => ({ values: { todos: [] } })
  assert.equal(await run(h, session, input), input)

  h.ctx.sessionProjections.getProjections = () => ({ values: {}, meta: { todos: { error: true } } })
  assert.equal(await run(h, session, input), input)
})

test('goal-only recovery needs a compaction and an allowed active goal', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  const input = decision()
  h.states.set(session, recoveryState({ planWritten: false, planSeq: null }))
  const result = await run(h, session, input)
  assert.match(result.messages.at(-1).content[0].text, /目标：\n完成登录修复/)
  assert.doesNotMatch(result.messages.at(-1).content[0].text, /进行中：|待办：/)

  h.states.set(session, recoveryState({ planWritten: false, planSeq: null, recoverySeq: null }))
  assert.equal(await run(h, session, input), input)

  const paused = await setUp({ goalView: { phase: 'paused', objective: '暂停的目标' } })
  paused.states.set(session, recoveryState({ planWritten: false, planSeq: null }))
  assert.equal(await run(paused, session, input), input)

  const disabled = await setUp({ goalView: activeGoal }, { useGoalFallback: false })
  disabled.states.set(session, recoveryState({ planWritten: false, planSeq: null }))
  assert.equal(await run(disabled, session, input), input)
})

test('minimal context mode keeps recovery short and omits the goal', async () => {
  const h = await setUp({
    goalView: activeGoal,
    todos: [{ content: '一'.repeat(130), status: 'in_progress' }],
    contextPolicy: { taskCard: 'minimal' },
  })
  const session = makeSession()
  h.states.set(session, recoveryState())
  const result = await run(h, session)
  const text = result.messages.at(-1).content[0].text
  assert.match(text, new RegExp(`进行中：\\n${'一'.repeat(100)}…`))
  assert.doesNotMatch(text, /目标：|已完成 \d+ 项。|待办：/)
})

test('subagents are skipped by default and can receive recovery cards when included', async () => {
  const session = makeSession({ origin: 'subagent' })
  const input = decision()

  const skipped = await setUp({ goalView: activeGoal })
  skipped.states.set(session, recoveryState({ planWritten: false, planSeq: null }))
  assert.equal(await run(skipped, session, input), input)

  const included = await setUp({ goalView: activeGoal }, { includeSubagents: true })
  included.states.set(session, recoveryState({ planWritten: false, planSeq: null }))
  const result = await run(included, session, input)
  assert.equal(result.messages[0], input.messages[0])
  assert.equal(result.messages[1].source.kind, 'task-card')
})

test('rejected and aborted steps are left alone', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, recoveryState())
  const reject = { kind: 'reject' }
  assert.equal(await run(h, session, reject), reject)

  const controller = new AbortController()
  controller.abort()
  const input = decision([message('user', '继续')])
  const result = await h.handler.listener(
    { agent: { session }, signal: controller.signal },
    async () => input,
  )
  assert.equal(result, input)
})

test('a projection read failure is logged and the step continues unchanged', async () => {
  const h = await setUp({ goalView: activeGoal })
  const session = makeSession()
  h.states.set(session, recoveryState())
  h.handle.stateOf = () => {
    throw new Error('boom')
  }
  const input = decision()
  const result = await run(h, session, input)
  assert.equal(result, input)
  assert.match(h.ctx.logger.warnings.at(-1), /boom/)
})
