import test from 'node:test'
import assert from 'node:assert/strict'
import { createPluginUpdater, registerUpdateApi } from '../lib/plugin-update.js'

const current = '0.6.0'
const next = { version: '0.7.0', bundle: true, prerelease: false }
const listed = { status: 'listed', installed: current, registry: null, versions: [next] }

test('one shared installation uses only a stable compatible Attune bundle from the host', async () => {
  const calls = []
  const manager = {
    async listVersions(name) {
      assert.equal(name, 'dsh-attune')
      return { ...listed, versions: [
        { ...next, version: '1.0.0', incompatible: {} },
        { ...next, version: '0.9.0', deprecated: 'withdrawn' },
        { ...next, version: '0.8.0', bundle: false },
        { ...next, version: '0.7.1-rc.1', prerelease: true },
        { ...next, version: 'file:other' }, next,
      ] }
    },
    async updateBundle(...args) {
      calls.push(args)
      return { from: current, to: next.version, step: 'install',
        result: { application: 'applied', bundle: 'dsh-attune', version: next.version } }
    },
  }
  const updater = createPluginUpdater(() => manager, { current })
  assert.deepEqual(await updater.check(), { current, latest: next.version, status: 'available' })
  assert.equal(calls.length, 0)
  const [web, pet] = await Promise.all([updater.install(), updater.install()])
  assert.deepEqual(pet, web)
  assert.equal(web.status, 'updated')
  assert.equal(calls.length, 1)
  const [name, target, options] = calls[0]
  assert.equal(name, 'dsh-attune')
  assert.equal(target, '0.7.0')
  assert.deepEqual(Object.keys(options).sort(), ['registry', 'requestId'])
  assert.equal(options.registry, null)
  assert.ok(options.requestId)
})

test('checking a file install, legacy host or mismatched profile never changes that profile', async () => {
  let changes = 0
  for (const [answer, expected] of [
    [null, 'manual'], [{ status: 'refused', problem: 'not-updatable' }, 'manual'],
    [{ status: 'refused', problem: 'network' }, 'error'],
    [{ ...listed, installed: '0.6.1' }, 'restart'],
    [{ ...listed, versions: [] }, 'current'],
    [{ ...listed, versions: [{ ...next, incompatible: {} }] }, 'noCompatible'],
  ]) {
    const updater = createPluginUpdater(() => answer && {
      listVersions: async () => answer, updateBundle: async () => { changes++ },
    }, { current, fallback: async () => ({ current, latest: '0.8.0', status: 'available' }) })
    assert.equal((await updater.install()).status, expected)
  }
  assert.equal(changes, 0)
})

test('restart, cancellation, rollback and partial failure are distinct from a successful update', async () => {
  for (const [application, restored, expected] of [
    ['restart-required', null, 'restart'], ['cancelled', null, 'cancelled'],
    ['overridden', null, 'overridden'], ['failed', null, 'failed'],
    ['failed', 'applied', 'restored'], ['failed', 'restart-required', 'restoreRestart'],
    ['failed', 'failed', 'restoreFailed'],
  ]) {
    const updater = createPluginUpdater(() => ({
      listVersions: async () => listed,
      updateBundle: async () => ({
        to: next.version, step: 'install', result: { application },
        restore: restored ? { application: restored } : undefined,
      }),
    }), { current })
    assert.equal((await updater.install()).status, expected)
  }
})

test('update route rejects cross-site or user-supplied package targets', async () => {
  let route, changes = 0
  registerUpdateApi({ inject: (_, fn) => fn({
    connection: { fetch: { register(entry) { route = entry } } }, effect: (register) => register(),
  }) }, { install() { changes++; return { status: 'current' } } }, (request) => request.json())
  const send = (body, headers) => route.fetch(new Request('https://example.org/api/attune/update', {
    method: 'POST', headers, body: JSON.stringify(body),
  }))
  const body = { action: 'install' }, headers = { 'x-attune-update': '1' }
  assert.deepEqual(route.methods, ['POST'])
  assert.equal((await send(body, {})).status, 403)
  assert.equal((await send(body, { ...headers, 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await send({ ...body, registry: 'other' }, headers)).status, 400)
  assert.equal((await send({ ...body, version: '9.0.0' }, headers)).status, 400)
  assert.equal(changes, 0)
  assert.equal((await send(body, headers)).status, 200)
  assert.equal(changes, 1)
})
