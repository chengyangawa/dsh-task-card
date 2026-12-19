import { EMPTY_TASK, textOfMessage } from './checkpoint.js'

const HEADER = '【本轮任务卡｜自动生成，不是用户发言】'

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
 * 1. task section of the latest layered checkpoint
 * 2. active goal
 * 3. latest user message
 * 4. generic fallback if the user message has no text
 */
export function renderTaskCard({ task, goal, userText, policy }) {
  const lines = [HEADER]
  const taskText = cleanText(task)
  const goalText = cleanText(goal)
  const user = cleanText(userText)

  if (taskText.length > 0 && taskText !== EMPTY_TASK) {
    const clipped = truncateText(taskText, policy.maxTaskChars)
    lines.push('当前任务状态（来自最近一次分层检查点）：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（任务状态已截断；完整内容见最近一次分层检查点。）')
  } else if (goalText.length > 0) {
    const clipped = truncateText(goalText, policy.maxFallbackChars)
    lines.push('当前目标：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（当前目标已截断；完整目标见会话目标。）')
  } else if (user.length > 0) {
    const clipped = truncateText(user, policy.maxFallbackChars)
    lines.push('本轮用户原话：')
    lines.push(clipped.text)
    if (clipped.truncated) lines.push('（原话已截断；完整内容见本轮用户消息。）')
  } else {
    lines.push('本轮要求见本轮用户原话。')
  }

  lines.push('')
  lines.push('说明：本卡自动生成，不是新的用户发言。本轮以用户最新原话为准；若本卡与原话冲突，以原话为准。')
  lines.push('本轮只处理当前任务需要的范围；完成即停，不要重做已标明完成的事项，也不要重新打开已经确定的事项；若用户最新原话明确改变它，则以原话为准。')
  return lines.join('\n')
}
