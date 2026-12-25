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
 * - hasRealUser: whether the current open turn has a real user message
 */
export const taskCardStateSchema = zod.object({
  task: zod.string().nullable(),
  checkpointSeq: zod.number().nullable(),
  cardSeq: zod.number().nullable(),
  cardStep: zod.string().nullable(),
  hasRealUser: zod.boolean(),
  userSeq: zod.number().nullable(),
  planWritten: zod.boolean(),
})

export function emptyTaskCardState() {
  return {
    task: null,
    checkpointSeq: null,
    cardSeq: null,
    cardStep: null,
    hasRealUser: false,
    userSeq: null,
    planWritten: false,
  }
}

export function applyTaskCardState(state, event) {
  let next = state
  const shadowed = event.sourceEventSeqs

  if (Array.isArray(shadowed) && shadowed.length > 0) {
    if (state.cardSeq !== null && shadowed.includes(state.cardSeq)) {
      next = { ...next, cardSeq: null, cardStep: null }
    }
    if (state.checkpointSeq !== null && shadowed.includes(state.checkpointSeq)) {
      next = { ...next, checkpointSeq: null, task: null }
    }
  }

  if (event.type === 'turn/start' || event.type === 'turn/end') {
    if (next.cardSeq === null && next.cardStep === null && !next.hasRealUser) return next
    return { ...next, cardSeq: null, cardStep: null, hasRealUser: false, userSeq: null, planWritten: false }
  }

  if (event.type === 'todo/write' && next.hasRealUser && !next.planWritten) {
    return { ...next, planWritten: true }
  }
  if (event.type !== 'user/message') return next
  const source = event.data?.source

  if (source?.kind === 'user') {
    // A steer supersedes the old step even before the model revises the plan.
    return { ...next, hasRealUser: true, userSeq: event.seq, planWritten: false, cardSeq: null, cardStep: null }
  }

  if (source?.kind === TASK_CARD_SOURCE_KIND) {
    const cardStep = typeof source.stepKey === 'string' ? source.stepKey : null
    if (next.cardSeq === event.seq && next.cardStep === cardStep) return next
    return { ...next, cardSeq: event.seq, cardStep }
  }

  if (source?.kind === COMPACT_CHECKPOINT_SOURCE_KIND) {
    const parsed = parseCheckpointTask(textOfMessage(event.data))
    if (parsed === null) return next
    const task = parsed.task
    const checkpointSeq = task === null ? null : event.seq
    if (next.task === task && next.checkpointSeq === checkpointSeq) return next
    return { ...next, task, checkpointSeq }
  }

  return next
}

export const taskCardProjection = {
  key: 'taskCard',
  stateVersion: 3,
  stateSchema: taskCardStateSchema,
  init: emptyTaskCardState,
  apply: applyTaskCardState,
}
