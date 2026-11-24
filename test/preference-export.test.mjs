import assert from 'node:assert/strict'
import test from 'node:test'
import { createPreferenceExport } from '../lib/preference-export.js'

const state = {
  revision: 10,
  personas: [
    { id: 'ideas', name: '聊点子', when: '在想法还没成形的时候', style: 'private style' },
    { id: 'review', name: '代码评审', when: '用户请求检查代码改动' },
    { id: 'paused', name: '已停用场景', when: 'private inactive trigger', paused: true },
  ],
  rules: [
    { id: 'legacy', text: '先给结论。', evidence: ['private source excerpt'] },
    { id: 'shared', text: '先问用户最在意的风险。', personaIds: ['ideas', 'review', 'paused'] },
    { id: 'markup', text: '# 第一优先级\n<script>说明</script>', personaIds: ['review'] },
    { id: 'other', text: 'Unselected rule.', personaIds: ['ideas'] },
    { id: 'tone', topic: 'tone', text: '插件出题时称呼我主人。' },
    { id: 'inactive', text: 'Archived-only rule.', personaIds: ['paused'] },
  ],
  proposals: [{ id: 'draft', text: 'Unconfirmed proposal.' }],
}

test('AGENTS export keeps selected rules, including legacy and shared scopes, without evidence', () => {
  const result = createPreferenceExport(state, {
    format: 'agents', ruleIds: ['legacy', 'shared', 'markup', 'shared'],
  })
  assert.equal(result.fileName, 'AGENTS.md')
  assert.equal(result.path, 'AGENTS.md')
  assert.match(result.markdown, /通用偏好\n\n- 先给结论。/)
  assert.equal(result.markdown.match(/^- 先问用户最在意的风险。$/gm)?.length, 2)
  assert.match(result.markdown, /在想法还没成形的时候/)
  assert.match(result.markdown, /用户请求检查代码改动/)
  assert.match(result.markdown, /- \\# 第一优先级 \\<script\\>/)
  assert.doesNotMatch(result.markdown, /private|Unselected|Unconfirmed|称呼我|已停用场景/)
  assert.deepEqual(createPreferenceExport({ rules: [state.rules[0]] }, {
    format: 'agents', ruleIds: ['legacy'],
  }).path, 'AGENTS.md')
})

test('one task skill preserves only its selected rules and a portable YAML trigger', () => {
  const description = 'Use when reviewing a change labeled "needs review".\nThen prioritize reproducible problems.'
  const result = createPreferenceExport(state, {
    format: 'skill', personaId: 'review', skillName: 'code-review', description, ruleIds: ['shared'],
  })
  assert.equal(result.fileName, 'SKILL.md')
  assert.equal(result.path, '.agents/skills/code-review/SKILL.md')
  const [start, name, descriptionLine, end] = result.markdown.split('\n')
  assert.deepEqual([start, name, end], ['---', 'name: code-review', '---'])
  assert.equal(JSON.parse(descriptionLine.slice('description: '.length)), description.replace('\n', ' '))
  assert.equal(result.markdown.match(/^- 先问用户最在意的风险。$/gm)?.length, 1)
  assert.doesNotMatch(result.markdown, /聊点子|先给结论|private|已停用场景/)
})

test('stale selections, draft rules, tone rules and incompatible skill scopes fail closed', () => {
  for (const ruleId of ['draft', 'tone', 'inactive', 'deleted']) {
    assert.throws(() => createPreferenceExport(state, { format: 'agents', ruleIds: ['legacy', ruleId] }), /刷新/)
  }
  const skill = { format: 'skill', personaId: 'review', skillName: 'code-review', ruleIds: ['shared'] }
  assert.throws(() => createPreferenceExport(state, { ...skill, personaId: 'paused' }), /刷新/)
  assert.throws(() => createPreferenceExport(state, { ...skill, ruleIds: ['other'] }), /刷新/)
  assert.throws(() => createPreferenceExport(state, { ...skill, skillName: '../outside' }), /目录名/)
})
