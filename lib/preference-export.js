import { GENERAL, ruleScopes } from './personas.js'

const words = {
  zh: {
    title: '协作偏好', general: '通用偏好', situations: '按情景适用', when: '适用情景',
    priority: '当前任务里的明确要求优先。',
    scopedPriority: '同类偏好同时适用时，优先使用当前情景的偏好。',
    skillDescription: '在以下情景下使用这些协作规则。',
    selection: '请选择要导出的已确认偏好。',
    scope: '偏好或情景已变更，请刷新后重新选择。',
    skillName: '技能目录名须为 1–64 个小写字母、数字或连字符，连字符不能连续或位于两端。',
    description: '技能说明须为 1–1024 个字符，请用文字描述触发情景。',
    format: '请选择 AGENTS.md 或 SKILL.md。',
  },
  en: {
    title: 'Collaboration preferences', general: 'General preferences', situations: 'Situational preferences', when: 'Use when',
    priority: 'Follow explicit instructions for the current task first.',
    scopedPriority: 'When general and situational preferences of the same kind apply, use the situational preference.',
    skillDescription: 'Apply these collaboration preferences in the following situation.',
    selection: 'Select the confirmed preferences you want to export.',
    scope: 'A preference or situation has changed. Refresh and select again.',
    skillName: 'Use 1–64 lowercase letters, digits, and single hyphens, with no leading or trailing hyphen.',
    description: 'Describe when to use the skill in 1–1024 characters.',
    format: 'Choose AGENTS.md or SKILL.md.',
  },
}

function singleLine(value) {
  return typeof value === 'string' ? value.replace(/[\s\u0000-\u001f\u007f]+/gu, ' ').trim() : ''
}

function markdownText(value) {
  return singleLine(value).replace(/[\\\x60*_#[\]<>&]/g, '\\$&')
}

function bullets(rules) {
  return [...new Set(rules.map((rule) => markdownText(rule.text)))].map((text) => '- ' + text)
}

export function createPreferenceExport(state, input = {}) {
  const t = words[input.locale === 'en' ? 'en' : 'zh']
  const { format, ruleIds } = input
  if (format !== 'agents' && format !== 'skill') throw new Error(t.format)
  if (!Array.isArray(ruleIds) || !ruleIds.length ||
      ruleIds.some((id) => typeof id !== 'string' || !/^[\w-]{1,120}$/.test(id))) throw new Error(t.selection)

  const active = (state.personas ?? []).filter((persona) => !persona.paused)
  const persona = format === 'skill' ? active.find((item) => item.id === input.personaId) : null
  if (format === 'skill' && !persona) throw new Error(t.scope)
  const scopes = new Set(persona ? [persona.id] : [GENERAL, ...active.map((item) => item.id)])
  const selected = new Set(ruleIds)
  const rules = state.rules.filter((rule) => selected.has(rule.id) && rule.topic !== 'tone' &&
    singleLine(rule.text) && ruleScopes(rule).some((id) => scopes.has(id)))
  if (rules.length !== selected.size) throw new Error(t.scope)

  if (persona) {
    const name = singleLine(input.skillName)
    if (name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error(t.skillName)
    const description = input.description === undefined
      ? t.skillDescription + ' ' + singleLine(persona.when)
      : singleLine(input.description)
    if (!description || description.length > 1024 || /[<>]/.test(description)) throw new Error(t.description)
    return {
      fileName: 'SKILL.md',
      path: '.agents/skills/' + name + '/SKILL.md',
      markdown: [
        '---', 'name: ' + name, 'description: ' + JSON.stringify(description), '---', '',
        '# ' + markdownText(persona.name), '', t.priority, '', ...bullets(rules), '',
      ].join('\n'),
    }
  }

  const general = rules.filter((rule) => ruleScopes(rule).includes(GENERAL))
  const sections = active.flatMap((item) => {
    const scoped = rules.filter((rule) => ruleScopes(rule).includes(item.id))
    return scoped.length
      ? ['### ' + markdownText(item.name), '', t.when + ' · ' + markdownText(item.when), '', ...bullets(scoped), '']
      : []
  })
  return {
    fileName: 'AGENTS.md',
    path: 'AGENTS.md',
    markdown: [
      '# ' + t.title, '', t.priority, ...(general.length && sections.length ? [t.scopedPriority] : []), '',
      ...(general.length ? ['## ' + t.general, '', ...bullets(general), ''] : []),
      ...(sections.length ? ['## ' + t.situations, '', ...sections] : []),
    ].join('\n'),
  }
}
