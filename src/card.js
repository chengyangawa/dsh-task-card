import { textOfMessage } from './checkpoint.js'

const HEADER = '【任务状态｜自动生成，非用户发言】'

function cleanText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').trim()
}

function truncateText(text, maxChars) {
  const characters = Array.from(text)
  if (characters.length <= maxChars) return { text, truncated: false }
  return {
    text: `${characters.slice(0, maxChars).join('').trimEnd()}…`,
    truncated: true,
  }
}

/** Find the last real user message in the messages about to enter this step. */
export function latestRealUser(messages) {
  if (!Array.isArray(messages)) return null
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user' && message.source?.kind === 'user') {
      return { message, text: textOfMessage(message) }
    }
  }
  return null
}

/**
 * Used only when a mid-turn compaction removed the current card. The real
 * user message may already be off the surface but is still in the open turn.
 */
export function latestRealUserTextInTurn(session) {
  if (!session || typeof session.eventAt !== 'function') return null
  for (let seq = session.seq - 1; seq >= 0; seq -= 1) {
    const event = session.eventAt(seq)
    if (event?.type === 'turn/start') break
    if (event?.type === 'user/message' && event.data?.source?.kind === 'user') {
      return textOfMessage(event.data)
    }
  }
  return null
}

/**
 * Render only state recovered after a compaction: the active goal (when
 * allowed) and the open todo progress. Never repeat a user message or an
 * already-visible todo step.
 */
export function renderTaskCard({ plan, goal, policy }) {
  const lines = [HEADER]
  const goalText = cleanText(goal)
  const stepText = cleanText(plan?.current?.text)
  const pending = Array.isArray(plan?.pending) ? plan.pending.map(cleanText).filter(Boolean) : []
  const completed = Number.isInteger(plan?.completed) && plan.completed > 0 ? plan.completed : 0

  if (goalText.length > 0) {
    const clipped = truncateText(goalText, policy.maxFallbackChars)
    lines.push('目标：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整目标见会话目标）')
  }

  if (stepText.length > 0) {
    const clipped = truncateText(stepText, policy.maxStepChars)
    lines.push('进行中：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整步骤见 todo 列表）')
  }

  if (pending.length > 0) {
    const clipped = truncateText(pending.join('；'), policy.maxFallbackChars)
    lines.push('待办：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整列表见 todo 列表）')
  }

  if (completed > 0) lines.push(`已完成 ${completed} 项。`)
  if (stepText.length > 0 || pending.length > 0) lines.push('继续未完成步骤，不要重做已完成项。')
  return lines.join('\n')
}
