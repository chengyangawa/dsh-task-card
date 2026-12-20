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

test('task state takes priority over goal and user-message fallbacks', () => {
  const card = renderTaskCard({
    task: '任务状态内容',
    goal: '目标内容',
    userText: '用户原话',
    policy: resolveConfig(),
  })
  assert.match(card, /^【任务卡｜自动生成，非用户发言】/)
  assert.match(card, /任务：\n任务状态内容/)
  assert.doesNotMatch(card, /目标：/)
  assert.doesNotMatch(card, /用户原话：/)
  assert.match(card, /以本轮用户最新原话为准/)
  assert.match(card, /已完成项不重做/)
})

test('the current todo step takes priority over the checkpoint task', () => {
  const card = renderTaskCard({
    step: { key: '实现步骤卡', text: '实现步骤卡' },
    task: '任务状态内容',
    goal: '目标内容',
    userText: '用户原话',
    policy: resolveConfig(),
  })
  assert.match(card, /步骤：\n实现步骤卡/)
  assert.doesNotMatch(card, /任务：/)
  assert.doesNotMatch(card, /目标：/)
  assert.doesNotMatch(card, /用户原话：/)
})

test('falls back to the active goal, then the latest user message, then a generic card', () => {
  const policy = resolveConfig()
  const goalCard = renderTaskCard({ task: null, goal: '完成迁移', userText: '继续', policy })
  assert.match(goalCard, /目标：\n完成迁移/)
  assert.doesNotMatch(goalCard, /用户原话：/)

  const userCard = renderTaskCard({ task: null, goal: null, userText: '修好登录接口', policy })
  assert.match(userCard, /用户原话：\n修好登录接口/)

  const emptyCard = renderTaskCard({ task: null, goal: null, userText: '', policy })
  assert.match(emptyCard, /见本轮用户原话。/)

  const hintedCard = renderTaskCard({ task: null, goal: null, userText: '继续', policy, planningHint: true })
  assert.match(hintedCard, /多步骤任务先用 todo_write 拆步/)
})

test('long task and fallback text are truncated with a pointer to the original', () => {
  const card = renderTaskCard({
    task: '一'.repeat(12),
    goal: null,
    userText: null,
    policy: resolveConfig({ maxTaskChars: 5 }),
  })
  assert.match(card, /一一一一一…/)
  assert.match(card, /已截断，完整内容见最近检查点/)

  const fallbackCard = renderTaskCard({
    task: null,
    goal: null,
    userText: '二'.repeat(9),
    policy: resolveConfig({ maxFallbackChars: 4 }),
  })
  assert.match(fallbackCard, /二二二二…/)
  assert.match(fallbackCard, /已截断，完整内容见本轮用户消息/)

  const stepCard = renderTaskCard({
    step: { key: '三'.repeat(9), text: '三'.repeat(9) },
    task: null,
    goal: null,
    userText: null,
    policy: resolveConfig({ maxStepChars: 4 }),
  })
  assert.match(stepCard, /三三三三…/)
  assert.match(stepCard, /已截断，完整步骤见 todo 列表/)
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
