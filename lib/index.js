import { join, resolve, isAbsolute, dirname } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import Schema from '@deepseek-ai/schemastery'
import { createAttuneEngine } from './core.js'
import { registerDshGo } from './dshgo.js'
import { generateQuestion, normalizeTopic, resolveModelRoute } from './generator.js'
import { getSituation } from './context.js'
import { createAppearanceStore, registerAppearanceApi } from './appearance.js'
import { registerDesktopPet } from './desktop-pet.js'
import { createPluginUpdater, registerUpdateApi, version } from './plugin-update.js'
import { classifyPersona, registerPersonaPrompt } from './persona-routing.js'
import { suggestPersonaPlan } from './persona-review.js'
import { createPreferenceExport } from './preference-export.js'
import { loadQuizSource } from './quiz-source.js'
import { quizCommand } from './quiz-session.js'
import { PERSONA_AUTOMATIONS } from './personas.js'

export const name = 'dsh-attune'

export const Config = Schema.object({
  enabled: Schema.boolean().default(true),
  dataDir: Schema.string().default(''),
  generatorProvider: Schema.string().default(''),
  generatorModel: Schema.string().default(''),
})

const API = '/api/attune/'
const AUTOMATION_LABELS = { create: '自动增加人格', retire: '自动退役重复人格', route: '自动分配偏好' }
const MAX_BODY_BYTES = 32 * 1024
const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}

function statePath(config) {
  const configured = String(config?.dataDir ?? '').trim()
  if (configured && !isAbsolute(configured)) {
    throw new Error('dsh-attune dataDir must be an absolute path')
  }
  const home = String(process.env.DSH_HOME ?? '').trim() || join(homedir(), '.dsh')
  return join(configured ? resolve(configured) : join(home, 'storages', 'dsh-attune'), 'state.json')
}

function json(status, value) {
  return new Response(JSON.stringify(value), { status, headers: JSON_HEADERS })
}

async function bodyOf(request) {
  const contentType = request.headers.get('content-type') ?? ''
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) {
    throw new Error('Expected application/json request body')
  }
  let size = 0
  const chunks = []
  if (request.body) {
    for await (const chunk of request.body) {
      size += chunk.byteLength
      if (size > MAX_BODY_BYTES) throw new Error('Request body exceeds 32 KiB')
      chunks.push(chunk)
    }
  }
  const value = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object')
  return value
}

function responseFor(ctx, engine, path, method) {
  return async (request) => {
    try {
      if (method === 'GET') {
        if (path === 'state') return json(200, { ...await engine.getState(), pluginVersion: version })
        if (path === 'tests') return json(200, engine.listTests())
      }
      const body = await bodyOf(request)
      if (path === 'quiz-source') {
        const site = request.headers.get('sec-fetch-site')
        if (request.headers.get('x-attune-quiz') !== '1' || site && site !== 'same-origin' && site !== 'none') {
          return json(403, { error: 'Invalid quiz import request' })
        }
        if (typeof body.url !== 'string' || Object.keys(body).length !== 1) {
          return json(400, { error: 'Expected one public quiz URL' })
        }
        return json(200, await loadQuizSource(body.url, { signal: request.signal }))
      }
      if (path === 'generate') {
        if (Object.hasOwn(body, 'review')) {
          return json(200, await engine.generateTest({ review: body.review, signal: request.signal }))
        }
        const context = getSituation(ctx, { userHint: body.context })
        return json(200, await engine.generateTest({ context, topic: normalizeTopic(body.topic), signal: request.signal }))
      }
      if (path === 'answer') return json(200, await engine.answer(body))
      if (path === 'proposal') return json(200, await engine.decide(body))
      if (path === 'rule') return json(200, await engine.mutateRule(body))
      if (path === 'export') return json(200, createPreferenceExport(await engine.getState(), body))
      if (path === 'persona') return json(200, await engine.mutatePersona(body))
      if (path === 'persona-automation') return json(200, await engine.setPersonaAutomation(body))
      if (path === 'persona-review') return json(200, body.action === 'check'
        ? await engine.checkPersonaReview({ manual: true }) : await engine.decidePersonaReview(body))
      if (path === 'invite') {
        if (body.action === 'enable' || body.action === 'disable') {
          return json(200, await engine.setInvitations({ enabled: body.action === 'enable' }))
        }
        if (body.action === 'next') return json(200, await engine.maybeInvite())
        throw new Error('Invalid invitation action')
      }
      return json(404, { error: 'Unknown route' })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export function registerApi(ctx, engine) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['connection'], (owner) => {
    const registry = owner.connection?.fetch
    if (typeof registry?.register !== 'function') return
    for (const path of ['state', 'tests', 'quiz-source', 'generate', 'answer', 'proposal', 'rule', 'export', 'persona', 'persona-automation', 'persona-review', 'invite']) {
      const method = path === 'state' || path === 'tests' ? 'GET' : 'POST'
      owner.effect(() => registry.register({
        path: API + path,
        methods: [method],
        requestBody: method === 'POST' ? 'streaming' : 'buffered',
        fetch: responseFor(ctx, engine, path, method),
      }))
    }
  })
}

function renderTest(test) {
  return `${test.title}\n${test.prompt}\n${test.options.map((option) => `${option.id}. ${option.label}${option.detail ? ` — ${option.detail}` : ''}`).join('\n')}\n回答：/attune answer ${test.id} <选项>`
}

function evidenceLine(value) {
  const snippets = (Array.isArray(value) ? value : [value])
    .filter((item) => typeof item === 'string' && item.trim())
    .slice(0, 2)
    .map((item) => item.trim().slice(0, 120))
  return snippets.length ? `（依据：${snippets.join('；')}）` : ''
}

function commandHelp() {
  return [
    '默契小实验：',
    '/attune test [当前情境] — 按眼前情况生成一道题',
    '/attune quiz <GitHub 地址> — 从公开题库开始答题',
    '/attune excerpt <选段> — 贴一段对话或工作内容，据此出题',
    '/attune tone [想调整的问法] — 教默契小实验怎样提问',
    '/attune test list — 查看已经生成的题目',
    '/attune test <题目ID> — 重看一道题',
    '/attune answer <题目ID> <选项ID> — 提交选择',
    '/attune remember <候选ID> [人格ID列表] — 确认，多个 ID 用逗号分开，通用填 general',
    '/attune personas [resume <人格ID>] — 查看人格或恢复已停用的人格',
    '/attune persona-auto [create|retire|route on|off] — 查看或设置人格自动管理',
    '/attune persona-review [check|apply <建议ID>|dismiss <建议ID>] — 查看或处理人格建议',
    '/attune scope <规则ID> <人格ID列表> — 调整已记住的偏好范围',
    '/attune reject <候选ID> — 不采纳',
    '/attune list — 查看偏好与候选',
    '/attune export agents <规则ID列表> — 预览 AGENTS.md',
    '/attune export skill <人格ID> <技能目录名> <规则ID列表> — 预览 SKILL.md',
    '/attune correct <规则ID> <新文字> — 纠正偏好',
    '/attune delete <规则ID> [forget] — 删除偏好；forget 同时忘记证据',
    '/attune on|off — 开关偶尔邀请',
  ].join('\n')
}

export async function executeAttuneCommand(engine, rawInput, options = {}) {
  const input = String(rawInput ?? '').trim()
  if (!input || input === 'help') return commandHelp()
  if (/^quiz(?:\s|$)/u.test(input)) return quizCommand(engine, input.slice(4).trim(), options.signal)
  if (/^excerpt(?:\s|$)/u.test(input)) {
    const { test } = await engine.generateTest({ review: { excerpt: input.slice('excerpt'.length).trim() }, signal: options.signal })
    return renderTest(test)
  }
  const [verb, ...args] = input.split(/\s+/u)
  if (verb === 'personas') {
    if (args[0] === 'resume') {
      if (!args[1]) throw new Error('用法：/attune personas resume <人格ID>')
      const { persona } = await engine.mutatePersona({ action: 'resume', personaId: args[1] })
      return `已恢复 ${persona.name}。`
    }
    const { personas = [] } = await engine.getState()
    return ['general — 通用偏好', ...personas.map((persona) =>
      `${persona.id} — ${persona.name}${persona.retiredReason ? '（自动退役）' : persona.paused ? '（已停用）' : ''}：${persona.when}`)].join('\n')
  }
  if (verb === 'persona-auto') {
    const [feature, action] = args
    if (args.length && (!PERSONA_AUTOMATIONS.includes(feature) || !['on', 'off'].includes(action) || args.length !== 2)) {
      throw new Error('用法：/attune persona-auto [create|retire|route on|off]')
    }
    const { settings } = args.length
      ? await engine.setPersonaAutomation({ feature, enabled: action === 'on' })
      : await engine.getState()
    return PERSONA_AUTOMATIONS.map((id) =>
      `${AUTOMATION_LABELS[id]} (${id})：${settings.personaAutomation[id] ? '开启' : '关闭'}`).join('\n')
  }
  if (verb === 'persona-review') {
    const [action, suggestionId] = args
    if (action === 'apply' || action === 'dismiss') {
      await engine.decidePersonaReview({ suggestionId, action })
      return action === 'apply' ? '已应用人格建议。' : '已忽略这条人格建议。'
    }
    if (action && action !== 'check') throw new Error('用法：/attune persona-review [check|apply <建议ID>|dismiss <建议ID>]')
    const checked = action === 'check' ? await engine.checkPersonaReview({ manual: true }) : null
    const { personaSuggestion, personas } = await engine.getState()
    if (!personaSuggestion) return checked?.status === 'more-feedback'
      ? '需要先确认至少三段独立选段里的偏好。' : '当前没有待确认的人格建议。'
    const suggestion = personaSuggestion
    const name = (id) => personas.find((persona) => persona.id === id)?.name ?? '通用偏好'
    const from = suggestion.action === 'create' ? '通用偏好' : name(suggestion.sourceId)
    const to = suggestion.profile?.name ?? name(suggestion.targetId)
    return [
      `建议：${from} → ${to}`, suggestion.reason,
      ...(suggestion.profile ? [suggestion.profile.when, suggestion.profile.style].filter(Boolean) : []),
      ...suggestion.rules.map((rule) => `- ${rule.text}`),
      `应用：/attune persona-review apply ${suggestion.id}`,
      `忽略：/attune persona-review dismiss ${suggestion.id}`,
    ].join('\n')
  }
  if (verb === 'scope') {
    const [ruleId, ids] = args
    if (!ruleId || !ids) throw new Error('用法：/attune scope <规则ID> <人格ID列表>')
    const result = await engine.mutateRule({ ruleId, action: 'edit', personaIds: ids.split(/[,，]/u) })
    return `已更新适用范围：${result.rule.personaIds?.join(', ') ?? '小测试提问语气'}`
  }
  if (verb === 'test' || verb === 'tone') {
    const topic = verb === 'tone' ? 'tone' : 'preference'
    const tests = engine.listTests().filter((item) => (item.topic ?? 'preference') === topic)
    if (args[0] === 'list') return tests.map((item) => `- ${item.id}: ${item.title}`).join('\n') || '暂时没有题目。'
    const known = args.length === 1 ? tests.find((item) => item.id === args[0]) : null
    const test = known ?? (await engine.generateTest({
      topic,
      signal: options.signal,
      context: typeof options.contextForTest === 'function' ? options.contextForTest(args.join(' ')) : args.join(' '),
    })).test
    if (!test) throw new Error('模型没有生成小测试，请重试。')
    return renderTest(test)
  }
  if (verb === 'answer') {
    const [testId, optionId] = args
    if (!testId || !optionId) throw new Error('用法：/attune answer <题目ID> <选项ID>')
    const result = await engine.answer({ testId, optionId, submissionId: randomUUID() })
    if (!result.proposal) return '这次选择已记录。当前没有新的候选规律，试试另一道题。'
    if (result.proposal.suggestedPersonaIds !== undefined) {
      const proposal = result.proposal
      const { personas = [], settings } = await engine.getState()
      const wanted = proposal.suggestedPersonaIds
      const selected = wanted.map((id) => personas.find((persona) => persona.id === id)?.name ?? '通用偏好').join('、')
      const conflicts = proposal.existingRules?.filter((rule) => rule.personaIds.some((id) => wanted.includes(id))) ?? []
      const useSuggested = settings?.personaAutomation?.route !== false && wanted.length > 0 && conflicts.length === 0
      const confirm = `/attune remember ${proposal.id}` + (useSuggested ? '' :
        ` ${wanted.join(',') || '<人格ID列表>'}${conflicts.length ? ` ${conflicts.map((rule) => rule.id).join(',')}` : ''}`)
      return [
        `候选偏好：${proposal.text}${evidenceLine(proposal.evidence)}`,
        `建议记给：${selected || '由你选择'}`,
        ...conflicts.map((rule) => `可能更新的偏好：${rule.text}`),
        `确认：${confirm}`, '查看所有人格：/attune personas',
        `不采纳：/attune reject ${proposal.id}`,
      ].join('\n')
    }
    return `我学到一条候选偏好：${result.proposal.text}${evidenceLine(result.proposal.evidence)}\n候选ID：${result.proposal.id}\n确认：/attune remember ${result.proposal.id}\n不采纳：/attune reject ${result.proposal.id}`
  }
  if (verb === 'remember' || verb === 'reject') {
    const proposalId = args[0]
    if (!proposalId) throw new Error(`用法：/attune ${verb} <候选ID>`)
    const result = await engine.decide({
      proposalId, action: verb === 'remember' ? 'remember' : 'reject',
      ...(verb === 'remember' && args[1] ? {
        personaIds: args[1].split(/[,，]/u), replaceRuleIds: args[2]?.split(/[,，]/u),
      } : {}),
    })
    return verb === 'remember' ? `已经记住：${result.rule?.text ?? proposalId}` : '已放弃这条候选偏好。'
  }
  if (verb === 'correct') {
    const ruleId = args.shift()
    const text = args.join(' ').trim()
    if (!ruleId || !text) throw new Error('用法：/attune correct <规则ID> <新文字>')
    const result = await engine.mutateRule({ ruleId, action: 'edit', text })
    return `已改成：${result.rule?.text ?? text}`
  }
  if (verb === 'delete') {
    const ruleId = args[0]
    if (!ruleId) throw new Error('用法：/attune delete <规则ID> [forget]')
    await engine.mutateRule({ ruleId, action: 'delete', forgetEvidence: args[1] === 'forget' })
    return args[1] === 'forget' ? '已删除规则和来源证据。' : '已删除规则。'
  }
  if (verb === 'export') {
    const [format, ...fields] = args
    const fieldsNeeded = format === 'agents' ? 1 : format === 'skill' ? 3 : 0
    if (!fieldsNeeded || fields.length !== fieldsNeeded) {
      throw new Error('用法：/attune export agents <规则ID列表> 或 /attune export skill <人格ID> <技能目录名> <规则ID列表>。多个规则 ID 用逗号分开。')
    }
    const result = createPreferenceExport(await engine.getState(), {
      format, ruleIds: fields.at(-1).split(','),
      ...(format === 'skill' ? { personaId: fields[0], skillName: fields[1] } : {}),
    })
    return result.markdown
  }
  if (verb === 'list') {
    const state = await engine.getState()
    const labels = (ids) => (ids ?? []).map((id) =>
      state.personas?.find((persona) => persona.id === id)?.name ?? (id === 'general' ? '通用偏好' : id)).join('、')
    const rules = state.rules?.length
      ? state.rules.map((rule) => `- ${rule.id} [${rule.topic === 'tone' ? '提问方式' : labels(rule.personaIds ?? ['general'])}]：${rule.text}${evidenceLine(rule.evidence)}`).join('\n')
      : '（还没有确认的偏好）'
    const proposals = state.proposals?.length
      ? state.proposals.map((item) => `- ${item.id}${item.topic === 'tone' ? ' [提问方式]' : ''}: ${item.text}${evidenceLine(item.evidence)}`).join('\n')
      : '（没有待确认的候选）'
    return `已确认：\n${rules}\n待确认：\n${proposals}`
  }
  if (verb === 'on' || verb === 'off') {
    await engine.setInvitations({ enabled: verb === 'on' })
    return verb === 'on' ? '已开启偶尔邀请。' : '已关闭偶尔邀请；仍可随时用 /attune test。'
  }
  throw new Error('未知操作。用 /attune 查看可用命令。')
}

export function registerCommand(ctx, engine) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['commands'], (owner) => {
    if (typeof owner.commands?.register !== 'function') return
    owner.effect(() => owner.commands.register({
      name: 'attune',
      description: '玩一题默契小实验，查看、纠正或导出偏好',
      input: { hint: 'test | quiz | excerpt | tone | answer | remember | reject | list | export | correct | delete | personas | persona-auto | persona-review | scope | on | off' },
      handler: async (invocation) => {
        try {
          return {
            kind: 'success',
            text: await executeAttuneCommand(engine, invocation.rawInput, {
              signal: invocation.signal,
              contextForTest: (hint) => getSituation(owner, { commandContext: invocation, userHint: hint }),
            }),
          }
        } catch (error) {
          return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
        }
      },
    }))
  })
}

export function registerPrompt(ctx, engine, options) {
  if (typeof ctx.inject !== 'function') return
  registerPersonaPrompt(ctx, engine, options)
}

export function apply(ctx, config = {}) {
  if (config.enabled === false) return
  const filePath = statePath(config)
  const generatorRoute = () => resolveModelRoute(ctx, {
    provider: config.generatorProvider, model: config.generatorModel,
  })
  const engine = createAttuneEngine({
    filePath,
    recommendPersonas: (request) => suggestPersonaPlan({ ...request, llm: ctx.get?.('llm'), route: generatorRoute() }),
    generateQuestion: (request) => generateQuestion({
      ...request,
      llm: ctx.get?.('llm'),
      route: generatorRoute(),
    }),
  })
  registerApi(ctx, engine)
  const updater = createPluginUpdater(() => ctx.get?.('pluginManager'))
  registerUpdateApi(ctx, updater, bodyOf)
  const appearance = createAppearanceStore({ filePath: join(dirname(filePath), 'appearance.json') })
  const refreshDesktopAppearance = registerDesktopPet(ctx, {
    dataDir: dirname(filePath), bodyOf, updater, defaultProvider: () => resolveModelRoute(ctx)?.provider,
  })
  registerAppearanceApi(ctx, appearance, refreshDesktopAppearance)
  registerCommand(ctx, engine)
  registerPrompt(ctx, engine, {
    classify: ({ agent, modelSelection, ...request }) => {
      const header = agent.session?.requestHeader?.()
      const route = [modelSelection, header?.config ?? header, agent.options].find((item) => item?.provider && item?.model)
        ?? resolveModelRoute(ctx)
      return classifyPersona({ ...request, route, llm: ctx.get?.('llm') })
    },
  })
  registerDshGo(ctx, engine)
}
