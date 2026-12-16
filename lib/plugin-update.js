import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

const packageName = 'dsh-attune'
export const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const latestUrl = 'https://registry.npmjs.org/dsh-attune/latest'

function parseVersion(value) {
  if (typeof value !== 'string' || value.length > 100) throw new Error('Invalid package version')
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i.exec(value)
  if (!match) throw new Error('Invalid package version')
  const identifiers = (match[4]?.split('.') ?? []).map((part) => {
    if (!/^\d+$/.test(part)) return part
    if (/^0\d/.test(part)) throw new Error('Invalid prerelease version')
    return BigInt(part)
  })
  return { core: match.slice(1, 4).map(BigInt), identifiers }
}

function compareVersions(left, right) {
  const a = parseVersion(left), b = parseVersion(right)
  for (const [i, part] of a.core.entries()) {
    if (part !== b.core[i]) return part > b.core[i] ? 1 : -1
  }
  if (!a.identifiers.length || !b.identifiers.length) return Number(!a.identifiers.length) - Number(!b.identifiers.length)
  for (const [i, part] of a.identifiers.entries()) {
    const other = b.identifiers[i]
    if (other === undefined) return 1
    if (part === other) continue
    if (typeof part !== typeof other) return typeof part === 'bigint' ? -1 : 1
    return part > other ? 1 : -1
  }
  return a.identifiers.length - b.identifiers.length
}

export async function checkDesktopUpdate(current = version, request = fetch) {
  try {
    const response = await request(latestUrl, {
      headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(6_000),
    })
    if (!response.ok) throw new Error('Cannot read npm metadata')
    const latest = (await response.json()).version
    const order = compareVersions(current, latest)
    return { current, latest, status: order < 0 ? 'available' : order === 0 ? 'current' : 'ahead' }
  } catch {
    return { current, latest: '', status: 'error' }
  }
}

function installStatus(update, target) {
  const { result, restore, step } = update
  if (restore) {
    if (restore.application === 'applied') return 'restored'
    if (restore.application === 'restart-required') return 'restoreRestart'
    return 'restoreFailed'
  }
  if (result?.application === 'cancelled') return 'cancelled'
  if (!result || step !== 'install' || update.to !== target || result.error ||
      (result?.bundle && result.bundle !== packageName) || (result?.version && result.version !== target)) return 'failed'
  if (result.application === 'applied') return 'updated'
  if (result.application === 'restart-required') return 'restart'
  if (result.application === 'overridden') return 'overridden'
  return 'failed'
}

// One updater per plugin instance, shared by the native pet and authenticated Web clients.
export function createPluginUpdater(getManager, { current = version, fallback = checkDesktopUpdate } = {}) {
  let installing
  let checking
  const result = (status, latest = '') => ({ status, current, latest })

  async function manualCheck() {
    const info = await fallback(current)
    return info.status === 'available' ? result('manual', info.latest) : info
  }

  async function run(install) {
    const manager = getManager()
    if (typeof manager?.listVersions !== 'function' || typeof manager.updateBundle !== 'function') {
      return manualCheck()
    }
    const list = await manager.listVersions(packageName, {}, AbortSignal.timeout(30_000))
    if (list?.status !== 'listed') {
      return list?.problem === 'not-updatable' ? manualCheck() : result('error')
    }
    if (list.installed !== current) {
      return compareVersions(list.installed, current) > 0 ? result('restart', list.installed) : result('overridden')
    }
    // DSH lists newer versions first and evaluates each manifest against this host.
    const target = list.versions.find((entry) => entry.bundle === true && !entry.prerelease &&
      entry.incompatible === undefined && entry.deprecated === undefined &&
      typeof entry.version === 'string' && entry.version.length <= 100 &&
      /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(entry.version) &&
      compareVersions(entry.version, current) > 0)
    if (!target) return result(list.versions.length || list.omitted ? 'noCompatible' : 'current', current)
    const latest = target.version
    if (!install) return result('available', latest)
    const update = await manager.updateBundle(packageName, latest, {
      registry: list.registry, requestId: randomUUID(),
    })
    return result(installStatus(update, latest), latest)
  }

  return {
    check() {
      if (installing) return installing
      checking ??= run(false).catch(() => result('error')).finally(() => { checking = undefined })
      return checking
    },
    install() {
      installing ??= run(true).catch(() => result('failed')).finally(() => { installing = undefined })
      return installing
    },
  }
}

export function registerUpdateApi(ctx, updater, bodyOf) {
  ctx.inject?.(['connection'], (owner) => {
    const registry = owner.connection?.fetch
    if (typeof registry?.register !== 'function') return
    owner.effect(() => registry.register({
      path: '/api/attune/update', methods: ['POST'], requestBody: 'streaming',
      async fetch(request) {
        // Consume bounded JSON first. An unread stream can make DSH reset the
        // connection before the client receives the rejection.
        let body
        try { body = await bodyOf(request) } catch { body = null }
        const site = request.headers.get('sec-fetch-site')
        if (request.headers.get('x-attune-update') !== '1' || (site && !['same-origin', 'none'].includes(site))) {
          return Response.json({ error: 'Invalid update request' }, { status: 403 })
        }
        if (!body || Object.keys(body).length !== 1 || !['check', 'install'].includes(body.action)) {
          return Response.json({ error: 'Expected an update action' }, { status: 400 })
        }
        const info = body.action === 'check' ? await updater.check() : await updater.install()
        return Response.json(info, { headers: { 'cache-control': 'no-store' } })
      },
    }))
  })
}
