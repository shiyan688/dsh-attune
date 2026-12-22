import { randomBytes } from 'node:crypto'
import { loadQuizSource } from './quiz-source.js'

const commands = new WeakMap()
const expired = '这道题已更新或过期，请使用最新一题的命令，或重新导入。'
const usage = [
  '/attune quiz demo — 试试 Attune 的沟通小测试',
  '/attune quiz <GitHub 链接或 owner/repo> — 导入一份测试',
  '/attune quiz <本题ID> <选项序号> — 回答当前题，省略序号可重看',
  '/attune quiz <本题ID> back — 返回上一题',
  '/attune quiz <本题ID> clear — 清除本次进度',
  '答案仅在宿主内存中计分，30 分钟未作答会过期。Attune 不会把答案发送给模型或写入偏好。',
].join('\n')

// DSH Go keys a run by panel scope. A text-only client instead supplies the
// current question's opaque ID. Rotate on every change to reject double taps.
export function createQuizSessions() {
  const sessions = new Map()
  function remove(key) {
    clearTimeout(sessions.get(key)?.timer)
    sessions.delete(key)
  }

  function save(source, answers, scope) {
    const id = 'q' + randomBytes(16).toString('base64url')
    const key = scope ?? id
    remove(key)
    if (sessions.size >= 32) remove(sessions.keys().next().value)
    const timer = setTimeout(() => remove(key), 30 * 60_000).unref()
    const index = answers.length
    const question = source.questions[index]
    const score = answers.reduce((sum, option) => sum + option.score, 0)
    const result = question ? null : source.results.find((entry) => score <= entry.max)
    const reflection = result && source.questions.at(-1).reflection ? answers.at(-1).label : ''
    const page = { id, source, index, question, score, result, reflection }
    sessions.set(key, { answers, timer, page })
    return page
  }

  return {
    async open(url, signal, scope) {
      const source = await loadQuizSource(url, { signal })
      signal?.throwIfAborted()
      return save(source, [], scope)
    },
    get: (key) => sessions.get(key)?.page,
    move(id, action, scope) {
      const key = scope ?? id
      const run = sessions.get(key)
      if (!run || run.page.id !== id) throw new Error(expired)
      if (action === undefined) return run.page
      if (action === 'clear') return remove(key)
      if (action === 'back') {
        if (!run.answers.length) throw new Error('已经是第一题了。')
        run.answers.pop()
      } else {
        const option = /^[1-9]\d?$/u.test(action) && run.page.question?.options[Number(action) - 1]
        if (!option) throw new Error('请使用当前题目的选项序号。')
        run.answers.push(option)
      }
      remove(key)
      return save(run.page.source, run.answers, scope)
    },
  }
}

function render(page) {
  if (!page) return '已清除本次测试进度。'
  const { id, source, question, result, score, index, reflection } = page
  const command = '/attune quiz ' + id
  const lines = [source.title]
  if (!index || result) lines.push(source.author, source.url)
  if (!index) lines.push(source.description)
  if (question) {
    lines.push([`${index + 1}/${source.questions.length}`, question.group, question.text].filter(Boolean).join(' · '))
    for (const [i, option] of question.options.entries()) lines.push(`${i + 1}. ${option.label}`)
  } else {
    lines.push(`${result.name} · ${score} 分`, result.description)
    if (reflection) lines.push('换位思考 · ' + reflection)
  }
  // Keep remote text inert even on command surfaces that render Markdown.
  const summary = lines.filter(Boolean).join('\n').replace(/([\\[\]<>`*_~])/gu, '\\$1')
  return [
    summary,
    question && command + ' <选项序号>',
    index > 0 && command + ' back',
    command + ' clear',
  ].filter(Boolean).join('\n')
}

export async function quizCommand(engine, input, signal) {
  if (!input || input === 'help') return usage
  signal?.throwIfAborted()
  if (!commands.has(engine)) commands.set(engine, createQuizSessions())
  const sessions = commands.get(engine)
  const [id, action, extra] = input.split(/\s+/u)
  if (/^q[\w-]{22}$/u.test(id)) {
    if (extra) throw new Error(usage)
    return render(sessions.move(id, action))
  }
  return render(await sessions.open(input, signal))
}
