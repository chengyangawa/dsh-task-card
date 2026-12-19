import { createUserMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'
import { latestRealUser, latestRealUserTextInTurn, renderTaskCard } from './card.js'
import { TASK_CARD_SECTION, TASK_CARD_SOURCE_KIND } from './checkpoint.js'
import { resolveConfig } from './config.js'
import { taskCardProjection } from './projection.js'

export const name = 'task-card'
export const inject = ['sessionProjections']

export const Config = z.object({
  includeSubagents: z.boolean(),
  useGoalFallback: z.boolean(),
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

function hasTaskCard(messages) {
  return messages.some(message => message?.source?.kind === TASK_CARD_SOURCE_KIND)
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
    if (hasTaskCard(decision.messages)) return decision

    try {
      const state = projection.stateOf(agent.session)
      const currentUser = latestRealUser(decision.messages)
      if (state.cardSeq !== null) return decision
      if (currentUser === null && !state.hasRealUser) return decision

      const task = state.task
      const goal = task === null && policy.useGoalFallback
        ? readGoalObjective(ctx, agent)
        : null
      const userText = task === null && goal === null
        ? (currentUser?.text ?? latestRealUserTextInTurn(agent.session))
        : null
      const text = renderTaskCard({ task, goal, userText, policy })
      const card = createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: TASK_CARD_SOURCE_KIND,
          form: 'snapshot',
          sections: [{ name: TASK_CARD_SECTION, text }],
        },
      })
      const userIndex = currentUser === null
        ? -1
        : decision.messages.lastIndexOf(currentUser.message)
      const messages = userIndex === -1
        ? [...decision.messages, card]
        : [
          ...decision.messages.slice(0, userIndex),
          card,
          ...decision.messages.slice(userIndex),
        ]
      return { ...decision, messages }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      ctx.logger.warn(`task-card: could not prepare a task card (${message}); continuing without one`)
      return decision
    }
  }, { prepend: true })

  await projectionReady
}
