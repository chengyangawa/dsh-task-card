import assert from 'node:assert/strict'
import test from 'node:test'
import { latestRealUser, latestRealUserTextInTurn, renderTaskCard } from '../src/card.js'
import { parseCheckpointTask } from '../src/checkpoint.js'
import { resolveConfig } from '../src/config.js'

const checkpoint = `<context-checkpoint version="1">
<context-summary>摘要</context-summary>
<context-notes>（暂无）</context-notes>
<context-task>目标：修复 auth 测试。
下一步：检查失败断言。
完成标准：auth 测试全部通过。</context-task>
</context-checkpoint>`

function message(sourceKind, text) {
  return { role: 'user', source: { kind: sourceKind }, content: [{ type: 'text', text }] }
}

test('parseCheckpointTask reads only the layered context-task section', () => {
  assert.equal(
    parseCheckpointTask(checkpoint).task,
    '目标：修复 auth 测试。\n下一步：检查失败断言。\n完成标准：auth 测试全部通过。',
  )
  assert.equal(parseCheckpointTask('<compacted-summary>old summary</compacted-summary>'), null)
  assert.equal(parseCheckpointTask('<context-checkpoint version="1"><context-summary>x</context-summary></context-checkpoint>'), null)
  assert.deepEqual(
    parseCheckpointTask('<context-checkpoint version="1"><context-task>（暂无）</context-task></context-checkpoint>'),
    { task: null },
  )
})

test('renders recovered goal and todo progress, never a user quote or planning hint', () => {
  const card = renderTaskCard({
    plan: {
      current: { key: '实现按需恢复', text: '实现按需恢复' },
      pending: ['补充回归测试', '更新说明'],
      completed: 2,
      total: 5,
    },
    goal: '优化任务卡，避免每轮复述',
    policy: resolveConfig(),
  })
  assert.match(card, /^【任务状态｜自动生成，非用户发言】/)
  assert.match(card, /目标：\n优化任务卡，避免每轮复述/)
  assert.match(card, /进行中：\n实现按需恢复/)
  assert.match(card, /待办：\n补充回归测试；更新说明/)
  assert.match(card, /已完成 2 项。/)
  assert.match(card, /继续未完成步骤，不要重做已完成项。/)
  assert.doesNotMatch(card, /用户原话|本轮用户|todo_write|多步骤任务先用/)
})

test('goal-only and plan-only cards omit empty sections', () => {
  const policy = resolveConfig()
  const goalCard = renderTaskCard({ plan: null, goal: '完成迁移', policy })
  assert.match(goalCard, /目标：\n完成迁移/)
  assert.doesNotMatch(goalCard, /进行中：|待办：|已完成 \d+ 项/)

  const planCard = renderTaskCard({
    plan: { current: { text: '检查失败断言' }, pending: [], completed: 0, total: 1 },
    goal: null,
    policy,
  })
  assert.match(planCard, /进行中：\n检查失败断言/)
  assert.doesNotMatch(planCard, /目标：|待办：|已完成 \d+ 项/)

  const empty = renderTaskCard({ plan: null, goal: null, policy })
  assert.equal(empty, '【任务状态｜自动生成，非用户发言】')
})

test('legacy user text, step and task fields are ignored', () => {
  const card = renderTaskCard({
    task: '历史任务状态',
    step: { key: '旧步骤', text: '旧步骤' },
    userText: '用户原话',
    goal: null,
    plan: null,
    policy: resolveConfig(),
  })
  assert.doesNotMatch(card, /历史任务状态|旧步骤|用户原话|见本轮用户原话/)
})

test('bounds recovered goal, current step and pending list', () => {
  const goalCard = renderTaskCard({
    plan: null,
    goal: '四'.repeat(9),
    policy: resolveConfig({ maxFallbackChars: 4 }),
  })
  assert.match(goalCard, /四四四四…/)
  assert.match(goalCard, /已截断，完整目标见会话目标/)

  const stepCard = renderTaskCard({
    plan: { current: { text: '三'.repeat(9) }, pending: [], completed: 0, total: 1 },
    goal: null,
    policy: resolveConfig({ maxStepChars: 4 }),
  })
  assert.match(stepCard, /三三三三…/)
  assert.match(stepCard, /已截断，完整步骤见 todo 列表/)

  const pendingCard = renderTaskCard({
    plan: { current: { text: '当前' }, pending: ['二'.repeat(9)], completed: 0, total: 2 },
    goal: null,
    policy: resolveConfig({ maxFallbackChars: 4 }),
  })
  assert.match(pendingCard, /待办：\n二二二二…/)
  assert.match(pendingCard, /已截断，完整列表见 todo 列表/)
})

test('latestRealUser ignores runtime-context messages and picks the newest real user message', () => {
  const selected = latestRealUser([
    message('runtime-context', 'first runtime'),
    message('user', 'older request'),
    message('runtime-context', 'second runtime'),
    message('user', 'newest request'),
  ])
  assert.equal(selected.text, 'newest request')
  assert.equal(latestRealUser([message('runtime-context', 'only runtime')]), null)
})

test('latestRealUserTextInTurn stays within the current open turn', () => {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: message('user', 'old request') },
    { type: 'turn/end', data: { turn: 1 } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', data: message('user', 'current request') },
    { type: 'user/message', data: message('runtime-context', 'runtime') },
  ]
  const session = { seq: events.length, eventAt: seq => events[seq] }
  assert.equal(latestRealUserTextInTurn(session), 'current request')

  const noCurrentTurnUser = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: message('user', 'old request') },
    { type: 'turn/end', data: { turn: 1 } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', data: message('runtime-context', 'runtime') },
  ]
  assert.equal(latestRealUserTextInTurn({ seq: noCurrentTurnUser.length, eventAt: seq => noCurrentTurnUser[seq] }), null)
})

test('config defaults and validation', () => {
  assert.deepEqual(resolveConfig(), {
    includeSubagents: false,
    useGoalFallback: true,
    maxStepChars: 160,
    maxTaskChars: 400,
    maxFallbackChars: 160,
  })
  assert.throws(() => resolveConfig({ includeSubagents: 'yes' }), /includeSubagents must be a boolean/)
  assert.throws(() => resolveConfig({ maxStepChars: 0 }), /maxStepChars must be a positive integer/)
  assert.throws(() => resolveConfig({ maxTaskChars: 0 }), /maxTaskChars must be a positive integer/)
  assert.throws(() => resolveConfig({ maxFallbackChars: 1.5 }), /maxFallbackChars must be a positive integer/)
})
