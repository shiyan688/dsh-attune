import test from 'node:test'
import assert from 'node:assert/strict'
import { quizCommand } from '../lib/quiz-session.js'
import { executeAttuneCommand } from '../lib/index.js'

const sample = {
  title: '讨论顺序', author: '示例作者',
  questions: ['刚开始', '再继续'].map((text) => ({
    text, options: [{ label: '先讲背景', score: -1 }, { label: '先说结论', score: 1 }],
  })),
  results: [{ max: 0, name: '一起梳理' }, { max: 2, name: '要点优先', description: '先听重点。' }],
}
const token = (text) => text.match(/^\/attune quiz (q[\w-]{22}) /mu)[1]

test('quiz command scores locally, rejects stale submissions and supports correction and clearing', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json(sample))
  const engine = {} // Even a read of the user's preference state would fail.
  const run = (input) => executeAttuneCommand(engine, 'quiz ' + input)
  assert.match(await run(''), /owner\/repo/u)
  const start = await run('demo/test')
  assert.match(start, /示例作者\nhttps:\/\/github.com\/demo\/test/u)
  assert.match(start, /1\/2 · 刚开始/u)
  const id = token(start)
  assert.equal(await run(id), start)
  await assert.rejects(quizCommand({}, id), /过期/u)
  await assert.rejects(run(id + ' 3'), /选项/u)
  await assert.rejects(run(id + ' back'), /第一题/u)
  const next = await run(id + ' 2')
  assert.match(next, /2\/2 · 再继续/u)
  await assert.rejects(run(id + ' 2'), /过期/u)
  const end = await run(token(next) + ' 1')
  assert.match(end, /一起梳理 · 0 分/u)
  await assert.rejects(run(token(end) + ' 1'), /选项/u)
  const edit = await run(token(end) + ' back')
  assert.match(edit, /2\/2 · 再继续/u)
  const changed = await run(token(edit) + ' 2')
  assert.match(changed, /要点优先 · 2 分\n先听重点。/u)
  assert.match(await run(token(changed) + ' clear'), /已清除/u)
  await assert.rejects(run(token(changed)), /过期/u)
  assert.equal(request.mock.callCount(), 1)
})

test('quiz command requires reflection even when it is worth zero points', async (t) => {
  const quiz = { ...sample, questions: [...sample.questions, {
    text: '如果你来听朋友倾诉呢？', reflection: true,
    options: [{ label: '先听', score: 0 }, { label: '先问', score: 0 }],
  }] }
  t.mock.method(globalThis, 'fetch', async () => Response.json(quiz))
  const engine = {}
  let page = await quizCommand(engine, 'demo/test')
  for (let i = 0; i < 2; i++) page = await quizCommand(engine, token(page) + ' 2')
  assert.match(page, /3\/3 · 如果你来听朋友倾诉呢？/u)
  assert.doesNotMatch(page, /要点优先/u)
  const end = await quizCommand(engine, token(page) + ' 2')
  assert.match(end, /要点优先 · 2 分\n先听重点。\n换位思考 · 先问/u)
})

test('quiz sessions expire and are bounded per host', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(sample))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const engine = {}
  const ids = []
  for (let i = 0; i < 33; i++) ids.push(token(await quizCommand(engine, 'demo/test')))
  await assert.rejects(quizCommand(engine, ids[0]), /过期/u)
  assert.match(await quizCommand(engine, ids[1]), /刚开始/u)
  t.mock.timers.tick(30 * 60_000)
  await assert.rejects(quizCommand(engine, ids.at(-1)), /过期/u)
})
