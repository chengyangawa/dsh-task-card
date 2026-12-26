import assert from 'node:assert/strict'
import test from 'node:test'
import { applyTaskCardState, emptyTaskCardState, taskCardProjection } from '../src/projection.js'

const layeredText = (task) => `<context-checkpoint version="1">
<context-summary>摘要</context-summary>
<context-notes>（暂无）</context-notes>
<context-task>${task}</context-task>
</context-checkpoint>`

function userEvent(seq, sourceKind, text, extra = {}, sourceExtra = {}) {
  return {
    type: 'user/message',
    seq,
    time: seq,
    data: {
      role: 'user',
      source: { kind: sourceKind, ...sourceExtra },
      content: [{ type: 'text', text }],
    },
    ...extra,
  }
}

test('tracks the current visible task checkpoint and clears it when shadowed', () => {
  let state = emptyTaskCardState()
  state = applyTaskCardState(state, userEvent(1, 'compact-checkpoint', layeredText('任务 A')))
  assert.equal(state.task, '任务 A')
  assert.equal(state.checkpointSeq, 1)

  state = applyTaskCardState(state, userEvent(2, 'compact-checkpoint', layeredText('任务 B'), {
    sourceEventSeqs: [1],
  }))
  assert.equal(state.task, '任务 B')
  assert.equal(state.checkpointSeq, 2)

  state = applyTaskCardState(state, userEvent(3, 'compact-checkpoint', '<compacted-summary>stock</compacted-summary>', {
    sourceEventSeqs: [2],
  }))
  assert.equal(state.task, null)
  assert.equal(state.checkpointSeq, null)

  state = applyTaskCardState(state, userEvent(4, 'compact-checkpoint', layeredText('（暂无）')))
  assert.equal(state.task, null)
  assert.equal(state.checkpointSeq, null)
})

test('tracks the current turn card and real-user presence, resetting on turn boundaries', () => {
  let state = emptyTaskCardState()
  state = applyTaskCardState(state, { type: 'turn/start', seq: 1, time: 1 })
  assert.equal(state.hasRealUser, false)

  state = applyTaskCardState(state, userEvent(2, 'user', 'real request'))
  assert.equal(state.hasRealUser, true)
  state = applyTaskCardState(state, userEvent(3, 'runtime-context', 'runtime'))
  state = applyTaskCardState(state, userEvent(4, 'task-card', 'card'))
  assert.equal(state.cardSeq, 4)
  assert.equal(state.cardStep, null)
  assert.equal(applyTaskCardState(state, userEvent(4, 'task-card', 'card')).cardSeq, 4)

  state = applyTaskCardState(state, userEvent(5, 'compact-checkpoint', layeredText('task'), {
    sourceEventSeqs: [4],
  }))
  assert.equal(state.cardSeq, null)
  assert.equal(state.task, 'task')
  assert.equal(state.recoverySeq, null)

  state = applyTaskCardState(state, userEvent(6, 'task-card', 'new card'))
  assert.equal(state.cardSeq, 6)
  state = applyTaskCardState(state, { type: 'turn/end', seq: 7, time: 7 })
  assert.equal(state.cardSeq, null)
  assert.equal(state.hasRealUser, false)
  assert.equal(state.userSeq, null)
  assert.equal(state.planWritten, false)
  assert.equal(state.recoverySeq, null)
})

test('unrelated events and repeated checkpoints keep the same state reference', () => {
  const initial = emptyTaskCardState()
  assert.equal(applyTaskCardState(initial, { type: 'assistant/message', seq: 1, time: 1 }), initial)
  const state = applyTaskCardState(initial, userEvent(2, 'compact-checkpoint', layeredText('任务')))
  assert.equal(applyTaskCardState(state, userEvent(3, 'assistant/message', 'answer')), state)
  assert.equal(applyTaskCardState(state, { type: 'turn/start', seq: 4, time: 4 }), state)
  assert.equal(taskCardProjection.key, 'taskCard')
  assert.equal(taskCardProjection.stateVersion, 5)
})

test('steering invalidates the previous card, plan and recovery until a later write', () => {
  let state = applyTaskCardState(emptyTaskCardState(), userEvent(0, 'user', '发布'))
  state = applyTaskCardState(state, { type: 'todo/write', seq: 1 })
  state = applyTaskCardState(state, userEvent(2, 'task-card', '发布'))
  state = applyTaskCardState(state, userEvent(3, 'user', '不发布'))
  assert.equal(state.planWritten, false)
  assert.equal(state.cardSeq, null)
  assert.equal(state.cardIsRecovery, false)
  assert.equal(state.recoverySeq, null)
  assert.equal(state.userSeq, 3)
  assert.equal(applyTaskCardState(state, { type: 'turn/end' }).userSeq, null)
})

test('tracks the step rendered by the latest task card and clears it with the card', () => {
  let state = applyTaskCardState(emptyTaskCardState(), { type: 'turn/start', seq: 1, time: 1 })
  state = applyTaskCardState(state, userEvent(2, 'user', 'real request'))
  state = applyTaskCardState(state, userEvent(3, 'task-card', 'card A', {}, { stepKey: 'step A' }))
  assert.equal(state.cardSeq, 3)
  assert.equal(state.cardStep, 'step A')
  assert.equal(applyTaskCardState(state, userEvent(3, 'task-card', 'card A', {}, { stepKey: 'step A' })).cardStep, 'step A')

  state = applyTaskCardState(state, userEvent(4, 'compact-checkpoint', layeredText('task'), {
    sourceEventSeqs: [3],
  }))
  assert.equal(state.cardSeq, null)
  assert.equal(state.cardStep, null)
  assert.equal(state.cardIsRecovery, false)

  state = applyTaskCardState(state, userEvent(5, 'task-card', 'card B', {}, { stepKey: 'step B' }))
  assert.equal(state.cardStep, 'step B')
  state = applyTaskCardState(state, { type: 'turn/end', seq: 6, time: 6 })
  assert.equal(state.cardSeq, null)
  assert.equal(state.cardStep, null)
})

test('todo writes mark an open plan, while compaction of the user message requests recovery', () => {
  let state = applyTaskCardState(emptyTaskCardState(), userEvent(0, 'user', '实现任务卡优化'))
  state = applyTaskCardState(state, { type: 'todo/write', seq: 1, time: 1 })
  assert.equal(state.planWritten, true)
  assert.equal(state.recoverySeq, null)

  state = applyTaskCardState(state, userEvent(2, 'compact-checkpoint', layeredText('（暂无）'), {
    sourceEventSeqs: [0, 1],
  }))
  assert.equal(state.task, null)
  assert.equal(state.recoverySeq, 2)

  state = applyTaskCardState(state, userEvent(3, 'user', '更新后的任务'))
  assert.equal(state.recoverySeq, null)
  state = applyTaskCardState(state, { type: 'todo/write', seq: 4, time: 4 })
  assert.equal(state.planWritten, true)
  assert.equal(state.recoverySeq, null)
})

test('compaction of a visible user input or a recovered card requests recovery', () => {
  let state = applyTaskCardState(emptyTaskCardState(), userEvent(0, 'user', '单步任务'))
  state = applyTaskCardState(state, { type: 'todo/write', seq: 1, time: 1 })
  state = applyTaskCardState(state, userEvent(2, 'task-card', '普通卡'))
  state = applyTaskCardState(state, userEvent(3, 'user', '追加目标'))

  // An older, unrelated source event does not hide the latest user request.
  state = applyTaskCardState(state, userEvent(3, 'compact-checkpoint', layeredText('（暂无）'), {
    sourceEventSeqs: [0],
  }))
  assert.equal(state.recoverySeq, null)
  assert.equal(state.cardSeq, null)

  // todo/write is log-only, so the user message is the durable surface signal.
  state = applyTaskCardState(state, userEvent(5, 'compact-checkpoint', layeredText('（暂无）'), {
    sourceEventSeqs: [3],
  }))
  assert.equal(state.recoverySeq, 5)
  state = applyTaskCardState(state, userEvent(6, 'task-card', 'recovered', {}, { recovered: true }))
  assert.equal(state.cardIsRecovery, true)
  state = applyTaskCardState(state, userEvent(7, 'compact-checkpoint', layeredText('（暂无）'), {
    sourceEventSeqs: [6],
  }))
  assert.equal(state.recoverySeq, 7)
})
