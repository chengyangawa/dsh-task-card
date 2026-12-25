import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import * as Todo from '@deepseek-ai/dsh-tool-todo'
import * as Card from '../index.js'

test('real Agent: steer supersedes a running plan, then only a new step is echoed', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(Todo, { allowParallelInProgress: true })
  await ctx.plugin(Card)
  const loop = await mountAgentLoopTestHarness(ctx)
  const cards = []
  const input = text => createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
  class Offline extends LlmAdapter {
    async resolveModel(provider, id) { return { provider, id, name: id, context: { contextWindow: 100000 } } }
    async *stream(request) {
      cards.push(request.messages.filter(m => m.source?.kind === 'task-card').at(-1)?.content[0].text)
      if (cards.length <= 2) {
        if (cards.length === 1) agent.steer(input('取消发布，只看风险'))
        const content = cards.length === 1 ? '发布版本' : '检查风险'
        const block = { type: 'tool-call', id: `call-${cards.length}`, name: 'todo_write',
          arguments: JSON.stringify({ todos: [{ content, status: 'in_progress' }] }) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      } else {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
  }
  ctx.llm.registerAdapter(['offline'], new Offline())
  const agent = await loop.create('task-card-steer', { provider: 'offline', model: 'offline' })
  agent.followup(input('准备发布版本'))
  await agent.whenIdle()
  assert.equal(cards.length, 3)
  assert.match(cards[0], /准备发布版本/)
  assert.match(cards[1], /取消发布，只看风险/)
  assert.doesNotMatch(cards[1], /发布版本/)
  assert.match(cards[2], /步骤：\n检查风险/)
})
