/**
 * The task-card plugin shares only the versioned checkpoint tags with the
 * context plugin; it must not import that plugin's internals.
 */

export const CONTEXT_CHECKPOINT_TAG = 'context-checkpoint'
export const CONTEXT_TASK_TAG = 'context-task'
export const COMPACT_CHECKPOINT_SOURCE_KIND = 'compact-checkpoint'
export const TASK_CARD_SOURCE_KIND = 'task-card'
export const TASK_CARD_SECTION = 'task-card'
export const EMPTY_TASK = '（暂无）'

const CHECKPOINT_BLOCK = /<context-checkpoint(?:\s+version="[^"]+")?>[\s\S]*?<\/context-checkpoint>/
const TASK_SECTION = /<context-task>([\s\S]*?)<\/context-task>/

/** Join the textual blocks of one message with a newline. */
export function textOfMessage(message) {
  if (!message || !Array.isArray(message.content)) return ''
  return message.content
    .flatMap(block => block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [])
    .join('\n')
    .trim()
}

/**
 * Read the task section of a layered checkpoint text.
 *
 * @param {string} text
 * @returns {{ task: string | null } | null} null when this is not a layered
 * checkpoint or it has no task section; otherwise the trimmed task text, or
 * null when the section is empty/placeholder.
 */
export function parseCheckpointTask(text) {
  const source = String(text ?? '')
  const block = source.match(CHECKPOINT_BLOCK)
  if (!block) return null
  const section = block[0].match(TASK_SECTION)
  if (!section) return null
  const task = section[1].trim()
  return { task: task.length > 0 && task !== EMPTY_TASK ? task : null }
}
