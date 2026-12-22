import { randomUUID } from 'node:crypto'
import { GENERAL, PERSONA_AUTOMATIONS } from './personas.js'
import { createQuizSessions } from './quiz-session.js'

// DSH Go executes this adapter in the DSH Host. Its Android app receives only
// a bounded JSON view; it never executes plugin JavaScript.
const PANEL_ID = 'attune'
// Keep the combined native form within DSH Go's 4 KiB UTF-8 input budget.
const NATIVE_EXCERPT_CHARS = 750
const NATIVE_FEEDBACK_CHARS = 160
const TEXT = {
  zh: {
    title: '大肥鱼的默契小屋',
    hint: '闲下来，陪大肥鱼玩一道小题吧。选完再决定要不要记住。',
    hello: '🐳 今天想让我多了解你一点吗？',
    thinking: '🐳 容我想一道新题……',
    reviewing: '🐳 我这样理解你，对吗？',
    ready: '🐳 小题送到，选你更喜欢的就好。',
    tone: '教我怎么问',
    toneHint: '称呼、语气、邀请方式，都可以慢慢教给我。',
    toneContext: '想调整哪种问法？（可选）',
    toneContextHint: '例如：喜欢俏皮一点，但少用叠词',
    toneLabel: '提问方式',
    preferenceLabel: '相处偏好',
    noQuestion: '还没有题目。可以写下当前情境，再点「生成一题」。',
    generate: '生成一题',
    generating: '正在出题',
    generated: '新题来了。',
    context: '当前情境（可选）',
    contextHint: '例如：我想先聊想法，再讨论具体方案',
    excerpt: '粘贴要回顾的片段',
    feedback: '哪里不太顺？（选填）',
    fromExcerpt: '根据选段出题',
    quiz: 'GitHub 测试',
    quizSource: '公开仓库或测试源链接',
    quizOpen: '导入测试',
    quizLoading: '正在读取测试源',
    quizReady: '测试已导入。',
    quizHint: '答案仅在宿主内存中计分，30 分钟未作答会过期。不会提交给模型或写入偏好。',
    quizPaste: '请在命令后粘贴 GitHub 链接。',
    quizBack: '上一题',
    quizClear: '清除本次进度',
    quizScore: '得分',
    quizReflection: '换位思考',
    excerptHint: '复制一段对话或工作内容再贴到这里。出题时会把选段和补充发给 DSH 配置的模型。',
    missingExcerpt: '请先粘贴一段对话或工作内容。',
    general: '通用偏好',
    choosePersonas: '请选择人格，再点下方确认。',
    autoScope: '已按情景选好人格，也可以调整。',
    personaAutomation: '人格自动管理（点一项切换）',
    automationLabels: { create: '自动增加人格', retire: '自动退役重复人格', route: '自动分配偏好' },
    resumePersona: '恢复人格',
    rememberScopes: '记给选中的人格',
    rememberReplace: '确认更新所选人格的同类偏好',
    scopeConflict: '已有偏好',
    busy: '上一题还在生成，请稍等。',
    pending: '待你确认的习惯',
    source: '选择依据',
    noPending: '还没有待确认的习惯。',
    rules: '已记住的习惯（点一条可改或删除）',
    empty: '还没有已记住的习惯。',
    next: '换一题',
    remember: '记住这个',
    reject: '理解错了',
    questionDone: '已记录选择，请查看待确认的习惯。',
    saved: '已记住。',
    rejected: '已放弃这条推断。',
    noProposal: '先回答一道小题。',
    noAnswer: '选项已变化，请刷新面板。',
    reviewFirst: '请先确认或放弃上一条候选习惯。',
    editHint: '修正命令已放进输入框，请写上正确说法后发送。',
    deleteHint: '删除命令已放进输入框，发送后才会删除。',
    failed: '暂时读不到偏好，请稍后再试。',
  },
  en: {
    title: 'Attune · Little whale nook',
    hint: 'Have a quiet moment? Try a little question, then decide what to remember.',
    hello: '🐳 Shall we get to know each other a little better?',
    thinking: '🐳 Thinking up a fresh little question…',
    reviewing: '🐳 Did I understand you correctly?',
    ready: '🐳 Your little question is ready. Pick what feels right.',
    tone: 'Teach me how to ask',
    toneHint: 'Teach me your preferred tone, address, and invitations.',
    toneContext: 'Which wording should change? (optional)',
    toneContextHint: 'For example: playful, with fewer pet names',
    toneLabel: 'Question style',
    preferenceLabel: 'Working preferences',
    noQuestion: 'No question yet. Add a situation and tap Generate.',
    generate: 'Generate',
    generating: 'Generating',
    generated: 'New question ready.',
    context: 'Current situation (optional)',
    contextHint: 'For example: explore an idea before discussing a plan',
    excerpt: 'Paste the excerpt to review',
    feedback: 'What felt off? (optional)',
    fromExcerpt: 'Make a quiz from the excerpt',
    quiz: 'GitHub quiz',
    quizSource: 'Public repo or quiz URL',
    quizOpen: 'Import quiz',
    quizLoading: 'Loading quiz',
    quizReady: 'Quiz imported.',
    quizHint: 'Scored in host memory. Answers expire after 30 minutes of inactivity and never go to the model or preferences.',
    quizPaste: 'Paste the GitHub URL after the command.',
    quizBack: 'Previous question',
    quizClear: 'Clear this quiz',
    quizScore: 'Score',
    quizReflection: 'Reflection',
    excerptHint: 'Copy part of a conversation or work item. Generating sends it and your notes to the model configured in DSH.',
    missingExcerpt: 'Paste part of a conversation or work item first.',
    general: 'General preferences',
    choosePersonas: 'Select personas, then confirm below.',
    autoScope: 'Personas were suggested for this situation. You can adjust them.',
    personaAutomation: 'Persona automation (tap to toggle)',
    automationLabels: { create: 'Automatically add personas', retire: 'Automatically retire duplicates', route: 'Automatically assign preferences' },
    resumePersona: 'Restore persona',
    rememberScopes: 'Remember for selected personas',
    rememberReplace: 'Confirm updates for the selected personas',
    scopeConflict: 'Existing preference',
    busy: 'A question is still being generated.',
    pending: 'Awaiting your confirmation',
    source: 'From your choice',
    noPending: 'No preference awaiting confirmation.',
    rules: 'Remembered preferences (tap to edit or delete)',
    empty: 'No remembered preferences yet.',
    next: 'Another test',
    remember: 'Remember',
    reject: 'Not right',
    questionDone: 'Choice saved. Review the suggested preference.',
    saved: 'Remembered.',
    rejected: 'Suggestion discarded.',
    noProposal: 'Answer a question first.',
    noAnswer: 'The choices changed. Refresh this panel.',
    reviewFirst: 'Confirm or dismiss the previous suggestion first.',
    editHint: 'Edit command inserted. Add the right wording and send it.',
    deleteHint: 'Delete command inserted. Send it to confirm deletion.',
    failed: 'Preferences are temporarily unavailable. Try again.',
  },
}

function words(locale) {
  return locale?.startsWith('en') ? TEXT.en : TEXT.zh
}

function keyOf(scope) {
  return typeof scope?.sessionId === 'string' ? scope.sessionId : ''
}

function array(value) {
  return Array.isArray(value) ? value : []
}

function activeProposal(state) {
  return array(state?.proposals).find((proposal) => proposal?.status === 'pending') ?? null
}

function quizData(page, t) {
  if (!page) return { quizHeading: t.quizHint, quizText: '', quizOptions: [], quizMore: [], quizRows: [] }
  const { id, source, index, question, result, score, reflection } = page
  const heading = [source.title, (!index || result) && source.author, !index && source.description]
  const lines = []
  if (question) {
    lines.push([`${index + 1}/${source.questions.length}`, question.group].filter(Boolean).join(' · '), question.text)
  } else {
    lines.push(`${result.name} · ${t.quizScore} ${score}`, result.description)
    if (reflection) lines.push(t.quizReflection + ' · ' + reflection)
  }
  const options = (question?.options ?? []).map(({ label }, i) => {
    // Native limits are 80/200 UTF-16 units. Keep a surrogate pair together.
    const first = label.slice(0, 80).replace(/[\uD800-\uDBFF]$/u, '')
    return { label: first, description: label.slice(first.length) || undefined, value: id + ':' + (i + 1) }
  })
  const row = (title, action) => ({ title, action: { id: 'quiz-move', args: { value: id + ':' + action } } })
  return {
    quizHeading: heading.filter(Boolean).join('\n'), quizText: lines.filter(Boolean).join('\n'),
    // DSH Go accepts up to eight options per block. Sources may have ten.
    quizOptions: options.slice(0, 8), quizMore: options.slice(8),
    quizRows: [...(index ? [row(t.quizBack, 'back')] : []), row(t.quizClear, 'clear')],
  }
}

function view(locale, caps = {}) {
  const t = words(locale)
  const bound = (path) => ({ $: `data.${path}` })
  const contextInput = caps.components?.includes('form') && caps.components?.includes('textField')
  const quiz = contextInput ? [
    { type: 'form', submit: 'quiz-open', submitLabel: t.quizOpen, children: [
      { type: 'textField', label: t.quizSource, placeholder: 'owner/repo', required: true,
        bind: 'data.form.quizSource', maxLength: 2000 },
    ] },
    { type: 'text', text: bound('quizHeading') },
    { type: 'text', text: bound('quizText') },
    { type: 'options', id: 'quiz-move', options: bound('quizOptions') },
    { type: 'options', id: 'quiz-move', options: bound('quizMore') },
    { type: 'list', items: bound('quizRows') },
  ] : [{ type: 'actions', items: [{ label: t.quiz, action: 'quiz-command', icon: 'link' }] }]
  const generator = contextInput
    ? { type: 'form', submit: 'generate', submitLabel: t.generate, children: [
        { type: 'textField', label: t.context, placeholder: t.contextHint,
          bind: 'data.form.context', maxLength: 200 },
      ] }
    : { type: 'actions', items: [{ label: t.generate, action: 'generate', icon: 'puzzle', style: 'primary' }] }
  const toneGenerator = contextInput
    ? { type: 'form', submit: 'generate-tone', submitLabel: t.tone, children: [
        { type: 'textField', label: t.toneContext, placeholder: t.toneContextHint,
          bind: 'data.form.toneContext', maxLength: 200 },
      ] }
    : { type: 'actions', items: [{ label: t.tone, action: 'generate-tone', icon: 'puzzle' }] }
  return {
    v: contextInput ? 2 : 1,
    type: 'stack',
    title: t.title,
    children: [
      { type: 'callout', text: bound('companion'), tone: 'info' },
      { type: 'text', text: t.hint },
      generator,
      ...(contextInput ? [
        { type: 'text', text: t.excerptHint },
        { type: 'form', submit: 'generate-excerpt', submitLabel: t.fromExcerpt, children: [
          { type: 'textField', label: t.excerpt, bind: 'data.form.excerpt', required: true,
            multiline: true, maxLength: NATIVE_EXCERPT_CHARS },
          { type: 'textField', label: t.feedback, bind: 'data.form.excerptFeedback', maxLength: NATIVE_FEEDBACK_CHARS },
        ] },
      ] : []),
      { type: 'text', text: t.toneHint },
      toneGenerator,
      { type: 'text', text: bound('question') },
      { type: 'options', id: 'choose', options: bound('options') },
      { type: 'callout', text: t.pending, tone: 'info' },
      { type: 'text', text: bound('proposal') },
      { type: 'list', items: bound('personaRows') },
      { type: 'actions', items: [
        { label: t.remember, action: 'remember', icon: 'check', style: 'primary' },
        { label: t.reject, action: 'reject', icon: 'remove' },
      ] },
      ...(contextInput && caps.components.includes('collapsible')
        ? [{ type: 'collapsible', label: t.quiz, children: quiz }] : quiz),
      { type: 'callout', text: t.rules, tone: 'good' },
      { type: 'list', items: bound('ruleRows') },
      { type: 'list', items: bound('automationRows') },
    ],
  }
}

/**
 * Register the optional DSH Go native panel. The caller also registers
 * standard DSH slash commands, which cover DSH Go's SSH and relay modes.
 * This bridge is deliberately optional: the same package runs on ordinary
 * DSH Web, Desktop, DSHA, Whaleness, and headless hosts without it.
 */
export function registerDshGo(ctx, engine) {
  if (typeof ctx?.inject !== 'function') return
  ctx.inject(['dshGo'], (owner) => {
    const bridge = owner?.dshGo
    if (typeof bridge?.panel !== 'function') return
    const indices = new Map()
    const errors = new Map()
    const busy = new Set()
    const subscriptions = new Set()
    const assignments = new Map()
    const quizzes = createQuizSessions()
    const loading = new Set()

    const choicesFor = (state, locale) => [
      { id: GENERAL, name: words(locale).general },
      ...array(state.personas).filter((persona) => !persona.paused),
    ]
    const scopeSelection = (scope, state, proposal, choices) => {
      const draft = assignments.get(keyOf(scope))
      const manual = draft?.proposalId === proposal.id
      const automatic = !manual && state.settings?.personaAutomation?.route !== false
      const base = manual ? draft.ids : automatic ? proposal.suggestedPersonaIds : []
      const selected = array(base).filter((id) => choices.some((choice) => choice.id === id))
      return { selected, automatic }
    }
    const conflictsFor = (proposal, selected) => array(proposal.existingRules).filter((rule) =>
      rule.personaIds.some((id) => selected.includes(id)))

    const current = (scope) => {
      const tests = array(engine.listTests())
      if (tests.length === 0) return null
      return tests[(indices.get(keyOf(scope)) ?? tests.length - 1) % tests.length]
    }
    const dataFor = async (scope, locale) => {
      const t = words(locale)
      const state = await engine.getState()
      const test = current(scope)
      const proposal = activeProposal(state)
      const choices = choicesFor(state, locale)
      const scoped = proposal?.suggestedPersonaIds !== undefined
      const { selected, automatic } = scoped ? scopeSelection(scope, state, proposal, choices) : { selected: [] }
      const conflicts = scoped ? conflictsFor(proposal, selected) : []
      const personaRows = scoped ? choices.map((persona) => {
        const conflict = conflicts.find((rule) => rule.personaIds.includes(persona.id))
        return {
          title: `${selected.includes(persona.id) ? '✓' : '○'} ${persona.name}`,
          subtitle: conflict ? `${t.scopeConflict}：${conflict.text.slice(0, 160)}` : persona.when?.slice(0, 100),
          action: { id: 'select-persona', args: { proposalId: proposal.id, personaId: persona.id } },
        }
      }) : []
      if (selected.length) personaRows.push({
        title: conflicts.length ? t.rememberReplace : t.rememberScopes,
        action: { id: 'remember-scoped', args: {
          proposalId: proposal.id, ...(automatic ? { expectedPersonaIds: selected } : { personaIds: selected }),
          replaceRuleIds: conflicts.map((rule) => rule.id),
        } },
      })
      const error = errors.get(keyOf(scope))
      const rules = array(state?.rules).slice(0, 20)
      const ruleRows = rules.flatMap((rule) => [
        {
          title: `✏ ${String(rule.text ?? '').slice(0, 110)}`,
          subtitle: `${rule.topic === 'tone' ? t.toneLabel : t.preferenceLabel} · ${t.source}：${String(array(rule.evidence)[0] ?? '').slice(0, 140)}`,
          action: { id: 'edit-rule', args: { ruleId: rule.id } },
        },
        {
          title: `🗑 ${String(rule.text ?? '').slice(0, 80)}`,
          subtitle: `${rule.topic === 'tone' ? t.toneLabel : t.preferenceLabel} · ${t.source}：${String(array(rule.evidence)[0] ?? '').slice(0, 140)}`,
          action: { id: 'delete-rule', args: { ruleId: rule.id } },
        },
      ])
      if (ruleRows.length === 0) ruleRows.push({ title: t.empty })
      const settings = state?.settings?.personaAutomation
      const automationRows = settings ? [
        { title: t.personaAutomation },
        ...PERSONA_AUTOMATIONS.map((feature) => ({
          title: `${settings[feature] ? '✓' : '○'} ${t.automationLabels[feature]}`,
          action: { id: 'toggle-automation', args: { feature, enabled: !settings[feature] } },
        })),
        ...array(state.personas).filter((persona) => persona.paused && persona.retiredReason).map((persona) => ({
          title: `${t.resumePersona} · ${persona.name}`, subtitle: persona.retiredReason,
          action: { id: 'resume-persona', args: { personaId: persona.id } },
        })),
      ] : []
      return {
        form: { context: '', toneContext: '', quizSource: '' },
        ...quizData(quizzes.get(keyOf(scope)), t),
        companion: busy.has(keyOf(scope)) ? t.thinking : proposal ? t.reviewing : test ? t.ready : t.hello,
        question: error
          ? `${error}${test ? `\n${test.title ?? ''}\n${test.prompt ?? ''}` : ''}`
          : test ? `${test.topic === 'tone' ? `${t.toneLabel} · ` : ''}${test.title ?? ''}\n${test.prompt ?? ''}` : t.noQuestion,
        options: (busy.has(keyOf(scope)) ? [] : array(test?.options)).slice(0, 8).map((option) => ({
          label: String(option.label ?? option.id ?? '').slice(0, 200),
          description: option.detail ? String(option.detail).slice(0, 200) : undefined,
          value: String(option.id),
        })),
        proposal: proposal
          ? [
            `${proposal.topic === 'tone' ? `${t.toneLabel} · ` : ''}${String(proposal.text ?? '').slice(0, 280)}`,
            `${t.source}：${String(proposal.evidence ?? '').slice(0, 180)}`,
            ...(scoped ? [automatic && selected.length ? t.autoScope : t.choosePersonas] : []),
          ].join('\n')
          : t.noPending,
        personaRows,
        ruleRows,
        automationRows,
      }
    }

    const broadcast = async (key) => {
      await Promise.allSettled([...subscriptions].map(async ({ scope, emit, locale }) => {
        if (key !== undefined && key !== keyOf(scope)) return
        emit(await dataFor(scope, locale))
      }))
    }
    const generate = (scope, event, mode = 'preference') => {
      const t = words(event?.locale)
      const key = keyOf(scope)
      if (busy.has(key)) return { toast: t.busy }
      if (typeof engine.generateTest !== 'function') return { toast: t.failed }
      const values = event?.value?.values
      const topic = mode === 'tone' ? 'tone' : 'preference'
      const raw = values?.[topic === 'tone' ? 'data.form.toneContext' : 'data.form.context']
      const context = typeof raw === 'string' ? raw.trim().slice(0, 200) : ''
      const excerpt = values?.['data.form.excerpt']
      if (mode === 'excerpt' && (typeof excerpt !== 'string' || !excerpt.trim())) return { toast: t.missingExcerpt }
      const request = mode === 'excerpt'
        ? { review: { excerpt, feedback: values?.['data.form.excerptFeedback'] } }
        : { context, topic }
      busy.add(key)
      return {
        pending: { label: t.generating, timeoutMs: 60_000 },
        result: async (signal) => {
          try {
            if (signal?.aborted) return undefined
            if (activeProposal(await engine.getState())) return { toast: t.reviewFirst }
            await broadcast()
            const result = await engine.generateTest({ ...request, signal })
            if (signal?.aborted) return undefined
            const tests = array(engine.listTests())
            const index = tests.findIndex((test) => test.id === result?.test?.id)
            if (index >= 0) indices.set(key, index)
            errors.delete(key)
            return { toast: t.generated }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            errors.set(key, message.slice(0, 200))
            return { toast: message.slice(0, 40) || t.failed }
          } finally {
            busy.delete(key)
            await broadcast()
          }
        },
      }
    }
    bridge.panel(PANEL_ID, {
      view: (_scope, caps) => view(caps?.locale, caps),
      data: (scope, emit, caps) => {
        const sub = { scope, emit, locale: caps?.locale }
        subscriptions.add(sub)
        void dataFor(scope, caps?.locale).then(emit).catch(() => emit({
          question: words(caps?.locale).failed,
          companion: words(caps?.locale).hello,
          form: { context: '', toneContext: '' },
          options: [],
          proposal: words(caps?.locale).noPending,
          personaRows: [],
          ruleRows: [],
          automationRows: [],
        }))
        return () => subscriptions.delete(sub)
      },
      actions: {
        'quiz-command': (_scope, event) => [
          { insert: '/attune quiz ' }, { toast: words(event?.locale).quizPaste },
        ],
        'quiz-open': (scope, event) => {
          const key = keyOf(scope)
          const t = words(event?.locale)
          const url = event?.value?.values?.['data.form.quizSource']
          if (loading.has(key)) return { toast: t.quizLoading }
          return {
            pending: { label: t.quizLoading, timeoutMs: 20_000 },
            result: async (signal) => {
              if (loading.has(key)) return { toast: t.quizLoading }
              loading.add(key)
              try {
                await quizzes.open(url, signal, key)
                await broadcast(key)
                return { toast: t.quizReady }
              } catch (error) {
                if (!signal?.aborted) return { toast: String(error.message).slice(0, 40) }
              } finally {
                loading.delete(key)
              }
            },
          }
        },
        'quiz-move': async (scope, event) => {
          const key = keyOf(scope)
          const t = words(event?.locale)
          if (loading.has(key)) return { toast: t.quizLoading }
          const [id, action, extra] = String(event?.value?.value).split(':')
          if (!action || extra !== undefined) return { toast: t.noAnswer }
          try {
            quizzes.move(id, action, key)
          } catch {
            return { toast: t.noAnswer }
          } finally {
            await broadcast(key)
          }
        },
        generate: (scope, event) => generate(scope, event),
        'generate-tone': (scope, event) => generate(scope, event, 'tone'),
        'generate-excerpt': (scope, event) => generate(scope, event, 'excerpt'),
        choose: async (scope, event) => {
          const test = current(scope)
          const optionId = event?.value?.value
          const t = words(event?.locale)
          if (busy.has(keyOf(scope))) return { toast: t.busy }
          if (!test || !array(test.options).some((option) => option.id === optionId)) {
            return { toast: t.noAnswer }
          }
          if (activeProposal(await engine.getState())) return { toast: t.reviewFirst }
          await engine.answer({ testId: test.id, optionId, submissionId: randomUUID() })
          await broadcast()
          return { toast: t.questionDone }
        },
        remember: async (scope, event) => {
          const t = words(event?.locale)
          const state = await engine.getState()
          const proposal = activeProposal(state)
          if (!proposal) return { toast: t.noProposal }
          const body = { proposalId: proposal.id, action: 'remember', scope: 'global' }
          if (proposal.suggestedPersonaIds !== undefined) {
            const { selected, automatic } = scopeSelection(scope, state, proposal, choicesFor(state, event?.locale))
            if (!selected.length) return { toast: t.choosePersonas }
            if (conflictsFor(proposal, selected).length) return { toast: t.rememberReplace }
            if (automatic) body.expectedPersonaIds = selected
            else body.personaIds = selected
          }
          try {
            await engine.decide(body)
          } catch (error) {
            await broadcast()
            return { toast: String(error?.message ?? t.failed).slice(0, 40) }
          }
          assignments.delete(keyOf(scope))
          await broadcast()
          return { toast: t.saved }
        },
        'select-persona': async (scope, event) => {
          const t = words(event?.locale)
          const state = await engine.getState()
          const proposal = activeProposal(state)
          const { proposalId, personaId } = event?.value ?? {}
          if (!proposal || proposal.suggestedPersonaIds === undefined || proposal.id !== proposalId) return { toast: t.noProposal }
          const choices = choicesFor(state, event?.locale)
          if (!choices.some((choice) => choice.id === personaId)) return { toast: t.choosePersonas }
          const { selected } = scopeSelection(scope, state, proposal, choices)
          const ids = selected.includes(personaId) ? selected.filter((id) => id !== personaId)
            : personaId === GENERAL ? [GENERAL] : [...selected.filter((id) => id !== GENERAL), personaId]
          assignments.set(keyOf(scope), { proposalId, ids })
          if (assignments.size > 32) assignments.delete(assignments.keys().next().value)
          await broadcast()
        },
        'remember-scoped': async (scope, event) => {
          const t = words(event?.locale)
          const { proposalId, personaIds, expectedPersonaIds, replaceRuleIds } = event?.value ?? {}
          const proposal = activeProposal(await engine.getState())
          if (!proposal || proposal.id !== proposalId || proposal.suggestedPersonaIds === undefined) return { toast: t.noProposal }
          try {
            await engine.decide({ proposalId, action: 'remember', personaIds, replaceRuleIds,
              ...(expectedPersonaIds !== undefined ? { expectedPersonaIds } : {}) })
          } catch (error) {
            await broadcast()
            return { toast: String(error?.message ?? t.failed).slice(0, 40) }
          }
          assignments.delete(keyOf(scope))
          await broadcast()
          return { toast: t.saved }
        },
        'toggle-automation': async (_scope, event) => {
          const { feature, enabled } = event?.value ?? {}
          await engine.setPersonaAutomation({ feature, enabled })
          await broadcast()
        },
        'resume-persona': async (_scope, event) => {
          const { personaId } = event?.value ?? {}
          await engine.mutatePersona({ action: 'resume', personaId })
          await broadcast()
        },
        reject: async (_scope, event) => {
          const t = words(event?.locale)
          const proposal = activeProposal(await engine.getState())
          if (!proposal) return { toast: t.noProposal }
          await engine.decide({ proposalId: proposal.id, action: 'reject' })
          assignments.delete(keyOf(_scope))
          await broadcast()
          return { toast: t.rejected }
        },
        'edit-rule': (_scope, event) => {
          const ruleId = String(event?.value?.ruleId ?? '')
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(ruleId)) return { toast: words(event?.locale).failed }
          return [
            { insert: `/attune correct ${ruleId} ` },
            { toast: words(event?.locale).editHint },
          ]
        },
        'delete-rule': (_scope, event) => {
          const ruleId = String(event?.value?.ruleId ?? '')
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(ruleId)) return { toast: words(event?.locale).failed }
          return [
            { insert: `/attune delete ${ruleId}` },
            { toast: words(event?.locale).deleteHint },
          ]
        },
      },
    })
  })
}

export const __dshGoInternals = { activeProposal, view, words }
