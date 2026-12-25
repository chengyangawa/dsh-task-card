import { createUserMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'
import { latestRealUser, renderTaskCard } from './card.js'
import { TASK_CARD_SECTION, TASK_CARD_SOURCE_KIND, textOfMessage } from './checkpoint.js'
import { resolveConfig } from './config.js'
import { taskCardProjection } from './projection.js'
import { selectCurrentStep } from './steps.js'

export const name = 'task-card'
export const inject = ['sessionProjections']

export const Config = z.object({
  includeSubagents: z.boolean(),
  useGoalFallback: z.boolean(),
  maxStepChars: z.natural(),
  maxTaskChars: z.natural(),
  maxFallbackChars: z.natural(),
})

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

function hasTaskCardForStep(messages, stepKey) {
  return messages.some(message => (
    message?.source?.kind === TASK_CARD_SOURCE_KIND
    && (message.source.stepKey ?? null) === stepKey
  ))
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
  const policy = resolveConfig(config)
  const projectionReady = ctx.sessionProjections.register(taskCardProjection)

  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const projection = await projectionReady
    ctx.fiber.assertActive()
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (!policy.includeSubagents && isSubagent(agent.session)) return decision

    try {
      const state = projection.stateOf(agent.session)
      const currentUser = latestRealUser(decision.messages)
      if (currentUser === null && !state.hasRealUser) return decision

      const todoState = readTodos(ctx, agent.session)
      const followsPlan = !currentUser && state.planWritten
      const currentStep = followsPlan ? selectCurrentStep(todoState.todos) : null
      // No open steps: do not revive a completed request after a compaction.
      if (followsPlan && !currentStep) return decision
      const stepKey = currentStep?.key ?? null

      if (!currentUser && state.cardSeq !== null) {
        if (stepKey === null || state.cardStep === stepKey) return decision
      } else {
        const userIndex = currentUser === null
          ? -1
          : decision.messages.lastIndexOf(currentUser.message)
        const currentTurnMessages = userIndex === -1
          ? decision.messages
          : decision.messages.slice(userIndex + 1)
        if (hasTaskCardForStep(currentTurnMessages, stepKey)) return decision
      }

      let userText = currentUser?.text
      if (!currentStep && !currentUser && state.userSeq !== null) {
        const [event] = await agent.session.readEvents(state.userSeq, state.userSeq + 1)
        if (signal.aborted || event?.type !== 'user/message' || event.data.source.kind !== 'user') return decision
        userText = textOfMessage(event.data)
      }
      const goal = !currentStep && !currentUser && !userText && policy.useGoalFallback
        ? readGoalObjective(ctx, agent) : null
      const text = renderTaskCard({
        step: currentStep,
        goal,
        userText,
        policy,
        planningHint: Boolean(currentUser && todoState.available && todoState.todos === null),
      })
      const card = createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: TASK_CARD_SOURCE_KIND,
          form: 'snapshot',
          sections: [{ name: TASK_CARD_SECTION, text }],
          stepKey,
        },
      })
      return { ...decision, messages: [...decision.messages, card] }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      ctx.logger.warn(`task-card: could not prepare a task card (${message}); continuing without one`)
      return decision
    }
  }, { prepend: true })

  await projectionReady
}
