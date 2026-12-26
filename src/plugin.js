import { createUserMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'
import { renderTaskCard } from './card.js'
import { TASK_CARD_SECTION, TASK_CARD_SOURCE_KIND } from './checkpoint.js'
import { resolveConfig } from './config.js'
import { taskCardProjection } from './projection.js'
import { summarizeTodos } from './steps.js'

export const name = 'task-card'
export const inject = ['sessionProjections']

export const Config = z.object({
  includeSubagents: z.boolean(),
  useGoalFallback: z.boolean(),
  maxStepChars: z.natural(),
  maxTaskChars: z.natural(),
  maxFallbackChars: z.natural(),
})

// Pre-step messages are request-local and are not guaranteed to become durable
// session events. Remember a compaction recovery per live Session so it is
// injected once, not on every subsequent model step.
const recoveredCheckpoints = new WeakMap()

function readGoalObjective(ctx, agent) {
  try {
    const goals = ctx.get('goals')
    if (!goals || typeof goals.get !== 'function') return null
    const view = goals.get(agent)
    if (!view || view.phase !== 'active' || typeof view.objective !== 'string') return null
    return view.objective
  } catch {
    return null
  }
}

function isSubagent(session) {
  return session?.header?.origin === 'subagent'
}

function readTodos(ctx, session) {
  try {
    const snapshot = ctx.sessionProjections.getProjections(session, ['todos'])
    if (snapshot.meta?.todos?.error || snapshot.meta?.todos?.registered === false) {
      return { todos: null, available: false }
    }
    const values = snapshot?.values
    const available = values !== null
      && typeof values === 'object'
      && Object.prototype.hasOwnProperty.call(values, 'todos')
    const todos = available ? values.todos : null
    return { todos: Array.isArray(todos) ? todos : null, available }
  } catch {
    return { todos: null, available: false }
  }
}

export async function apply(ctx, config = {}) {
  const basePolicy = resolveConfig(config)
  const projectionReady = ctx.sessionProjections.register(taskCardProjection)

  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const projection = await projectionReady
    ctx.fiber.assertActive()
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (!basePolicy.includeSubagents && isSubagent(agent.session)) return decision

    try {
      const mode = ctx.get('contextPolicy')?.effective(agent.session)?.taskCard
      const policy = mode === 'minimal' ? {
        ...basePolicy,
        maxStepChars: Math.min(100, basePolicy.maxStepChars),
        maxFallbackChars: Math.min(100, basePolicy.maxFallbackChars),
        useGoalFallback: false,
      } : mode === 'full' ? {
        ...basePolicy,
        maxStepChars: config.maxStepChars ?? 240,
        maxFallbackChars: config.maxFallbackChars ?? 240,
      } : basePolicy
      const state = projection.stateOf(agent.session)
      // Normal input is already in the model's context. Never echo it. The
      // projection opens recovery only when compaction shadows the latest
      // user message, or a previously restored state card is shadowed again.
      if (!state.hasRealUser || state.recoverySeq === null || state.cardSeq !== null) return decision
      // Only a compaction that shadowed current task state can create a gap.
      if (recoveredCheckpoints.get(agent.session) === state.recoverySeq) return decision
      // A checkpoint with a non-empty <context-task> already carries the handoff.
      if (state.task !== null) return decision
      if (decision.messages.some(message => message?.source?.kind === TASK_CARD_SOURCE_KIND)) return decision

      const plan = state.planWritten ? summarizeTodos(readTodos(ctx, agent.session).todos) : null
      // A completed or cleared plan ends the task; do not revive it through a goal.
      if (state.planWritten && !plan) return decision
      const goal = policy.useGoalFallback ? readGoalObjective(ctx, agent) : null
      if (!plan && !goal) return decision

      const text = renderTaskCard({
        plan,
        goal,
        policy,
      })
      const stepKey = plan?.current?.key ?? null
      const card = createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: TASK_CARD_SOURCE_KIND,
          form: 'snapshot',
          sections: [{ name: TASK_CARD_SECTION, text }],
          stepKey,
          recovered: true,
        },
      })
      recoveredCheckpoints.set(agent.session, state.recoverySeq)
      return { ...decision, messages: [...decision.messages, card] }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      ctx.logger.warn(`task-card: could not prepare a task card (${message}); continuing without one`)
      return decision
    }
  }, { prepend: true })

  await projectionReady
}
