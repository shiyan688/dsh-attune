import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { checkDesktopBalance } from './desktop-balance.js'
import { version, checkDesktopUpdate } from './plugin-update.js'
export { checkDesktopUpdate } from './plugin-update.js'

const helper = fileURLToPath(new URL('./native/AttuneDesktop.exe', import.meta.url))
const pollingTime = 20_000

export function isWindowsDesktopHost(runtime = process) {
  const entry = runtime.argv[1]?.replaceAll('\\', '/').toLowerCase()
  return runtime.platform === 'win32' && runtime.env.ELECTRON_RUN_AS_NODE === '1'
    && entry?.endsWith('/@deepseek-ai/dsh-desktop-host/lib/index.js') === true
}

function spawnPet(dataDir, intent) {
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'LOCALAPPDATA']
    .filter((key) => process.env[key] !== undefined)
    .map((key) => [key, process.env[key]]))
  return spawn(helper, [String(process.ppid), dataDir, intent], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
}

export function createDesktopPet({
  dataDir, supported = existsSync(helper), launch = spawnPet, checkUpdate = checkDesktopUpdate,
  checkBalance = () => checkDesktopBalance({}), installUpdate,
}) {
  let child
  let disposed = false
  let nextQuiz = 0
  let revision = 0
  let mode = 'off'
  const listeners = new Set()
  const snapshot = () => ({ supported, mode, revision, quiz: nextQuiz })
  const queries = {
    upgrade: async () => {
      const { status, current, latest } = await installUpdate()
      return [status, current, latest]
    },
    update: async () => {
      const { status, current, latest } = await checkUpdate()
      return [status, current, latest]
    },
    balance: async () => {
      const { status, source, lines } = await checkBalance()
      return [status, source, ...lines]
    },
  }

  function change() {
    revision += 1
    for (const listener of listeners) listener()
  }

  function wait(after, signal) {
    if (!supported || after !== revision || disposed || signal?.aborted) return Promise.resolve(snapshot())
    return new Promise((resolve) => {
      const finish = () => {
        listeners.delete(finish)
        signal?.removeEventListener('abort', finish)
        clearTimeout(timer)
        resolve(snapshot())
      }
      const timer = setTimeout(finish, pollingTime)
      timer.unref?.()
      listeners.add(finish)
      signal?.addEventListener('abort', finish, { once: true })
    })
  }

  function send(command, target = child) {
    if (target?.stdin?.writable) target.stdin.write(command + '\n')
  }

  function receive(message, target, inFlight) {
    if (disposed || child !== target) return
    if (Object.hasOwn(queries, message)) {
      if (inFlight.has(message)) return
      inFlight.add(message)
      void queries[message]().catch(() => message === 'balance' ? ['error', ''] : ['error', version, '']).then((fields) => {
        if (!disposed && child === target) send([message, ...fields].join('\t'), target)
      }).finally(() => inFlight.delete(message))
      return
    }
    if (message === 'quiz') nextQuiz += 1
    else if (message === 'shown' || message === 'hidden') mode = message
    else return
    change()
  }

  function start(intent = 'restore') {
    if (!supported || disposed || child) return snapshot()
    let target
    try { target = launch(dataDir, intent) }
    catch { mode = 'error'; change(); return snapshot() }
    child = target
    mode = 'starting'
    change()
    let closing = false
    const output = createInterface({ input: target.stdout })
    const close = (failed) => {
      if (closing) return
      closing = true
      clearTimeout(timeout)
      output.close()
      if (child !== target) return
      child = undefined
      mode = failed || mode === 'starting' ? 'error' : 'off'
      change()
    }
    const timeout = setTimeout(() => {
      if (mode !== 'starting') return
      close(true)
      target.kill()
    }, 6_000)
    timeout.unref?.()
    target.stdin.on('error', () => {})
    target.once('error', () => close(true))
    target.once('exit', (code) => close(code !== 0))
    output.once('error', () => { close(true); target.kill() })
    const inFlight = new Set()
    output.on('line', (message) => receive(message, target, inFlight))
    return snapshot()
  }

  function setVisibility(visible) {
    if (!child && visible) return start('show')
    if (!disposed) send(visible ? 'show' : 'hide')
    return snapshot()
  }

  function dispose() {
    disposed = true
    const target = child
    child = undefined
    change()
    if (!target) return
    target.stdin.end()
    const timeout = setTimeout(() => { if (target.exitCode === null) target.kill() }, 800)
    timeout.unref?.()
  }

  return { wait, start, setVisibility, dispose, refreshAppearance: () => send('appearance') }
}

export function registerDesktopPet(ctx, { dataDir, bodyOf, defaultProvider, updater }) {
  if (!isWindowsDesktopHost() || typeof ctx.inject !== 'function') return
  let active
  ctx.inject(['connection'], (owner) => {
    const registry = owner.connection?.fetch
    if (typeof registry?.register !== 'function') return
    owner.effect(() => {
      const pet = createDesktopPet({
        dataDir,
        checkUpdate: updater.check, installUpdate: updater.install,
        checkBalance: async () => {
          const { APP_IDENTITY } = await import('@deepseek-ai/dsh-llm')
          return checkDesktopBalance({
            account: owner.get('deepseekAccount'),
            auth: owner.get('deepseekAuth'),
            credentials: owner.get('credentials'),
            platformVersion: APP_IDENTITY.version,
            provider: defaultProvider(),
          })
        },
      })
      const status = registry.register({
        path: '/api/attune/desktop', methods: ['GET'], requestBody: 'buffered',
        fetch: async (request) => {
          const value = new URL(request.url).searchParams.get('after')
          return desktopResponse(await pet.wait(value === null ? null : Number(value), request.signal))
        },
      })
      const visibility = registry.register({
        path: '/api/attune/desktop/visibility', methods: ['POST'], requestBody: 'streaming',
        fetch: async (request) => {
          try {
            if (request.headers.get('x-attune-desktop') !== '1') return desktopResponse({ error: 'Invalid desktop request' }, 403)
            const { visible } = await bodyOf(request)
            if (typeof visible !== 'boolean') return desktopResponse({ error: 'Invalid desktop visibility' }, 400)
            return desktopResponse(pet.setVisibility(visible))
          } catch {
            return desktopResponse({ error: 'Invalid desktop request' }, 400)
          }
        },
      })
      active = pet
      pet.start()
      return () => {
        active = undefined
        pet.dispose()
        visibility()
        status()
      }
    })
  })
  return () => active?.refreshAppearance()
}

function desktopResponse(value, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
}
