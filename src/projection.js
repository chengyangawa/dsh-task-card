import { z as zod } from 'zod'
import {
  COMPACT_CHECKPOINT_SOURCE_KIND,
  TASK_CARD_SOURCE_KIND,
  parseCheckpointTask,
  textOfMessage,
} from './checkpoint.js'

/**
 * State derived only from committed events:
 * - task: historical handoff only; never a current instruction
 * - checkpointSeq: that checkpoint's seq, for shadow detection
 * - cardSeq: current open turn's latest visible task-card message
 * - cardStep: the todo step rendered by that latest card, or null
 * - cardIsRecovery: whether the latest card restored state after a compaction
 * - hasRealUser: whether the current open turn has a real user message
 * - userSeq: latest real user message in the open turn, even if compacted away
 * - planWritten: whether the open turn has a todo plan after its latest input
 * - recoverySeq: latest compaction that removed a task source and may need a
 *   concise state card; cleared by a new input or a newer visible plan
 */
export const taskCardStateSchema = zod.object({
  task: zod.string().nullable(),
  checkpointSeq: zod.number().nullable(),
  cardSeq: zod.number().nullable(),
  cardStep: zod.string().nullable(),
  cardIsRecovery: zod.boolean(),
  hasRealUser: zod.boolean(),
  userSeq: zod.number().nullable(),
  planWritten: zod.boolean(),
  recoverySeq: zod.number().nullable(),
})

export function emptyTaskCardState() {
  return {
    task: null,
    checkpointSeq: null,
    cardSeq: null,
    cardStep: null,
    cardIsRecovery: false,
    hasRealUser: false,
    userSeq: null,
    planWritten: false,
    recoverySeq: null,
  }
}

export function applyTaskCardState(state, event) {
  let next = state
  const shadowed = event.sourceEventSeqs

  if (Array.isArray(shadowed) && shadowed.length > 0) {
    if (state.cardSeq !== null && shadowed.includes(state.cardSeq)) {
      next = { ...next, cardSeq: null, cardStep: null, cardIsRecovery: false }
    }
    if (state.checkpointSeq !== null && shadowed.includes(state.checkpointSeq)) {
      next = { ...next, checkpointSeq: null, task: null }
    }
  }

  if (event.type === 'turn/start' || event.type === 'turn/end') {
    if (next.cardSeq === null && next.cardStep === null && !next.hasRealUser
      && !next.cardIsRecovery && next.userSeq === null && !next.planWritten && next.recoverySeq === null) return next
    return { ...next, cardSeq: null, cardStep: null, cardIsRecovery: false,
      hasRealUser: false, userSeq: null, planWritten: false, recoverySeq: null }
  }

  if (event.type === 'todo/write') {
    if (!next.hasRealUser) return next
    if (!next.planWritten && next.recoverySeq !== null) {
      return { ...next, planWritten: true, recoverySeq: null }
    }
    if (!next.planWritten) return { ...next, planWritten: true }
    return next
  }
  if (event.type !== 'user/message') return next
  const source = event.data?.source

  if (source?.kind === 'user') {
    // A steer supersedes the old plan even before the model revises it. It
    // also cancels any pending recovery: the new input is already visible.
    return { ...next, hasRealUser: true, userSeq: event.seq, planWritten: false,
      cardSeq: null, cardStep: null, cardIsRecovery: false, recoverySeq: null }
  }

  if (source?.kind === TASK_CARD_SOURCE_KIND) {
    const cardStep = typeof source.stepKey === 'string' ? source.stepKey : null
    const cardIsRecovery = source.recovered === true
    if (next.cardSeq === event.seq && next.cardStep === cardStep && next.cardIsRecovery === cardIsRecovery) return next
    return { ...next, cardSeq: event.seq, cardStep, cardIsRecovery }
  }

  if (source?.kind === COMPACT_CHECKPOINT_SOURCE_KIND) {
    const parsed = parseCheckpointTask(textOfMessage(event.data))
    const task = parsed?.task ?? null
    const checkpointSeq = task === null ? null : event.seq
    let result = next
    if (result.task !== task || result.checkpointSeq !== checkpointSeq) {
      result = { ...result, task, checkpointSeq }
    }
    const lostCurrentInput = state.userSeq !== null && Array.isArray(shadowed) && shadowed.includes(state.userSeq)
    const lostRecoveryCard = state.cardIsRecovery && state.cardSeq !== null
      && Array.isArray(shadowed) && shadowed.includes(state.cardSeq)
    if ((lostCurrentInput || lostRecoveryCard) && result.hasRealUser && result.recoverySeq !== event.seq) {
      result = { ...result, recoverySeq: event.seq }
    }
    return result
  }

  return next
}

export const taskCardProjection = {
  key: 'taskCard',
  stateVersion: 5,
  stateSchema: taskCardStateSchema,
  init: emptyTaskCardState,
  apply: applyTaskCardState,
}
