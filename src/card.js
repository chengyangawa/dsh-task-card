import { EMPTY_TASK, textOfMessage } from './checkpoint.js'

const HEADER = '【任务卡｜自动生成，非用户发言】'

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
 * Build one deterministic, concise card. Priority:
 * 1. current step from the model's todo list
 * 2. task section of the latest layered checkpoint
 * 3. active goal
 * 4. latest user message
 * 5. generic fallback if the user message has no text
 */
export function renderTaskCard({ step, task, goal, userText, policy, planningHint = false }) {
  const lines = [HEADER]
  const stepText = cleanText(typeof step === 'string' ? step : step?.text)
  const taskText = cleanText(task)
  const goalText = cleanText(goal)
  const user = cleanText(userText)

  if (stepText.length > 0) {
    const clipped = truncateText(stepText, policy.maxStepChars)
    lines.push('步骤：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整步骤见 todo 列表）')
  } else if (taskText.length > 0 && taskText !== EMPTY_TASK) {
    const clipped = truncateText(taskText, policy.maxTaskChars)
    lines.push('任务：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整内容见最近检查点）')
  } else if (goalText.length > 0) {
    const clipped = truncateText(goalText, policy.maxFallbackChars)
    lines.push('目标：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整目标见会话目标）')
  } else if (user.length > 0) {
    const clipped = truncateText(user, policy.maxFallbackChars)
    lines.push('用户原话：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（已截断，完整内容见本轮用户消息）')
  } else {
    lines.push('见本轮用户原话。')
  }

  if (planningHint) lines.push('多步骤任务先用 todo_write 拆步。')
  lines.push('')
  lines.push('以本轮用户最新原话为准；本卡不是新请求，仅处理本轮范围，已完成项不重做。')
  return lines.join('\n')
}
