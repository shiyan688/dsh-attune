import test from 'node:test'
import assert from 'node:assert/strict'
import { DIMENSIONS, TONE_DIMENSIONS, generateQuestion, normalizeExcerptReview, normalizeTopic, parseQuestion, resolveModelRoute, validateQuestion } from '../lib/generator.js'

const sample = {
  title: '两位助手的开场',
  prompt: '你正在准备一个产品方案，哪位助手的回答开场更能帮你推进？',
  dimension: 'opening',
  options: [
    { mode: 'reasoning', label: '先看依据', detail: '先说用户反馈和时间限制，再给出试验建议。', rule: '讨论产品方案时，先交代关键依据，再给建议。' },
    { mode: 'conclusion', label: '先看建议', detail: '先给出试验建议，再说用户反馈和时间限制。', rule: '讨论产品方案时，先给建议，再简述关键依据。' },
  ],
}

function fakeLlm(text, onRequest = () => {}) {
  return {
    async *stream(options) {
      onRequest(options)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

test('semantic modes survive a swapped A/B order', () => {
  const result = validateQuestion(sample)
  assert.equal(result.options[0].id, 'a')
  assert.equal(result.options[0].mode, 'reasoning')
  assert.equal(result.options[1].id, 'b')
  assert.equal(result.options[1].mode, 'conclusion')
  assert.ok(DIMENSIONS[result.dimension])
})

test('rejects duplicate modes, unrelated dimensions and identical rules', () => {
  assert.throws(() => validateQuestion({ ...sample, options: [sample.options[0], { ...sample.options[1], mode: 'reasoning' }] }), /清楚的偏好对照/)
  assert.throws(() => validateQuestion({ ...sample, dimension: 'personality' }), /不支持的偏好维度/)
  assert.throws(() => validateQuestion({ ...sample, options: [sample.options[0], { ...sample.options[1], rule: sample.options[0].rule }] }), /清楚的偏好对照/)
})

test('parses strict JSON or a complete JSON fence, not surrounding prose', () => {
  const payload = JSON.stringify(sample)
  assert.equal(parseQuestion(payload).title, sample.title)
  assert.equal(parseQuestion(`\`\`\`json\n${payload}\n\`\`\``).dimension, 'opening')
  assert.throws(() => parseQuestion(`推荐题目：${payload}`), /可解析/)
})

test('uses DSH model route and a bounded situation in one generation call', async () => {
  let calls = 0
  let options
  const context = '请先拟一份产品方案。'.repeat(200)
  const result = await generateQuestion({
    llm: fakeLlm(JSON.stringify(sample), (value) => { calls++; options = value }),
    route: { provider: 'fake', model: 'fake-model' },
    context,
    confirmedRules: ['说话请简明。'],
    recentTitles: ['上次的开场测试'],
  })
  assert.equal(calls, 1)
  assert.equal(result.options[0].mode, 'reasoning')
  assert.equal(options.reasoningEffort, 'off')
  assert.equal(options.maxTokens, 1100)
  assert.equal(options.messages[0].content[0].text.includes(context), false)
  assert.ok(options.messages[0].content[0].text.includes('上次的开场测试'))
  assert.ok(options.system.includes('不推断健康'))
})

test('reports an unavailable model instead of pretending a fixed question is generated', async () => {
  await assert.rejects(generateQuestion({ llm: null, route: null }), /模型服务/)
  await assert.rejects(generateQuestion({ llm: fakeLlm('{}'), route: null }), /默认模型/)
})

test('selected text and feedback go to the model as review data, without surrounding conversation', async () => {
  let request
  const excerpt = '用户：我想聊聊新点子。\n助手：下面是一份排期。'
  const feedback = '我还没想好要做什么。'
  const question = await generateQuestion({
    llm: fakeLlm(JSON.stringify({ ...sample, suggestedPersonaIds: ['execution', 'unknown'] }), (value) => { request = value }),
    route: { provider: 'fake', model: 'fake-model' },
    context: '不应发送的其他会话内容',
    review: { excerpt, feedback, usedDimensions: ['ideas'] },
    personas: [{ id: 'execution', name: '执行搭子', when: '用户准备推进任务' }],
  })
  const input = JSON.parse(request.messages[0].content[0].text)
  assert.equal(input.selectedExcerpt, excerpt)
  assert.equal(input.feedback, feedback)
  assert.equal(Object.hasOwn(input, 'situation'), false)
  assert.equal(Object.hasOwn(input, 'conversationContext'), false)
  assert.equal(input.allowedDimensions.includes('ideas'), false)
  assert.deepEqual(question.suggestedPersonaIds, ['execution'])
  assert.deepEqual(input.availablePersonas.map((persona) => persona.id), ['execution'])
  assert.match(request.system, /供分析的材料/)
})

test('reviewed conversation reaches the model as bounded excerpt context', async () => {
  let request
  const excerpt = '周末两天就能做出能用的第一版。'
  const conversation = '用户：我在考虑要不要做一个记录常去自习地点的小项目。'
  const review = normalizeExcerptReview({ excerpt, conversation: '  ' + conversation + '\n' })
  await generateQuestion({
    llm: fakeLlm(JSON.stringify(sample), (value) => { request = value }),
    route: { provider: 'fake', model: 'fake-model' },
    review,
  })
  const input = JSON.parse(request.messages[0].content[0].text)
  assert.equal(input.selectedExcerpt, excerpt)
  assert.equal(input.conversationContext, conversation)
  assert.equal(Object.hasOwn(input, 'situation'), false)
  assert.throws(() => normalizeExcerptReview({ excerpt, conversation: '字'.repeat(1001) }), /太长/)
})

test('resolves a configured model before the current DSH default', () => {
  const ctx = { get: () => ({ currentSelection: () => ({ provider: 'default', model: 'chat' }) }) }
  assert.deepEqual(resolveModelRoute(ctx, { provider: 'own', model: 'cheap' }), { provider: 'own', model: 'cheap' })
  assert.deepEqual(resolveModelRoute(ctx), { provider: 'default', model: 'chat' })
})

const toneSample = {
  title: '小鱼该怎么开口',
  prompt: '下午闲下来想玩一道题，你更想听见小鱼用哪种方式邀请你？',
  dimension: 'quiz-tone',
  options: [
    { mode: 'playful', label: '轻巧俏皮一点', detail: '我捞到一个有趣的问题，要一起拆开看看吗？', rule: '默契小实验提问时，用轻巧俏皮的语气邀请我。' },
    { mode: 'calm', label: '温柔平静一点', detail: '现在有空的话，要一起玩一道小测试吗？', rule: '默契小实验提问时，用温柔平静的语气邀请我。' },
  ],
}

test('tone and collaboration dimensions cannot cross requested topics', () => {
  const result = validateQuestion(toneSample, 'tone')
  assert.equal(result.topic, 'tone')
  assert.ok(TONE_DIMENSIONS[result.dimension])
  assert.throws(() => validateQuestion(toneSample), /不支持的偏好维度/)
  assert.throws(() => validateQuestion(sample, 'tone'), /不支持的偏好维度/)
  assert.throws(() => validateQuestion({ ...sample, dimension: 'constructor' }), /不支持的偏好维度/)
  for (const topic of [null, {}, '', 'personality']) assert.throws(() => normalizeTopic(topic), /主题/)
})

test('confirmed question style is sent separately and applied to either generation topic', async () => {
  for (const topic of ['tone', 'preference']) {
    let request
    const result = await generateQuestion({
      llm: fakeLlm(JSON.stringify(topic === 'tone' ? toneSample : sample), (value) => { request = value }),
      route: { provider: 'fake', model: 'fake-model' }, topic,
      questionStyleRules: ['默契小实验提问时，语气简洁温柔，称呼我为你。'],
      confirmedRules: ['讨论方案时，先给结论。'],
    })
    const input = JSON.parse(request.messages[0].content[0].text)
    assert.equal(input.topic, topic)
    assert.deepEqual(input.confirmedQuestionStyle, ['默契小实验提问时，语气简洁温柔，称呼我为你。'])
    assert.deepEqual(input.confirmedPreferences, ['讨论方案时，先给结论。'])
    assert.equal(result.topic, topic)
    assert.ok(request.system.includes('不默认称呼“主人”'))
    assert.ok(request.system.includes('不把测验设为获得帮助的前提'))
  }
})

test('tone generation rejects a collaboration question from the model', async () => {
  await assert.rejects(generateQuestion({
    llm: fakeLlm(JSON.stringify(sample)), route: { provider: 'fake', model: 'fake-model' }, topic: 'tone',
  }), /不支持的偏好维度/)
})
