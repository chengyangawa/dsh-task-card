import assert from 'node:assert/strict'
import test from 'node:test'
import { selectCurrentStep } from '../src/steps.js'

test('selects the in-progress todo step, then the first pending step', () => {
  assert.deepEqual(
    selectCurrentStep([
      { content: '准备', status: 'completed' },
      { content: '实现', status: 'pending' },
      { content: '验证', status: 'in_progress' },
    ]),
    { key: '验证', text: '验证' },
  )
  assert.deepEqual(
    selectCurrentStep([
      { content: '准备', status: 'completed' },
      { content: '实现', status: 'pending' },
      { content: '验证', status: 'pending' },
    ]),
    { key: '实现', text: '实现' },
  )
})

test('returns null when no step is active or pending, or the list is invalid', () => {
  assert.equal(selectCurrentStep([{ content: '完成', status: 'completed' }]), null)
  assert.equal(selectCurrentStep([]), null)
  assert.equal(selectCurrentStep(null), null)
  assert.equal(selectCurrentStep([{ content: '   ', status: 'in_progress' }]), null)
  assert.equal(selectCurrentStep([{ content: '缺少状态' }]), null)
})
