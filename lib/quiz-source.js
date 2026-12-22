import { readFile } from 'node:fs/promises'
import { version } from './plugin-update.js'

const demoUrl = 'https://github.com/shiyan688/dsh-attune/blob/v' + version + '/docs/attune.quiz.json'
const defaultFile = 'attune.quiz.json'
const maxBytes = 256 * 1024
const badUrl = '请填写公开 GitHub 仓库、项目 Pages 首页或 GitHub 上的 .json 文件链接'

// Build the outbound URL from validated components. In particular, never
// request an arbitrary Pages site or attach a user's GitHub credentials.
function locate(input) {
  if (typeof input !== 'string' || input.length > 2048) throw new Error(badUrl)
  const match = /^(?:https:\/\/([a-z0-9.-]+)\/)?([^?#\\\s]+?)\/?$/i.exec(input.trim())
  if (!match) throw new Error(badUrl)
  const host = match[1]?.toLowerCase()
  const pages = /^([a-z0-9-]+)\.github\.io$/.exec(host ?? '')
  if (host && !pages && host !== 'github.com' && host !== 'raw.githubusercontent.com') throw new Error(badUrl)
  const parts = match[2].split('/')
  if (pages) parts.unshift(pages[1])
  if (!host && parts.length !== 2) throw new Error(badUrl)
  const owner = parts.shift() ?? ''
  const repo = (parts.shift() ?? '').replace(/\.git$/i, '')
  if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner) ||
      !/^[a-z0-9_.-]{1,100}$/i.test(repo) || repo === '.' || repo === '..' || /\.git$/i.test(repo)) throw new Error(badUrl)
  const project = owner + '/' + repo
  if (pages && parts.length === 1 && parts[0] === 'index.html') parts.pop()
  const root = !parts.length
  if (root && host === 'raw.githubusercontent.com') throw new Error(badUrl)
  if (root) parts.push('HEAD', defaultFile)
  else if (pages) parts.unshift('HEAD')
  else if (host === 'github.com' && !['blob', 'raw'].includes(parts.shift())) throw new Error(badUrl)
  if (parts.length < 2) throw new Error(badUrl)
  const path = parts.map((part) => {
    let decoded
    try { decoded = decodeURIComponent(part) } catch { throw new Error(badUrl) }
    if (!/^[\p{L}\p{N}_. -]{1,255}$/u.test(decoded) || !decoded.trim() || decoded === '.' || decoded === '..')
      throw new Error(badUrl)
    return encodeURIComponent(decoded)
  }).join('/')
  if (!path.endsWith('.json')) throw new Error(badUrl)
  const url = 'https://github.com/' + project + (root ? '' : '/blob/' + path)
  if (url.length > 2048) throw new Error(badUrl)
  return { url, raw: 'https://raw.githubusercontent.com/' + project + '/' + path }
}

async function download(url, request, signal) {
  const timeout = AbortSignal.timeout(15_000)
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout
  let response
  const chunks = []
  let size = 0
  try {
    combined.throwIfAborted()
    response = await request(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: combined })
    size = Number(response.headers.get('content-length'))
    if (!response.ok || size > maxBytes) {
      await response.body?.cancel()
    } else if (response.body) {
      // Content-Length may be missing or describe the compressed transfer.
      size = 0
      for await (const chunk of response.body) {
        size += chunk.byteLength
        if (size > maxBytes) break
        chunks.push(chunk)
      }
    }
    combined.throwIfAborted()
  } catch {
    if (signal?.aborted) throw signal.reason
    throw new Error(timeout.aborted ? '读取测试源超时，请重试' : '无法读取测试源，请检查 DSH 到 GitHub 的网络连接')
  }
  if (response.status === 404) throw new Error('未找到公开测试源，请检查文件链接或仓库根目录的 attune.quiz.json')
  if (!response.ok) throw new Error('GitHub 暂时无法提供这个测试源，请稍后重试')
  if (size > maxBytes) throw new Error('测试源文件不能超过 256 KiB')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new Error('测试源必须使用 UTF-8 编码')
  }
}

function text(value, label, max, optional = false) {
  if (optional && value === undefined) return ''
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim()) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value))
    throw new Error(label + '格式无效，请使用不超过 ' + max + ' 字的文本')
  return value.trim().replace(/\s+/gu, ' ')
}

function normalize(data, url) {
  if (!Array.isArray(data?.questions) || data.questions.length < 1 || data.questions.length > 200)
    throw new Error('测试源需要包含 1 至 200 道题')
  if (!Array.isArray(data.results) || data.results.length < 1 || data.results.length > 50)
    throw new Error('测试源需要包含 1 至 50 个结果')
  let low = 0, high = 0
  const questions = data.questions.map((q, index) => {
    const label = '第 ' + (index + 1) + ' 题'
    if (!Array.isArray(q?.options) || q.options.length < 2 || q.options.length > 10)
      throw new Error(label + '需要 2 至 10 个选项')
    const options = q.options.map((option) => {
      if (!Number.isInteger(option?.score) || Math.abs(option.score) > 10000)
        throw new Error(label + '的选项分值必须为 -10000 至 10000 的整数')
      return { label: text(option.label, label + '的选项', 240), score: option.score }
    })
    if (new Set(options.map((option) => option.label)).size !== options.length)
      throw new Error(label + '的选项不能重复')
    const scores = options.map((option) => option.score)
    low += Math.min(...scores)
    high += Math.max(...scores)
    const reflection = q.reflection === true
    if (reflection && (index !== data.questions.length - 1 || scores.some((score) => score !== 0)))
      throw new Error('换位思考题只能放在最后，所有选项须为 0 分')
    const group = text(q.group, label + '的分组', 80, true)
    return { text: text(q.text, label + '的题干', 600), ...(group ? { group } : {}), options,
      ...(reflection ? { reflection: true } : {}) }
  })
  const results = data.results.map((result, i) => {
    if (!Number.isSafeInteger(result?.max) || (i && result.max <= data.results[i - 1].max))
      throw new Error('结果的 max 必须是严格递增的整数')
    return { max: result.max, name: text(result.name, '结果名称', 120),
      description: text(result.description, '结果说明', 1200, true) }
  })
  if (results[0].max < low || results.at(-1).max < high)
    throw new Error('请检查结果分段，测试总分范围为 ' + low + ' 至 ' + high)
  return {
    url, title: text(data.title, '标题', 120), description: text(data.description, '测试说明', 1200, true),
    author: text(data.author, '作者', 160, true), questions, results,
  }
}

export async function loadQuizSource(url, { request = fetch, signal } = {}) {
  signal?.throwIfAborted()
  if (url === 'demo' || url === demoUrl) {
    const local = new URL('../docs/attune.quiz.json', import.meta.url)
    return normalize(JSON.parse(await readFile(local, { encoding: 'utf8', signal })), demoUrl)
  }
  const source = locate(url)
  const body = await download(source.raw, request, signal)
  let data
  try { data = JSON.parse(body) } catch { throw new Error('测试源缺少有效的 JSON 数据') }
  return normalize(data, source.url)
}
