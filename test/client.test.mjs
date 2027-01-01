import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')

function mount(baseURI, invitationsEnabled = false) {
  let client
  const registered = new Map()
  const requested = []
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => [initial, () => {}],
    useEffect: (effect) => { effect() },
    useRef: (value) => ({ current: value }),
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: ({ factory }) => { client = factory((id) => {
      assert.equal(id, 'react')
      return React
    }) } } },
    document: { baseURI },
    URL,
    queueMicrotask,
    setTimeout,
    fetch: async (url) => {
      requested.push(String(url))
      return { ok: true, json: async () => url.endsWith('/tests')
        ? [{ id: 'answer-order', title: 'Answer order', options: [] }]
        : url.endsWith('/invite')
          ? { test: { id: 'answer-order' } }
          : { rules: [], proposals: [], settings: { invitationsEnabled } } }
    },
  }
  runInNewContext(source, sandbox, { filename: 'client.js' })
  client.apply({
    effect: (register) => register(),
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: { inject: (_name, register) => register(), register: (meta, render) => registered.set(meta.name, render) },
  })
  const entry = registered.get('sidebar.footer.action')({})
  const button = entry.type(entry.props)
  button.props.onClick()
  const overlay = registered.get('shell.overlay')({})
  overlay.type(overlay.props)
  return requested
}

test('Web client registers public slots and fetches under reverse-proxy mount', async () => {
  const requested = mount('https://example.test/ui/')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(requested, [
    'https://example.test/ui/api/attune/appearance',
    'https://example.test/ui/api/attune/state',
    'https://example.test/ui/api/attune/tests',
  ])
})

test('Desktop carrier fetches through its own authenticated origin', async () => {
  const requested = mount('dsh-app://app/')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(requested, [
    'dsh-app://app/api/attune/appearance',
    'dsh-app://app/api/attune/state',
    'dsh-app://app/api/attune/tests',
  ])
})

test('opted-in page checks one nonblocking recommendation on opening', async () => {
  const requested = mount('https://example.test/ui/', true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(requested, [
    'https://example.test/ui/api/attune/appearance',
    'https://example.test/ui/api/attune/state',
    'https://example.test/ui/api/attune/tests',
    'https://example.test/ui/api/attune/invite',
  ])
})

function mountInteractive({
  initialState, initialTests, generatedTest, openInitially = true, touch = false, selection = null,
  baseURI = 'https://example.test/ui/', desktop, exportPreview, update, quizSource, localStorage, documentRoot,
}) {
  let client
  const registered = new Map()
  const instances = new Map()
  const requested = []
  const documentListeners = new Map()
  let tests = initialTests
  let currentHooks = []
  let hookIndex = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (initial) => {
      const index = hookIndex++
      const hooks = currentHooks
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial
      return [hooks[index], (next) => { hooks[index] = typeof next === 'function' ? next(hooks[index]) : next }]
    },
    useEffect: (effect, dependencies) => {
      const index = hookIndex++
      const previous = currentHooks[index]
      if (dependencies && previous && dependencies.length === previous.dependencies?.length &&
          dependencies.every((item, i) => Object.is(item, previous.dependencies[i]))) return
      previous?.cleanup?.()
      currentHooks[index] = { dependencies, cleanup: effect() }
    },
    useRef: (value) => {
      const index = hookIndex++
      return currentHooks[index] ??= { current: value }
    },
  }
  runInNewContext(source, {
    window: {
      __ModuleLoader__: { load: ({ factory }) => { client = factory(() => React) } },
      location: new URL(baseURI), localStorage,
      matchMedia: () => ({ matches: touch }), innerWidth: 950, innerHeight: 700,
    },
    document: {
      baseURI,
      addEventListener: (name, callback) => documentListeners.set(name, callback),
      getSelection: () => selection,
      querySelectorAll: (selector) => documentRoot.querySelectorAll(selector),
    }, URL, queueMicrotask, AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      requested.push({ url: String(url), body: options?.body ? JSON.parse(options.body) : null })
      if (desktop && new URL(url).pathname.startsWith('/api/attune/desktop')) return desktop(new URL(url), options)
      if (exportPreview && url.endsWith('/export')) return Response.json(exportPreview)
      if (update && url.endsWith('/update')) return update(options)
      if (quizSource && url.endsWith('/quiz-source')) return quizSource(options)
      const result = url.endsWith('/tests') ? tests : url.endsWith('/generate') ? { test: generatedTest } : initialState
      if (url.endsWith('/generate')) tests = [...tests, generatedTest]
      return { ok: true, json: async () => result }
    },
  }, { filename: 'client.js' })
  client.apply({
    effect: (register) => register(),
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: { inject: (_name, register) => register(), register: (meta, render) => registered.set(meta.name, render) },
  })
  const render = (element, key) => {
    currentHooks = instances.get(key) ?? []
    instances.set(key, currentHooks)
    hookIndex = 0
    return element.type(element.props)
  }
  const find = (node, predicate) => {
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    for (const child of node.props?.children ?? []) {
      const result = find(child, predicate)
      if (result) return result
    }
    return null
  }
  const renderEntry = (props = {}) => render(registered.get('sidebar.footer.action')(props), 'entry')
  if (openInitially) renderEntry().props.onClick()
  const overlay = registered.get('shell.overlay')({})
  const renderWorkbench = () => render(overlay, 'overlay')
  renderWorkbench()
  const unmount = () => {
    for (const hooks of instances.values()) for (const hook of hooks) hook?.cleanup?.()
  }
  return { renderEntry, renderWorkbench, render, find, requested, documentListeners, unmount }
}

test('the collapsed DSH sidebar keeps a labelled icon that opens the same workbench', (t) => {
  const { renderEntry, unmount } = mountInteractive({ initialState: {}, initialTests: [], openInitially: false })
  t.after(unmount)
  const compact = renderEntry({ wide: false }).props
  assert.equal(compact.title, 'entry')
  assert.equal(compact['aria-label'], 'entry')
  assert.equal(compact.children[0], '🫧')
  compact.onClick()
  const expanded = renderEntry({ wide: true }).props
  assert.equal(expanded.children[0], 'entry')
  assert.equal(expanded['aria-expanded'], true)
})

test('imported quizzes are scored locally, editable and never silently teach a preference', async (t) => {
  const quiz = {
    title: 'Meeting feedback', url: 'https://github.com/example/meeting', author: 'Example',
    questions: [
      { text: 'What first?', options: [{ label: 'Good news', score: 1 }, { label: 'Difficult news', score: 0 }] },
      { text: 'Reverse roles?', reflection: true, options: [{ label: 'Yes', score: 0 }, { label: 'No', score: 0 }] },
    ],
    results: [{ max: 0, name: 'Direct' }, { max: 1, name: 'Warm' }],
  }
  const storage = new Map()
  const localStorage = { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) }
  const { renderWorkbench, render, find, requested, unmount } = mountInteractive({
    initialTests: [], initialState: { rules: [], proposals: [] }, localStorage,
    quizSource(options) {
      assert.equal(options.headers['x-attune-quiz'], '1')
      return Response.json(quiz)
    },
  })
  t.after(unmount)
  await new Promise((resolve) => setImmediate(resolve))
  const button = (node, label) => find(node, (el) => el.props?.children?.[0] === label && el.props.onClick)
  const panel = () => render(find(renderWorkbench(), (el) => el.type?.name === 'QuizLibrary'), 'library')
  const click = (label) => button(panel(), label).props.onClick()
  button(renderWorkbench(), 'sources').props.onClick()
  assert.equal(button(panel(), 'sourceImport').props.disabled, true)
  const external = find(panel(), (el) => el.type === 'a' && el.props.children[0] === 'sourceExternal')
  assert.equal(external.props.target, '_blank')
  assert.equal(external.props.rel, 'noopener noreferrer')
  assert.equal(external.props.onClick, undefined)
  assert.equal(requested.filter((r) => r.url.endsWith('/quiz-source')).length, 0)
  find(panel(), (el) => el.props?.id === 'at-quiz-source').props.onChange({ target: { value: quiz.url } })
  await click('sourceImport')
  assert.deepEqual(requested.at(-1).body, { url: quiz.url })
  const count = requested.length
  click('sourceAdd')
  click('sourceStart')
  click('Good news')
  click('sourceBack')
  assert.equal(button(panel(), 'Good news').props['aria-pressed'], true)
  click('Difficult news')
  click('Yes')
  assert.ok(find(panel(), (el) => el.type === 'h3' && el.props.children[0] === 'Direct'))
  click('1. What first?')
  click('Good news')
  assert.ok(find(panel(), (el) => el.type === 'h3' && el.props.children[0] === 'Warm'))
  assert.deepEqual(JSON.parse([...storage.values()][0]), [{ title: quiz.title, url: quiz.url }])
  click('sourceFollow')
  const preview = find(renderWorkbench(), (el) => el.props?.id === 'dsh-attune-excerpt').props.value
  assert.match(preview, /Meeting feedback.*Warm/)
  assert.doesNotMatch(preview, /Good news|Difficult news|Yes/)
  assert.equal(requested.length, count)
  button(renderWorkbench(), 'sources').props.onClick()
  click('sourceExit')
  click('sourceRemove')
  assert.equal([...storage.values()][0], '[]')
})

test('one click updates from the notebook and shows the version pending restart', async (t) => {
  let finish
  const pending = new Promise((resolve) => { finish = resolve })
  let sent
  const { renderWorkbench, render, find, requested, unmount } = mountInteractive({
    initialTests: [], initialState: { rules: [], proposals: [], personas: [], pluginVersion: '0.6.0' },
    update: (options) => { sent = options; return pending },
  })
  t.after(unmount)
  await new Promise((resolve) => setImmediate(resolve))
  find(renderWorkbench(), (node) => node.props?.role === 'tab' && node.props.children[0] === 'memory').props.onClick()
  const feature = find(renderWorkbench(), (node) => node.type?.name === 'PluginUpdate')
  const panel = () => render(feature, 'update')
  const button = () => find(panel(), (node) => node.props?.children?.[0] === 'updateInstall')
  assert.equal(button().props.disabled, false)
  assert.equal(requested.some(({ url }) => url.endsWith('/update')), false)
  const action = button().props.onClick()
  assert.equal(button().props.disabled, true)
  assert.equal(sent.headers['x-attune-update'], '1')
  assert.deepEqual(JSON.parse(sent.body), { action: 'install' })
  finish(Response.json({ current: '0.6.0', latest: '0.7.0', status: 'restart' }))
  await action
  assert.equal(find(panel(), (node) => node.props?.role === 'status').props.children[0], 'update_restart')
  assert.match(find(panel(), (node) => node.type === 'strong').props.children.join(''), /v0\.6\.0 → v0\.7\.0/)
  assert.equal(button().props.disabled, true)
})

test('the notebook exports only checked rules and invalidates a preview when the format changes', async (t) => {
  const rules = [
    { id: 'first', text: 'Start with the conclusion' },
    { id: 'second', text: 'Ask what could break', personaIds: ['review'] },
    { id: 'tone', topic: 'tone', text: 'A quiz reminder' },
  ]
  const exportPreview = { fileName: 'AGENTS.md', path: 'AGENTS.md', markdown: '- Start with the conclusion\n' }
  const { renderWorkbench, render, find, requested, unmount } = mountInteractive({
    initialTests: [], initialState: { rules, proposals: [], personas: [{ id: 'review', name: 'Code review' }] }, exportPreview,
  })
  t.after(unmount)
  await new Promise((resolve) => setImmediate(resolve))
  find(renderWorkbench(), (node) => node.props?.role === 'tab' && node.props.children[0] === 'memory').props.onClick()
  const feature = find(renderWorkbench(), (node) => node.props?.rules === rules && typeof node.type === 'function')
  const renderExport = () => render(feature, 'export')
  const button = () => find(renderExport(), (node) => node.props?.children?.[0] === 'exportPreview' && node.props?.onClick)
  assert.equal(button().props.disabled, true)
  find(renderExport(), (node) => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } })
  await button().props.onClick()
  assert.deepEqual(requested.find(({ url }) => url.endsWith('/export')).body.ruleIds, ['first'])
  assert.equal(find(renderExport(), (node) => node.type === 'textarea' && node.props.readOnly).props.value, exportPreview.markdown)
  find(renderExport(), (node) => node.type === 'select').props.onChange({ target: { value: 'skill' } })
  assert.equal(find(renderExport(), (node) => node.type === 'textarea' && node.props.readOnly), null)
  assert.equal(button().props.disabled, true)
})

test('enabled native pet reopens the quiz in the existing Desktop window', async (t) => {
  let notify
  const { renderWorkbench, find, requested, unmount } = mountInteractive({
    baseURI: 'dsh-app://app/', initialTests: [], initialState: { rules: [], proposals: [] },
    desktop: (url, options) => {
      if (url.pathname.endsWith('/visibility')) {
        assert.equal(options.headers['x-attune-desktop'], '1')
        assert.deepEqual(JSON.parse(options.body), { visible: true })
        return Response.json({ supported: true, mode: 'starting', revision: 1, quiz: 0 })
      }
      if (!url.search) return Response.json({ supported: true, mode: 'off', revision: 0, quiz: 0 })
      if (url.searchParams.get('after') === '0') return new Promise((resolve) => { notify = resolve })
      return new Promise((resolve) => options.signal.addEventListener('abort', resolve, { once: true }))
    },
  })
  t.after(unmount)
  await new Promise((resolve) => setImmediate(resolve))
  const open = renderWorkbench()
  await find(open, (node) => node.props?.children?.[0] === 'desktopPetShow').props.onClick()
  assert.ok(requested.some(({ url }) => url === 'dsh-app://app/api/attune/desktop/visibility'))
  find(open, (node) => node.props?.className === 'at-close').props.onClick()
  assert.equal(find(renderWorkbench(), (node) => node.props?.role === 'dialog'), null)
  assert.equal(find(renderWorkbench(), (node) => node.type === 'img'), null)
  notify(Response.json({ supported: true, mode: 'shown', revision: 3, quiz: 1 }))
  await new Promise((resolve) => setImmediate(resolve))
  const reopened = renderWorkbench()
  assert.ok(find(reopened, (node) => node.props?.role === 'dialog'))
  assert.ok(find(reopened, (node) => node.props?.role === 'tab' && node.props['aria-selected'] && node.props.children[0] === 'play'))
})

test('mouse drag, keyboard selection and touch reveal the independent quiz action before generating', async () => {
  for (const action of ['mouse-drag', 'keyboard', 'touch']) {
    const touch = action === 'touch'
    const original = '我想聊一个点子。\n助手马上开始列排期。'
    const surface = {}
    const target = { nodeType: 1, isConnected: true, closest: (selector) => selector.includes('data-chat-flow') ? surface : null }
    const rect = { left: 20, right: 160, top: 40, bottom: 70 }
    const selection = {
      isCollapsed: true, rangeCount: 1, toString: () => original, removeAllRanges() { this.isCollapsed = true },
      getRangeAt: () => ({ startContainer: target, endContainer: target, getClientRects: () => [rect] }),
    }
    const { renderWorkbench, find, requested, documentListeners } = mountInteractive({
      initialState: { rules: [], proposals: [], settings: { invitationsEnabled: true } },
      initialTests: [], generatedTest: { id: 'excerpt-1', dimension: 'ideas', title: '先聊什么', options: [] },
      openInitially: false, touch, selection,
    })
    const button = () => find(renderWorkbench(), (node) => node.props?.className === 'at-selection-action')
    assert.equal(documentListeners.has('contextmenu'), false)
    documentListeners.get('selectionchange')()
    assert.equal(button(), null)
    if (action === 'mouse-drag') documentListeners.get('pointerdown')({ target, button: 0, pointerType: 'mouse' })
    selection.isCollapsed = false
    documentListeners.get('selectionchange')()
    if (action === 'mouse-drag') {
      assert.equal(button(), null)
      documentListeners.get('pointerup')()
    }
    assert.equal(button().props.children[0], 'excerptAction')
    if (touch) assert.ok(button().props.style.bottom)
    else assert.equal(button().props.style.top, rect.bottom + 8)
    documentListeners.get('keydown')({ key: 'Escape' })
    assert.equal(button(), null)
    documentListeners.get('selectionchange')()
    button().props.onClick()
    renderWorkbench()
    await new Promise((resolve) => setImmediate(resolve))
    const draft = renderWorkbench()
    const input = find(draft, (node) => node.props?.id === 'dsh-attune-excerpt')
    assert.equal(input.props.value, original)
    assert.ok(!requested.some(({ url }) => url.endsWith('/generate') || url.endsWith('/invite')))
    input.props.onChange({ target: { value: '讨论点子时，助手马上开始列排期。' } })
    await new Promise((resolve) => setImmediate(resolve))
    const generate = find(renderWorkbench(), (node) => node.props?.children?.[0] === 'generate' && node.props.onClick)
    generate.props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
    const { groupId, ...review } = requested.find(({ url }) => url.endsWith('/generate')).body.review
    assert.match(groupId, /^[\w-]{12,96}$/)
    assert.deepEqual(review, { excerpt: '讨论点子时，助手马上开始列排期。', feedback: '', usedDimensions: [] })
    const next = find(renderWorkbench(), (node) => node.props?.children?.[0] === 'excerptNext' && node.props.onClick)
    assert.ok(next)
    next.props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(requested.filter(({ url }) => url.endsWith('/generate')).at(-1).body.review.usedDimensions, ['ideas'])
    assert.equal(requested.filter(({ url }) => url.endsWith('/generate')).at(-1).body.review.groupId, groupId)
  }
})

test('DSH 0.3 grouped selections keep the user prompt but omit reasoning and unrelated steps', async (t) => {
  const conversation = { getAttribute: () => 'session-1' }
  const flow = { closest: (selector) => selector === '[data-conversation-session]' ? conversation : null }
  const group = { ...flow }
  const makeRow = (kind, text, parent = flow) => {
    const row = {
      nodeType: 1, isConnected: true,
      getAttribute: (name) => name === 'data-chat-flow-kind' ? kind : null,
      closest(selector) {
        if (selector.startsWith('[data-chat-node-key]')) return row
        if (selector.startsWith('[data-chat-flow]')) return selector.includes(':not([data-step-process-content])') ? flow : parent
        return parent.closest(selector)
      },
      querySelectorAll: () => [
        { innerText: text, closest: row.closest },
        { innerText: 'private reasoning', closest: (selector) => selector.includes('[data-variant="think"]') ? row : row.closest(selector) },
      ],
    }
    return row
  }
  const selected = makeRow('assistant-step', '先做原型。', group)
  group.querySelectorAll = () => [makeRow('assistant-step', '中间步骤', group), selected]
  flow.querySelectorAll = () => [
    makeRow('user', '想聊一个点子。'), ...group.querySelectorAll(), makeRow('assistant-step', '后续回答'),
  ]
  const selection = {
    isCollapsed: false, rangeCount: 1, toString: () => '先做原型。', removeAllRanges() {},
    getRangeAt: () => ({ startContainer: selected, endContainer: selected }),
  }
  const { renderWorkbench, find, documentListeners, unmount } = mountInteractive({
    initialState: { rules: [], proposals: [] }, initialTests: [], selection, openInitially: false, touch: true,
  })
  t.after(unmount)
  documentListeners.get('selectionchange')()
  find(renderWorkbench(), (node) => node.props?.className === 'at-selection-action').props.onClick()
  renderWorkbench()
  await new Promise((resolve) => setImmediate(resolve))
  const context = find(renderWorkbench(), (node) => node.props?.id === 'dsh-attune-excerpt-conversation')
  assert.equal(context.props.value, 'excerptUser 想聊一个点子。\nexcerptAssistant 先做原型。')
})

function mountSelection(t, markup) {
  const { window } = new JSDOM(markup)
  t.after(() => window.close())
  const { document } = window
  // jsdom has no visual layout and therefore no innerText.
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', { get() { return this.textContent } })
  const selection = window.getSelection()
  const { renderWorkbench, find, documentListeners, unmount, requested } = mountInteractive({
    initialState: { rules: [], proposals: [] }, initialTests: [], openInitially: false,
    touch: true, selection, documentRoot: document,
  })
  t.after(unmount)
  const select = (from, to = from, start = 0, end) => {
    const range = document.createRange()
    const last = document.getElementById(to).firstChild
    range.setStart(document.getElementById(from).firstChild, start)
    range.setEnd(last, end ?? last.length)
    selection.removeAllRanges()
    selection.addRange(range)
    documentListeners.get('selectionchange')()
    return find(renderWorkbench(), (node) => node.props?.className === 'at-selection-action')
  }
  const preview = async (button) => {
    button.props.onClick()
    renderWorkbench()
    await new Promise((resolve) => setImmediate(resolve))
    const field = (id) => find(renderWorkbench(), (node) => node.props?.id === id)?.props.value
    return [field('dsh-attune-excerpt'), field('dsh-attune-excerpt-conversation')]
  }
  return { document, select, preview, requested }
}

test('DSH 0.4 selects only the requested prose across grouped rows of one assistant turn', async (t) => {
  const { document, select, preview, requested } = mountSelection(t, `
    <div data-conversation-session="a"><div data-chat-flow>
      <div data-chat-node-key="u" data-chat-turn="7" data-chat-flow-kind="user"><div data-message-bubble data-text-interaction-source>聊个点子。</div></div>
      <div data-chat-group-key="g" data-chat-turn="7"><div data-step-process-content data-chat-flow>
        <div data-chat-node-key="a" data-chat-turn="7" data-chat-flow-kind="assistant-step"><p data-text-interaction-source id="first">开头，先定目标。</p></div>
        <div data-chat-node-key="b" data-chat-turn="7" data-chat-flow-kind="assistant-step" data-chat-group-part="reasoning"><p data-text-interaction-source>推理过程</p></div>
        <div data-chat-node-key="tool" data-chat-turn="7" data-chat-flow-kind="tool-call"><p data-text-interaction-source>工具结果</p></div>
      </div></div>
      <div data-chat-node-key="c" data-chat-turn="7" data-chat-flow-kind="assistant-step" id="reply"><p data-text-interaction-source><span data-text-interaction-exclude>复制</span><span id="last">再排时间。末尾</span></p></div>
    </div></div>
    <div data-conversation-session="b"><div data-chat-flow><div data-chat-node-key="d" data-chat-turn="7" data-chat-flow-kind="assistant-step"><p data-text-interaction-source id="other">别的对话</p></div></div></div>`)
  assert.equal(select('first', 'other'), null)
  const reply = document.getElementById('reply')
  reply.dataset.chatTurn = '8'
  assert.equal(select('first', 'last'), null)
  reply.dataset.chatTurn = '7'
  const tool = document.querySelector('[data-chat-node-key="tool"]')
  tool.dataset.chatFlowKind = 'steering'
  assert.equal(select('first', 'last'), null)
  tool.dataset.chatFlowKind = 'tool-call'
  const [excerpt, context] = await preview(select('first', 'last', 3, 5))
  assert.equal(excerpt, '先定目标。\n再排时间。')
  assert.equal(context, 'excerptUser 聊个点子。\nexcerptAssistant 开头，先定目标。')
  assert.ok(!requested.some(({ url }) => url.endsWith('/generate')))
})

test('DSH 0.4 omits inline details between prose sources in the same row and in the context', async (t) => {
  const { select, preview } = mountSelection(t, `
    <div data-conversation-session="a"><div data-chat-flow>
      <div data-chat-node-key="r" data-chat-turn="3" data-chat-flow-kind="assistant-step">
        <div data-text-interaction-source><span id="first">先聊需求。</span><span data-text-interaction-exclude>复制</span></div>
        <div data-variant="think" data-text-interaction-source>推理</div>
        <div data-chat-flow-kind="tool-call" data-chat-node-key="tool"><span data-text-interaction-source>工具内容</span></div>
        <div data-text-interaction-source><span hidden>折叠内容</span><span id="last">再看方案。</span></div>
      </div>
    </div></div>`)
  assert.deepEqual(await preview(select('first', 'last')), [
    '先聊需求。\n再看方案。', 'excerptAssistant 先聊需求。 再看方案。',
  ])
})

test('DSH 0.4 keeps read-only CodeMirror previews tied to the current right-sidebar session', async (t) => {
  const { document, select, preview } = mountSelection(t, `
    <div data-conversation-session="a"><div data-chat-flow><div data-chat-node-key="a" data-chat-flow-kind="user"><p data-text-interaction-source>其他会话</p></div></div></div>
    <div data-conversation-session="b"><div data-chat-flow><div data-chat-node-key="b" data-chat-flow-kind="user"><p data-text-interaction-source>请看这段代码。</p></div></div></div>
    <div data-sidebar-right-session="b" id="panel"><div data-textpreview-body>
      <div data-code-viewer>
        <div role="textbox" id="search">查找</div>
        <div class="cm-content" role="textbox" contenteditable="true" id="editor">编辑中</div>
        <div class="cm-content" role="textbox" contenteditable="false" aria-readonly="true"><span id="code">const answer = 42</span></div>
      </div>
      <div role="textbox" class="cm-content" aria-readonly="true" id="unrelated">其他文本框</div>
    </div></div>`)
  for (const id of ['search', 'editor', 'unrelated']) assert.equal(select(id), null)
  const button = select('code')
  const panel = document.getElementById('panel')
  panel.dataset.sidebarRightSession = 'a'
  assert.deepEqual(await preview(button), [undefined, undefined])
  panel.dataset.sidebarRightSession = 'b'
  assert.deepEqual(await preview(select('code')), ['const answer = 42', 'excerptUser 请看这段代码。'])
})

test('switching tests keeps an unresolved candidate visible', async () => {
  const { renderWorkbench, find } = mountInteractive({
    initialState: { rules: [], proposals: [{ id: 'pending-1', text: 'Prefer an example first', evidence: 'First: A' }], settings: { invitationsEnabled: false } },
    initialTests: [{ id: 'one', title: 'First', options: [] }, { id: 'two', title: 'Second', options: [] }],
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const before = renderWorkbench()
  assert.ok(find(before, (node) => node.type === 'textarea' && node.props?.value === 'Prefer an example first'))
  const secondTest = find(before, (node) => node.props?.children?.[0] === 'Second' && typeof node.props?.onClick === 'function')
  assert.ok(secondTest)
  secondTest.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const after = renderWorkbench()
  assert.ok(find(after, (node) => node.type === 'textarea' && node.props?.value === 'Prefer an example first'))
})

test('a selected-excerpt candidate sends the edited text and all selected personas in one confirmation', async () => {
  const initialState = {
    rules: [],
    proposals: [{ id: 'excerpt-proposal', topic: 'preference', dimension: 'ideas', text: '先听我把点子说完。', suggestedPersonaIds: ['ideas'] }],
    personas: [{ id: 'ideas', name: '点子搭子' }, { id: 'review', name: '评审搭子' }],
    settings: { invitationsEnabled: false },
  }
  const { renderWorkbench, find, requested } = mountInteractive({ initialState, initialTests: [] })
  await new Promise((resolve) => setImmediate(resolve))
  const draft = renderWorkbench()
  const picker = find(draft, (node) => node.props?.title === 'rememberFor')
  assert.deepEqual(Array.from(picker.props.ids), ['ideas'])
  picker.props.onChange(['ideas', 'review'])
  find(draft, (node) => node.type === 'textarea' && node.props?.['aria-label'] === 'learned')
    .props.onChange({ target: { value: '先陪我聊完整，再开始评估。' } })
  await new Promise((resolve) => setImmediate(resolve))
  find(renderWorkbench(), (node) => node.props?.children?.[0] === 'remember' && node.props.onClick).props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(requested.find(({ url }) => url.endsWith('/proposal')).body, {
    proposalId: 'excerpt-proposal', action: 'remember', personaIds: ['ideas', 'review'],
    replaceRuleIds: [], text: '先陪我聊完整，再开始评估。',
  })
})

test('optional situation text is sent to question generation and new test is selected', async () => {
  const { renderWorkbench, find, requested } = mountInteractive({
    initialState: { rules: [], proposals: [], settings: { invitationsEnabled: false } },
    initialTests: [],
    generatedTest: { id: 'generated-1', title: 'A new situation', prompt: 'Which one?', options: [{ id: 'a', label: 'A' }] },
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const before = renderWorkbench()
  const situationInput = find(before, (node) => node.type === 'textarea' && node.props?.id === 'dsh-attune-context')
  assert.ok(situationInput)
  situationInput.props.onChange({ target: { value: '我在写小说' } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const withInput = renderWorkbench()
  const generate = find(withInput, (node) => node.props?.children?.[0] === 'generate' && typeof node.props?.onClick === 'function')
  assert.ok(generate)
  generate.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(requested.filter((request) => request.url.endsWith('/generate')).map((request) => request.body), [{ context: '我在写小说' }])
  const after = renderWorkbench()
  assert.ok(find(after, (node) => node.type === 'h3' && node.props?.children?.[0] === 'A new situation'))
})

test('tone entry sends a tone topic and does not show ordinary question history', async () => {
  const { renderWorkbench, find, requested } = mountInteractive({
    initialState: { rules: [], proposals: [], settings: { invitationsEnabled: false } },
    initialTests: [{ id: 'ordinary', title: 'Ordinary quiz', options: [] }],
    generatedTest: { id: 'tone-1', topic: 'tone', title: 'How should I ask?', prompt: 'Which voice?', options: [] },
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  find(renderWorkbench(), node => node.props?.role === 'tab' && node.props.children[0] === 'tone').props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  const tonePage = renderWorkbench()
  assert.equal(find(tonePage, node => node.props?.children?.[0] === 'Ordinary quiz'), null)
  find(tonePage, node => node.props?.children?.[0] === 'toneGenerate').props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(requested.filter(r => r.url.endsWith('/generate')).map(r => r.body), [{ context: '', topic: 'tone' }])
  assert.ok(find(renderWorkbench(), node => node.type === 'h3' && node.props.children[0] === 'How should I ask?'))
})
