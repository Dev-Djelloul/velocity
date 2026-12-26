// Quotas appliqués par le serveur. Le site les affiche, mais c'est ici qu'ils sont tenus :
// chaque appel IA coûte, et un compte peut appeler l'API sans passer par le site.
export const FREE_PLAN_LIMIT = 3

// Appels IA par compte, modifiables sans changer le code (variables du Worker).
const DEFAULTS = {
  AI_DAILY_LIMIT_FREE: 40,
  AI_MONTHLY_LIMIT_FREE: 200,
  AI_DAILY_LIMIT_PRO: 300,
  AI_MONTHLY_LIMIT_PRO: 3000
}

function limit(env, name) {
  const value = Number(env[name])
  return Number.isInteger(value) && value >= 0 ? value : DEFAULTS[name]
}

async function ensureTable(env) {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS ai_usage (user_id TEXT NOT NULL, period TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, period))'
  ).run()
}

// Une seule requête qui n'incrémente que sous la limite : des appels simultanés ne peuvent
// pas la dépasser.
async function take(env, userId, period, max) {
  if (max < 1) return false
  const statement = () => env.DB.prepare(
    `INSERT INTO ai_usage (user_id, period, count) VALUES (?, ?, 1)
     ON CONFLICT(user_id, period) DO UPDATE SET count = count + 1 WHERE count < ?`
  ).bind(userId, period, max).run()
  let result
  try {
    result = await statement()
  } catch (e) {
    // Table pas encore créée (migration non appliquée à la base) : on la crée.
    if (!/no such table/i.test(e.message)) throw e
    await ensureTable(env)
    result = await statement()
  }
  return result.meta.changes > 0
}

async function giveBack(env, userId, period) {
  await env.DB.prepare('UPDATE ai_usage SET count = count - 1 WHERE user_id = ? AND period = ? AND count > 0')
    .bind(userId, period).run()
}

// Compte un appel IA. Renvoie null s'il est autorisé, sinon 'day' ou 'month'.
export async function takeAiCall(env, userId, isPro, now = new Date()) {
  const tier = isPro ? 'PRO' : 'FREE'
  const day = `d:${now.toISOString().slice(0, 10)}`
  const month = `m:${now.toISOString().slice(0, 7)}`
  if (!(await take(env, userId, day, limit(env, `AI_DAILY_LIMIT_${tier}`)))) return 'day'
  if (!(await take(env, userId, month, limit(env, `AI_MONTHLY_LIMIT_${tier}`)))) {
    await giveBack(env, userId, day)
    return 'month'
  }
  return null
}

// Limite journalière d'une route publique (par adresse IP, ou globale).
export async function takeRequest(env, key, max, now = new Date()) {
  return take(env, key, `d:${now.toISOString().slice(0, 10)}`, max)
}

// Réserve un des plans gratuits avant de générer. false : les 3 sont déjà utilisés.
export async function takeFreePlan(env, userId) {
  const result = await env.DB.prepare(
    `INSERT INTO credits (user_id, used, updated_at) VALUES (?, 1, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET used = used + 1, updated_at = datetime('now') WHERE used < ?`
  ).bind(userId, FREE_PLAN_LIMIT).run()
  return result.meta.changes > 0
}
