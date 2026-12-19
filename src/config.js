const DEFAULTS = Object.freeze({
  includeSubagents: false,
  useGoalFallback: true,
  maxTaskChars: 1200,
  maxFallbackChars: 300,
})

function optionalBoolean(value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new Error(`dsh-task-card: ${name} must be a boolean`)
  }
  return value
}

function optionalPositiveInteger(value, fallback, name) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`dsh-task-card: ${name} must be a positive integer`)
  }
  return value
}

export function resolveConfig(config = {}) {
  return {
    includeSubagents: optionalBoolean(config.includeSubagents, DEFAULTS.includeSubagents, 'includeSubagents'),
    useGoalFallback: optionalBoolean(config.useGoalFallback, DEFAULTS.useGoalFallback, 'useGoalFallback'),
    maxTaskChars: optionalPositiveInteger(config.maxTaskChars, DEFAULTS.maxTaskChars, 'maxTaskChars'),
    maxFallbackChars: optionalPositiveInteger(config.maxFallbackChars, DEFAULTS.maxFallbackChars, 'maxFallbackChars'),
  }
}

export { DEFAULTS }
