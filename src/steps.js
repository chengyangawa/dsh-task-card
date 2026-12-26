/**
 * Read the model's current plan from the built-in `todo_write` projection.
 * This plugin never writes to the todo list; it only restores progress that a
 * compaction removed from the visible context.
 */

function usableTodo(todo) {
  return todo !== null
    && typeof todo === 'object'
    && typeof todo.content === 'string'
    && todo.content.trim().length > 0
    && (todo.status === 'pending' || todo.status === 'in_progress' || todo.status === 'completed')
}

/**
 * Summarize the open plan: the current in-progress step (or the first pending
 * step), the remaining pending steps, and how many completed items to skip.
 * Returns null when there is no open step or the list is invalid.
 */
export function summarizeTodos(todos) {
  if (!Array.isArray(todos)) return null
  const usable = todos.filter(usableTodo)
  const selected = usable.find(todo => todo.status === 'in_progress')
    ?? usable.find(todo => todo.status === 'pending')
  if (selected === undefined) return null
  const text = selected.content.trim()
  const pending = usable
    .filter(todo => todo.status === 'pending' && todo !== selected)
    .map(todo => todo.content.trim())
  return {
    current: { key: text, text },
    pending,
    completed: usable.filter(todo => todo.status === 'completed').length,
    total: usable.length,
  }
}

/** Select the current in-progress step, or the first pending step when none is active. */
export function selectCurrentStep(todos) {
  return summarizeTodos(todos)?.current ?? null
}
