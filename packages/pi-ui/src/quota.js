// Provider endpoints and response formats adapted from pi-lean-usage 0.1.0 (MIT).
// Only use the selected Pi model's credentials, never another CLI's login.
const backends = new Map([
  ['openai-codex', ['chatgpt', 'chatgpt.com']], ['anthropic', ['claude', 'api.anthropic.com']],
  ['github-copilot', ['copilot', 'api.individual.githubcopilot.com']],
  ['kimi-coding', ['kimi', 'api.kimi.com']], ['opencode-go', ['opencode-go', 'opencode.ai']],
  ['zai', ['zai', 'api.z.ai']], ['zai-coding-cn', ['zai', 'open.bigmodel.cn']],
  ['openrouter', ['openrouter', 'openrouter.ai']], ['deepseek', ['deepseek', 'api.deepseek.com']],
  ['moonshotai', ['moonshot', 'api.moonshot.ai']], ['moonshotai-cn', ['moonshot', 'api.moonshot.cn']],
  ['vercel-ai-gateway', ['vercel', 'ai-gateway.vercel.sh']],
]);
export const usageNames = new Map([...backends].map(([id, [name]]) => [id, name]));

function windows(...pairs) {
  return pairs.filter(([label, used]) => label && Number.isFinite(used))
    .map(([label, used]) => `${Math.round(Math.max(0, Math.min(100, 100 - used)))}% ${label}`).join(' ');
}
const period = hours => hours === 5 ? '5h' : hours === 168 ? 'wk' : hours >= 648 ? 'mo' : undefined;
const money = (amount, currency = 'USD') => Number.isFinite(amount) ?
  `${currency === 'USD' ? '$' : currency === 'CNY' ? '¥' : `${currency} `}${amount.toFixed(2)}` : '';

export async function fetchQuota({ model, modelRegistry }, signal, readCredential, request = fetch) {
  const backend = backends.get(model?.provider);
  if (!backend || !modelRegistry || !model.baseUrl) return;
  const [name, domain] = backend;
  const origin = `https://${domain}`;
  if (new URL(model.baseUrl).origin !== origin) return;
  let key;
  if (name === 'copilot') {
    const login = readCredential(model.provider);
    if (login?.type !== 'oauth' || login.enterpriseUrl) return;
    key = login.refresh;
  } else {
    if (['claude', 'chatgpt'].includes(name) && !modelRegistry.isUsingOAuth(model)) return;
    const auth = await modelRegistry.getApiKeyAndHeaders(model);
    if (auth.ok) key = auth.apiKey;
  }
  if (!key || signal.aborted) return;
  async function get(path, extra = {}) {
    const response = await request((name === 'copilot' ? 'https://api.github.com' : origin) + path, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...extra },
      signal, redirect: 'error',
    });
    if (!response.ok) throw new Error('Quota unavailable');
    return response.json();
  }
  switch (name) {
    case 'chatgpt': {
      const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
      const account = claims['https://api.openai.com/auth']?.chatgpt_account_id;
      if (!account) return;
      const { rate_limit: limits } = await get('/backend-api/wham/usage', { 'chatgpt-account-id': account });
      return windows(...[limits?.primary_window, limits?.secondary_window].map(w =>
        [period(w?.limit_window_seconds / 3600), w?.used_percent]));
    }
    case 'claude': {
      const data = await get('/api/oauth/usage', { 'anthropic-beta': 'oauth-2025-04-20' });
      return windows(['5h', data.five_hour?.utilization], ['wk', data.seven_day?.utilization]);
    }
    case 'copilot': {
      const data = await get('/copilot_internal/user', { 'Editor-Version': 'vscode/1.99.0' });
      const premium = data.quota_snapshots?.premium_interactions;
      if (premium?.unlimited) return 'unlimited';
      if (premium?.percent_remaining != null) return windows(['mo', 100 - premium.percent_remaining]);
      return;
    }
    case 'opencode-go': {
      const { usage } = await get('/inference/go/v1/usage');
      return windows(['5h', usage?.rolling?.percent], ['wk', usage?.weekly?.percent], ['mo', usage?.monthly?.percent]);
    }
    case 'kimi': {
      const data = await get('/coding/v1/usages');
      const percent = d => d?.limit > 0 ? 100 * (d.used ?? (d.limit - d.remaining)) / d.limit : NaN;
      const hours = { TIME_UNIT_MINUTE: 1 / 60, TIME_UNIT_HOUR: 1, TIME_UNIT_DAY: 24 };
      return windows(...(data.limits ?? []).map(row => [period(row.window?.duration * hours[row.window?.timeUnit]),
        percent(row.detail)]), ['wk', percent(data.usage)]);
    }
    case 'zai': {
      const { data } = await get('/api/monitor/usage/quota/limit');
      return windows(...(data?.limits ?? []).filter(row => row.type === 'TOKENS_LIMIT').map(row =>
        [period(row.unit === 3 ? row.number ?? 5 : row.unit === 6 ? (row.number ?? 7) * 24 : NaN), row.percentage]));
    }
    case 'openrouter': {
      const { data } = await get('/api/v1/credits');
      return money(data.total_credits - data.total_usage);
    }
    case 'deepseek': {
      const { balance_infos } = await get('/user/balance');
      return balance_infos.map(b => money(parseFloat(b.total_balance), b.currency)).filter(Boolean).join(' + ');
    }
    case 'moonshot': {
      const { data } = await get('/v1/users/me/balance');
      return money(parseFloat(data.available_balance), model.provider.endsWith('-cn') ? 'CNY' : 'USD');
    }
    case 'vercel': return money(parseFloat((await get('/v1/credits')).balance));
  }
}
