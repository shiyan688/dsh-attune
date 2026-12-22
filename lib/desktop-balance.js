const officialBalance = 'https://api.deepseek.com/user/balance'
const missing = { status: 'missing', source: '', lines: [] }

// DSH accepts decimal strings including 0E-16 and fractions smaller than one
// cent. Match the account panel without rounding money through a JS float.
function displayAmount(value, currency, positiveOnly) {
  if (typeof value !== 'string' || value.length > 128) return
  const match = /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d{1,4}))?$/i.exec(value)
  if (!match) return
  const [, negative, whole = '', fractionA, fractionB = '', exponent = '0'] = match
  const fraction = fractionA ?? fractionB
  const digits = (whole + fraction).replace(/^0+/, '')
  const symbol = currency === 'CNY' ? '¥' : '$'
  if (positiveOnly && (negative || !digits)) return
  if (!digits) return symbol + '0.00'
  const places = digits.length - fraction.length + Number(exponent) + 2
  if (places < 1) return (negative ? '-' : '<') + symbol + '0.01'
  if (places > 14) return
  // Positive balances truncate at two decimals. Debt rounds to the nearest cent.
  let cents = BigInt(digits.slice(0, places).padEnd(places, '0'))
  if (negative && digits[places] >= '5') cents++
  const integer = cents / 100n
  // Leave room for the sign and currency in a four-line desktop bubble.
  const grouped = integer.toLocaleString('en-US', { useGrouping: integer < 100_000_000_000n })
  return negative + symbol + grouped + '.' + String(cents % 100n).padStart(2, '0')
}

function amounts(entries, field, positiveOnly = false) {
  const result = new Map()
  for (const entry of Array.isArray(entries) ? entries : []) {
    const currency = entry?.currency
    if (currency !== 'CNY' && currency !== 'USD') continue
    const value = displayAmount(entry[field], currency, positiveOnly)
    if (value) result.set(currency, value)
  }
  return [...result.values()]
}

async function accountBalance(account, client) {
  if (typeof account?.getBalance !== 'function') return missing
  const source = 'account'
  try {
    const result = await account.getBalance(client)
    if (!result) return missing
    if (result.status !== 'ready') return { status: 'error', source, lines: [] }
    const recharge = amounts(result.value, 'balance')
    const bonus = amounts(result.bonusWallets, 'balance', true)
    const lines = [
      ...recharge.map((value) => '充值 ' + value),
      ...bonus.map((value) => '赠送 ' + value),
    ]
    if (!recharge.length && bonus.length) lines.unshift('充值余额暂不可用')
    return { status: lines.length ? 'ready' : 'empty', source, lines }
  } catch {
    return { status: 'error', source, lines: [] }
  }
}

async function apiBalance(auth, credentials, request) {
  const source = 'api'
  try {
    const signal = AbortSignal.timeout(12_000)
    let authorization
    if (typeof auth?.authorize === 'function') {
      // The provider owns the key reference and deployment. A refusal (for
      // example a custom endpoint) must never fall back to a different key.
      const grant = await auth.authorize({
        consumer: 'dsh-attune', accepts: ['api-key'], billing: 'api-key',
        destination: { url: officialBalance }, apiKeyHeaders: ['authorization'],
      }, signal)
      if (!grant) return missing
      if (grant.kind !== 'api-key' || grant.endpoint !== officialBalance || !grant.headers?.authorization) {
        return { status: 'error', source, lines: [] }
      }
      authorization = grant.headers.authorization
    } else {
      const key = (await credentials?.resolve?.('DEEPSEEK_API_KEY'))?.value?.trim()
      if (!key) return missing
      authorization = 'Bearer ' + key
    }
    const response = await request(officialBalance, {
      headers: { authorization, accept: 'application/json' },
      redirect: 'error', signal,
    })
    if (response.status === 401 || response.status === 403) return { status: 'invalid', source, lines: [] }
    if (!response.ok) throw new Error('Cannot read DeepSeek balance')
    const result = await response.json()
    if (typeof result.is_available !== 'boolean' || !Array.isArray(result.balance_infos))
      throw new Error('Invalid DeepSeek balance')
    const lines = amounts(result.balance_infos, 'total_balance').map((value) => '总额 ' + value)
    if (!lines.length) return { status: 'empty', source, lines: [] }
    // The API already includes the bonus in total_balance. For two currencies,
    // show both totals instead of mixing wallets or overflowing the pet bubble.
    if (result.balance_infos.length === 1) {
      for (const value of amounts(result.balance_infos, 'topped_up_balance')) lines.push('充值 ' + value)
      for (const value of amounts(result.balance_infos, 'granted_balance', true)) lines.push('赠送 ' + value)
    }
    if (!result.is_available) lines.push('当前不可调用 API')
    return { status: 'ready', source, lines }
  } catch (error) {
    return { status: error?.code === 'INVALID_CREDENTIAL' ? 'invalid' : 'error', source, lines: [] }
  }
}

export async function checkDesktopBalance({ account, auth, credentials, platformVersion, provider, request = fetch }) {
  const getAccount = () => accountBalance(account, {
    version: platformVersion,
    locale: 'zh-CN',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  })
  const getApi = () => apiBalance(auth, credentials, request)
  const kind = auth?.routeKind?.(provider)
    ?? (provider === 'deepseek-official' ? 'api-key' : provider === 'deepseek-account' ? 'account' : null)
  // The account and the API key can belong to different people. Never show the
  // other wallet when DSH has explicitly selected a DeepSeek billing route.
  if (kind === 'api-key' || kind === 'account') {
    const result = await (kind === 'api-key' ? getApi() : getAccount())
    return result.status === 'missing' ? { ...missing, source: kind === 'api-key' ? 'api' : 'account' } : result
  }
  const primary = await getAccount()
  return primary.status === 'missing' ? getApi() : primary
}
