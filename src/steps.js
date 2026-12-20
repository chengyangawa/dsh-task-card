/**
 * Read the model's current step from the built-in `todo_write` projection.
 * The step is a read-only reminder; this plugin never writes to the todo list.
 */

/** Select the current in-progress step, or the first pending step when none is active. */
export function selectCurrentStep(todos) {
  if (!Array.isArray(todos)) return null
  const usable = todo => (
    todo !== null
    && typeof todo === 'object'
    && typeof todo.content === 'string'
    && todo.content.trim().length > 0
  )
  const selected = todos.find(todo => usable(todo) && todo.status === 'in_progress')
    ?? todos.find(todo => usable(todo) && todo.status === 'pending')
  if (selected === undefined) return null
  const text = selected.content.trim()
  return { key: text, text }
}
