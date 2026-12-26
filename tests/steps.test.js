import assert from 'node:assert/strict'
import test from 'node:test'
import { selectCurrentStep, summarizeTodos } from '../src/steps.js'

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

test('summarizes the open plan without repeating the current step as pending', () => {
  assert.deepEqual(
    summarizeTodos([
      { content: '准备', status: 'completed' },
      { content: '实现', status: 'in_progress' },
      { content: '补测试', status: 'pending' },
      { content: '更新说明', status: 'pending' },
      { content: '忽略我', status: 'unknown' },
    ]),
    {
      current: { key: '实现', text: '实现' },
      pending: ['补测试', '更新说明'],
      completed: 1,
      total: 4,
    },
  )
})

test('a pending-only plan promotes the first pending step and returns no current step when finished', () => {
  assert.deepEqual(
    summarizeTodos([
      { content: '准备', status: 'completed' },
      { content: '实现', status: 'pending' },
      { content: '验证', status: 'pending' },
    ]),
    {
      current: { key: '实现', text: '实现' },
      pending: ['验证'],
      completed: 1,
      total: 3,
    },
  )
  assert.equal(summarizeTodos([{ content: '完成', status: 'completed' }]), null)
  assert.equal(summarizeTodos([]), null)
})
