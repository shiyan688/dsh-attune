import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { checkDesktopUpdate, createDesktopPet, isWindowsDesktopHost } from '../lib/desktop-pet.js'
import { checkDesktopBalance } from '../lib/desktop-balance.js'

test('the native pet is limited to the local official Windows Desktop Host', () => {
  const desktop = {
    platform: 'win32', env: { ELECTRON_RUN_AS_NODE: '1' },
    argv: ['DeepSeek Harness.exe', 'C:\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\index.js'],
  }
  assert.equal(isWindowsDesktopHost(desktop), true)
  assert.equal(isWindowsDesktopHost({ ...desktop, platform: 'darwin' }), false)
  assert.equal(isWindowsDesktopHost({ ...desktop, env: {} }), false)
  assert.equal(isWindowsDesktopHost({ ...desktop, argv: ['node', 'C:/dsh/web/bin.js'] }), false)
})

test('checks the official package version including previews and network errors', async () => {
  const registry = (version) => async (url, options) => {
    assert.equal(url, 'https://registry.npmjs.org/dsh-attune/latest')
    assert.equal(options.redirect, 'error')
    return Response.json({ version })
  }
  assert.deepEqual(await checkDesktopUpdate('0.4.0-preview.2', registry('0.4.0-preview.10')), {
    current: '0.4.0-preview.2', latest: '0.4.0-preview.10', status: 'available',
  })
  assert.equal((await checkDesktopUpdate('0.4.0-preview.2', registry('0.4.0'))).status, 'available')
  assert.equal((await checkDesktopUpdate('0.4.0-preview.2', registry('0.3.0'))).status, 'ahead')
  assert.equal((await checkDesktopUpdate('0.4.0', registry('0.4.0'))).status, 'current')
  assert.equal((await checkDesktopUpdate('0.4.0', registry('unknown'))).status, 'error')
  assert.equal((await checkDesktopUpdate('0.4.0', async () => { throw new Error('offline') })).status, 'error')
})

test('reads the signed-in wallet and falls back to the configured official API key', async () => {
  const options = {
    platformVersion: '0.2.2',
    account: { async getBalance(client) {
      assert.equal(client.version, '0.2.2')
      return {
        status: 'ready', value: [{ currency: 'CNY', balance: '0.00' }],
        bonusWallets: [{ currency: 'USD', balance: '2.0500' }, { currency: 'USD', balance: '9\tprivate' }],
      }
    } },
    credentials: { async resolve(ref) {
      assert.equal(ref, 'DEEPSEEK_API_KEY')
      return { value: 'sample-key' }
    } },
    request: async (url, init) => {
      assert.equal(url, 'https://api.deepseek.com/user/balance')
      assert.equal(init.headers.authorization, 'Bearer sample-key')
      assert.equal(init.redirect, 'error')
      return Response.json({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '4.00' }] })
    },
  }
  assert.deepEqual(await checkDesktopBalance(options), { status: 'ready', source: 'account', lines: ['充值 ¥0.00', '赠送 $2.05'] })
  const expected = { status: 'ready', source: 'api', lines: ['总额 ¥4.00'] }
  assert.deepEqual(await checkDesktopBalance({ ...options, account: { getBalance: () => null } }), expected)
  assert.deepEqual(await checkDesktopBalance({ ...options, provider: 'deepseek-official' }), expected)
  assert.equal((await checkDesktopBalance({})).status, 'missing')
  assert.equal((await checkDesktopBalance({ ...options, provider: 'deepseek-official', request: async () => new Response('', { status: 401 }) })).status, 'invalid')
})

test('signed-in platform wallet matches the DSH panel for decimal strings, debt and tiny balances', async () => {
  const wallet = (balance, currency = 'CNY') => ({ balance, currency })
  const read = (value, bonusWallets = []) => checkDesktopBalance({
    provider: 'deepseek-account', account: { getBalance: () => ({ status: 'ready', value, bonusWallets }) },
  })
  const result = await read(
    [wallet('1234.5699999999999999'), wallet('0E-16', 'USD')],
    [wallet('.0000000000000001'), wallet('0.0000000000000000', 'USD')],
  )
  assert.deepEqual(result, { status: 'ready', source: 'account', lines: ['充值 ¥1,234.56', '充值 $0.00', '赠送 <¥0.01'] })
  assert.deepEqual((await read([wallet('-.0001'), wallet('-1.995', 'USD')])).lines, ['充值 -¥0.01', '充值 -$2.00'])
  assert.deepEqual((await read([wallet('1.99999e+3'), wallet('1.', 'USD')])).lines, ['充值 ¥1,999.99', '充值 $1.00'])
  assert.deepEqual((await read([], [wallet('1')])).lines, ['充值余额暂不可用', '赠送 ¥1.00'])
  assert.equal((await read([wallet('1e9999'), wallet('1\tsecret'), wallet('NaN'), wallet('0', 'XYZ')])).status, 'empty')
})

test('unavailable wallets and malformed responses never become a fake zero balance', async () => {
  const account = { getBalance: () => ({ status: 'failed' }) }
  assert.deepEqual(await checkDesktopBalance({ account }), { status: 'error', source: 'account', lines: [] })
  const options = { credentials: { resolve: () => ({ value: 'test-key' }) } }
  for (const [request, status] of [
    [async () => { throw new Error('private') }, 'error'],
    [async () => Response.json({ balance_infos: [] }), 'error'],
    [async () => Response.json({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: 'NaN' }] }), 'empty'],
  ]) {
    assert.deepEqual(await checkDesktopBalance({ ...options, request }), { status, source: 'api', lines: [] })
  }
})

test('the official route uses DSH’s bound key, preserves API totals and marks disabled service', async () => {
  const url = 'https://api.deepseek.com/user/balance'
  const auth = {
    routeKind: (route) => route === 'custom-route' ? 'api-key' : undefined,
    async authorize(options, signal) {
      assert.deepEqual(options, {
        consumer: 'dsh-attune', accepts: ['api-key'], billing: 'api-key',
        destination: { url }, apiKeyHeaders: ['authorization'],
      })
      assert.equal(signal.aborted, false)
      return { kind: 'api-key', endpoint: url, headers: { authorization: 'Bearer configured', private: 'ignored' } }
    },
  }
  const request = async (target, init) => {
    assert.equal(target, url)
    assert.deepEqual(init.headers, { authorization: 'Bearer configured', accept: 'application/json' })
    assert.equal(init.redirect, 'error')
    return Response.json({ is_available: false, balance_infos: [
      { currency: 'CNY', total_balance: '110.0000000000000000', topped_up_balance: '100.0', granted_balance: '10' },
    ] })
  }
  const result = await checkDesktopBalance({ provider: 'custom-route', auth, request })
  assert.deepEqual(result, { status: 'ready', source: 'api', lines: ['总额 ¥110.00', '充值 ¥100.00', '赠送 ¥10.00', '当前不可调用 API'] })
  const multiple = await checkDesktopBalance({ provider: 'deepseek-official', auth, request: async () => Response.json({
    is_available: true, balance_infos: [{ currency: 'USD', total_balance: '1.25' }, { currency: 'CNY', total_balance: '9e-10' }],
  }) })
  assert.deepEqual(multiple.lines, ['总额 $1.25', '总额 <¥0.01'])
})

test('a selected billing route never silently falls back to a different account, key or origin', async () => {
  let calls = 0
  const unexpected = () => { calls++; throw new Error('unexpected lookup') }
  const options = {
    provider: 'deepseek-official', request: unexpected, credentials: { resolve: unexpected },
    account: { getBalance: unexpected }, auth: { authorize: () => undefined },
  }
  assert.deepEqual(await checkDesktopBalance(options), { status: 'missing', source: 'api', lines: [] })
  const invalid = { authorize() { throw Object.assign(new Error('secret'), { code: 'INVALID_CREDENTIAL' }) } }
  assert.deepEqual(await checkDesktopBalance({ ...options, auth: invalid }), { status: 'invalid', source: 'api', lines: [] })
  const wrongOrigin = { authorize: () => ({ kind: 'api-key', endpoint: 'https://example.org/', headers: { authorization: 'Bearer test' } }) }
  assert.equal((await checkDesktopBalance({ ...options, auth: wrongOrigin })).status, 'error')
  const loggedOut = { ...options, provider: 'deepseek-account', account: { getBalance: () => null }, auth: { authorize: unexpected } }
  assert.deepEqual(await checkDesktopBalance(loggedOut), { status: 'missing', source: 'account', lines: [] })
  assert.equal(calls, 0)
})

test('one plugin-owned pet restores visibility, sends quiz events and handles right-click queries', async () => {
  let launches = 0
  let updates = 0
  let installs = 0
  let balances = 0
  const commands = []
  const helper = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, kill() {},
  })
  helper.stdin.on('data', (bytes) => commands.push(bytes.toString()))
  const pet = createDesktopPet({
    dataDir: '/test-attune', supported: true,
    launch: (directory, intent) => {
      assert.equal(directory, '/test-attune')
      assert.equal(intent, 'restore')
      launches++
      return helper
    },
    checkUpdate: async () => {
      updates++
      return { current: '0.3.0', latest: '0.4.0', status: 'available' }
    },
    installUpdate: async () => {
      installs++
      return { current: '0.3.0', latest: '0.4.0', status: 'restart' }
    },
    checkBalance: async () => {
      balances++
      return { status: 'ready', source: 'account', lines: ['充值 ¥4.00'] }
    },
  })
  assert.equal((await pet.wait()).mode, 'off')
  assert.equal(pet.start().mode, 'starting')
  const started = pet.wait(1)
  helper.stdout.write('hidden\n')
  assert.equal((await started).mode, 'hidden')
  pet.setVisibility(true)
  assert.equal(commands.at(-1), 'show\n')
  helper.stdout.write('shown\n')
  assert.equal(launches, 1)
  const quiz = pet.wait(3)
  helper.stdout.write('quiz\nupdate\nupdate\nbalance\nbalance\n')
  assert.equal((await quiz).quiz, 1)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(updates, 1)
  assert.equal(installs, 0)
  helper.stdout.write('upgrade\nupgrade\n')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(installs, 1)
  assert.ok(commands.includes('upgrade\trestart\t0.3.0\t0.4.0\n'))
  assert.equal(balances, 1)
  assert.ok(commands.includes('update\tavailable\t0.3.0\t0.4.0\n'))
  assert.ok(commands.includes('balance\tready\taccount\t充值 ¥4.00\n'))

  pet.refreshAppearance()
  pet.setVisibility(false)
  assert.deepEqual(commands.slice(-2), ['appearance\n', 'hide\n'])
  helper.stdout.write('hidden\n')
  assert.equal((await pet.wait()).mode, 'hidden')

  const signal = new AbortController()
  const pending = pet.wait(5, signal.signal)
  signal.abort()
  assert.equal((await pending).revision, 5)
  pet.dispose()
  assert.equal(helper.stdin.writableEnded, true)
})
