import assert from 'node:assert/strict'
import test from 'node:test'
import { loadQuizSource } from '../lib/quiz-source.js'

const root = 'https://github.com/example/notes'
const raw = 'https://raw.githubusercontent.com/example/notes/'

const quiz = () => ({
  title: '交流习惯',
  questions: [
    { text: '先听哪部分？', options: [{ label: '结论', score: -1 }, { label: '经过', score: 1 }] },
  ],
  results: [{ name: '要点', max: 0 }, { name: '过程', max: 1 }],
})
const load = (body, url = root) => loadQuizSource(url, { request: async () => new Response(body) })

test('GitHub sources are downloaded anonymously using only GitHub raw file URLs', async () => {
  for (const [url, file] of [
    [root + '/', 'HEAD/attune.quiz.json'],
    [root + '.git', 'HEAD/attune.quiz.json'],
    ['example/notes', 'HEAD/attune.quiz.json'],
    ['https://example.github.io/notes/', 'HEAD/attune.quiz.json'],
    [root + '/blob/dev/survey.json', 'dev/survey.json'],
    [root + '/raw/refs/heads/v2/survey.json', 'refs/heads/v2/survey.json'],
    [raw + '8ea3f6/data/测试.json', '8ea3f6/data/%E6%B5%8B%E8%AF%95.json'],
  ]) {
    const request = async (address, options) => {
      assert.equal(address, raw + file)
      assert.equal(options.credentials, 'omit')
      assert.equal(options.redirect, 'error')
      assert.equal(options.referrerPolicy, 'no-referrer')
      assert.equal(options.headers, undefined)
      assert.equal(options.body, undefined)
      assert.ok(options.signal instanceof AbortSignal)
      return Response.json(quiz())
    }
    const source = await loadQuizSource(url, { request })
    assert.ok(source.url.startsWith(root))
    assert.deepEqual(await loadQuizSource(source.url, { request }), source)
  }
})

test('untrusted URLs and executable file paths are rejected before any request', async () => {
  let calls = 0
  const request = () => { calls++ }
  for (const url of [
    null, undefined, [], {}, '', ' ', 'name', '/example/notes', 'http://github.com/example/notes',
    'https://github.com/', 'https://github.com//notes', 'https://github.com/example/', 'https://example.github.io/',
    'https://local.test/example/notes', 'https://github.com.local.test/example/notes',
    'https://notgithub.com/example/notes', 'https://someone.github.io.evil/notes',
    'https://user:private@github.com/example/notes', 'https://github.com:443/example/notes',
    'https://github.com/owner/..', root + '/tree/main', root + '?token=secret', root + '#notes',
    raw + 'main/../q.json', raw + 'main/%2e%2e/q.json', raw + 'main/%2f/q.json',
    raw + 'main/%ZZ.json', raw + 'main/x%3ftoken=secret.json', raw + 'main/%5c.json',
    root + '/blob/main/public/data.js', raw + 'main/public/app.js', raw + 'main/q.json' + 'a'.repeat(3000),
  ]) await assert.rejects(loadQuizSource(url, { request }), /GitHub/)
  assert.equal(calls, 0)
})

test('custom data is normalized with negative scores and only supported fields', async () => {
  const data = quiz()
  Object.assign(data, { title: '  交流习惯 ', url: 'https://example.test', rules: [{}] })
  Object.assign(data.questions[0], { group: ' 讨论 ', onClick: 'ignored' })
  data.questions[0].options[0].rule = 'ignored'
  const result = await load(JSON.stringify(data))
  assert.deepEqual(result, {
    url: root, title: '交流习惯', description: '', author: '',
    questions: [{ group: '讨论', ...quiz().questions[0] }],
    results: quiz().results.map((type) => ({ ...type, description: '' })),
  })
})

test('ambiguous answers, broken score bands and invalid data do not produce a playable source', async () => {
  for (const mutate of [
    (d) => { d.title = ' \n ' },
    (d) => { d.title = '\u202ehidden' },
    (d) => { d.author = {} },
    (d) => { d.description = 'x'.repeat(1201) },
    (d) => { d.questions = [] },
    (d) => { d.questions = Array(201).fill(d.questions[0]) },
    (d) => { d.questions[0].options.pop() },
    (d) => { d.questions[0].options[0].label = ' 经过 ' },
    (d) => { d.questions[0].options[1].score = 0.5 },
    (d) => { d.questions[0].options[1].score = '1' },
    (d) => { d.questions[0].options[1].score = 10001 },
    (d) => { d.results = [] },
    (d) => { d.results.reverse() },
    (d) => { d.results[0].max = 1 },
    (d) => { d.results[0].max = -2 },
    (d) => { d.results.pop() },
  ]) {
    const data = quiz()
    mutate(data)
    await assert.rejects(load(JSON.stringify(data)))
  }
  await assert.rejects(load('{"title":"bad"'), /JSON/)
  await assert.rejects(load(new Uint8Array([0xfe, 0xff])), /UTF-8/)
})

test('the bundled communication quiz and its bookmark work offline', async () => {
  let calls = 0
  const options = { request: () => { calls++ } }
  const result = await loadQuizSource('demo', options)
  assert.equal(result.author, 'Attune')
  assert.equal(result.questions.length, 2)
  assert.equal(result.results.length, 3)
  assert.deepEqual(await loadQuizSource(result.url, options), result)
  assert.equal(calls, 0)
})

test('only declarative JSON is imported and a final reflection can never affect the score', async () => {
  await assert.rejects(load('globalThis.data = ' + JSON.stringify(quiz())), /JSON/)
  const data = quiz()
  const last = { ...data.questions[0], reflection: true }
  data.questions.push(last)
  await assert.rejects(load(JSON.stringify(data)), /0 分/)
  last.options = last.options.map((item) => ({ ...item, score: 0 }))
  assert.equal((await load(JSON.stringify(data))).questions.at(-1).reflection, true)
  data.questions.reverse()
  await assert.rejects(load(JSON.stringify(data)), /最后/)
})

test('size caps apply to declared and streamed bodies, HTTP errors are sanitized and cancellation is honored', async () => {
  const big = String(256 * 1024 + 1)
  const respond = (response) => loadQuizSource(root, { request: () => response })
  await assert.rejects(respond(new Response('{}', { headers: { 'content-length': big } })), /256 KiB/)
  await assert.rejects(respond(new Response(new Uint8Array(Number(big)), { headers: { 'content-length': '12' } })), /256 KiB/)
  await assert.rejects(respond(new Response('secret', { status: 404 })), /attune\.quiz\.json/)
  await assert.rejects(respond(Response.redirect('https://example.test')), /GitHub/)
  await assert.rejects(loadQuizSource(root, { request: () => { throw new Error('private data') } }),
    (e) => !e.message.includes('private data'))
  let calls = 0
  await assert.rejects(loadQuizSource(root, { signal: AbortSignal.abort(), request: () => { calls++ } }), { name: 'AbortError' })
  assert.equal(calls, 0)
})
