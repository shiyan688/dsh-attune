// Run with npm run test:host in a checkout that has @deepseek-ai/dsh installed.
// Use the installed host's own compatibility evaluator, event loop and command registry.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot'
import Commands from '@deepseek-ai/dsh-commands'
import { registerCommand } from '../../lib/index.js'

const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

test('DSH accepts Attune without exemptions and keeps the intended prerelease boundaries', () => {
  assert.equal(evaluatePluginCompatibility(manifest), undefined)
  for (const version of ['0.2.1-rc.1', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-rc.2', '0.4.1-alpha.1']) {
    assert.equal(evaluatePluginCompatibility(manifest, {}, version), undefined, version)
  }
  for (const version of ['0.2.1-alpha.1', '0.5.0-alpha.1', '0.5.0']) {
    assert.ok(evaluatePluginCompatibility(manifest, {}, version)?.requirements['engines.dsh'], version)
  }
})

test('DSH dispatches /attune in the invoking session and removes it on unload', async (t) => {
  const ctx = new Context()
  const use = (ctx.use ?? ctx.plugin).bind(ctx)
  const service = use(Commands)
  t.after(() => service.dispose())
  await service
  const commands = ctx.get('commands')
  const agent = {
    session: {
      append() {},
      deriveMessages: () => [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '自习地点' }] },
        { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '先排期' }] },
      ],
    },
  }
  let received
  const plugin = use(owner => registerCommand(owner, {
    listTests: () => [],
    generateTest: async request => {
      received = request
      return { test: { id: 'quiz1', title: '聊点子', prompt: '你想从哪里开始？', options: [] } }
    },
  }))
  try {
    await plugin
    await setImmediate()
    const { result } = await commands.execute(agent, '/attune test 还在规划', [], new AbortController().signal)
    assert.equal(result.kind, 'success')
    assert.match(result.text, /quiz1/)
    assert.match(received.context, /还在规划.*自习地点.*先排期/su)
  } finally {
    await plugin.dispose()
  }
  assert.equal(commands.find(agent, 'attune'), undefined)
})
