// Droits sur les données : tout télécharger, tout supprimer (RGPD, art. 15, 17 et 20).

async function all(env, sql, ...bind) {
  try {
    const { results } = await env.DB.prepare(sql).bind(...bind).all()
    return results
  } catch (e) {
    if (/no such table/i.test(e.message)) return []
    throw e
  }
}

async function run(env, sql, ...bind) {
  try {
    await env.DB.prepare(sql).bind(...bind).run()
  } catch (e) {
    if (!/no such table/i.test(e.message)) throw e
  }
}

const parse = value => { try { return JSON.parse(value) } catch { return value } }

export async function exportAccount(env, userId) {
  const rows = (sql) => all(env, sql, userId)
  const withJson = (list, ...keys) => list.map(row => ({ ...row, ...Object.fromEntries(keys.filter(k => row[k]).map(k => [k, parse(row[k])])) }))
  const connected = []
  for (const name of ['notion', 'jira', 'github', 'linear', 'google_calendar']) {
    if ((await rows(`SELECT user_id FROM ${name}_tokens WHERE user_id = ?`)).length) connected.push(name)
  }
  return {
    exportedAt: new Date().toISOString(),
    userId,
    plans: withJson(await rows('SELECT id, team_id, data, created_at, updated_at FROM plans WHERE user_id = ?'), 'data'),
    drafts: withJson(await rows('SELECT id, name, data, created_at, updated_at FROM drafts WHERE user_id = ?'), 'data'),
    copilotConversations: withJson(await rows('SELECT id, plan_id, title, messages, created_at FROM copilot_conversations WHERE user_id = ?'), 'messages'),
    notifications: await rows('SELECT type, title, detail, plan_id, created_at FROM notification_feed WHERE user_id = ?'),
    notificationPreferences: await rows('SELECT * FROM notification_prefs WHERE user_id = ?'),
    webhooks: await rows('SELECT url, events, enabled, created_at FROM webhooks WHERE user_id = ?'),
    signupAttribution: await rows('SELECT * FROM signup_attribution WHERE user_id = ?'),
    usage: await rows('SELECT used AS free_plans_used, is_pro FROM credits WHERE user_id = ?'),
    contractRecords: withJson(await rows('SELECT type, name, email, details, created_at FROM contract_requests WHERE user_id = ?'), 'details'),
    connectedIntegrations: connected
  }
}

// Efface les données personnelles d'un compte. Les plans d'équipe restent à l'équipe ; les
// preuves contractuelles (contract_requests) et la facturation chez Stripe sont conservées
// le temps imposé par la loi. Renvoie les plans supprimés.
export async function purgeAccount(env, userId) {
  const plans = await all(env, 'SELECT id FROM plans WHERE user_id = ? AND team_id IS NULL', userId)
  for (const { id } of plans) {
    for (const table of ['plan_versions', 'copilot_conversations', 'agent_tasks', 'notification_feed', 'shares']) {
      await run(env, `DELETE FROM ${table} WHERE plan_id = ?`, id)
    }
    await run(env, 'DELETE FROM plans WHERE id = ?', id)
  }
  for (const table of [
    'drafts', 'copilot_conversations', 'agent_tasks', 'notification_feed', 'notification_prefs', 'webhooks',
    'team_presence', 'signup_attribution', 'ai_usage', 'credits',
    'notion_tokens', 'jira_tokens', 'github_tokens', 'linear_tokens', 'google_calendar_tokens'
  ]) {
    await run(env, `DELETE FROM ${table} WHERE user_id = ?`, userId)
  }
  return plans.map(p => p.id)
}
