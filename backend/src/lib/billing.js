// Vie d'un abonnement Stripe : état, résiliation, rétractation, et les emails qui en font
// foi (le « support durable » exigé par le Code de la consommation).
import { sendEmail } from './email/resendClient'

const STRIPE_API = 'https://api.stripe.com/v1'
export const WITHDRAWAL_DAYS = 14
// Statuts Stripe qui gardent l'accès Pro (past_due : Stripe retente encore le prélèvement).
export const PRO_STATUSES = ['active', 'trialing', 'past_due']

async function stripe(env, method, path, params) {
  const res = await fetch(`${STRIPE_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {})
    },
    ...(params ? { body: new URLSearchParams(params).toString() } : {})
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error?.message || `Stripe ${res.status}`)
  return data
}

export async function getStripeCustomerId(env, userId) {
  const row = await env.DB.prepare('SELECT stripe_customer_id FROM credits WHERE user_id = ?').bind(userId).first()
  return row?.stripe_customer_id || null
}

export async function listLiveSubscriptions(env, customerId) {
  if (!customerId) return []
  const { data = [] } = await stripe(env, 'GET', `/subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=20`)
  return data.filter(s => PRO_STATUSES.includes(s.status))
}

export function describeSubscription(subscription, now = Date.now()) {
  if (!subscription) return null
  const item = subscription.items?.data?.[0]
  // Selon la version d'API Stripe, la fin de période est sur l'abonnement ou sur sa ligne.
  const end = subscription.current_period_end || item?.current_period_end || null
  const start = subscription.start_date || subscription.created
  const withdrawalUntil = start + WITHDRAWAL_DAYS * 86400
  return {
    id: subscription.id,
    status: subscription.status,
    interval: item?.price?.recurring?.interval || null,
    amount: item?.price?.unit_amount ?? null,
    currency: item?.price?.currency || 'eur',
    startedAt: new Date(start * 1000).toISOString(),
    currentPeriodEnd: end ? new Date(end * 1000).toISOString() : null,
    cancelAtPeriodEnd: !!subscription.cancel_at_period_end,
    withdrawalUntil: new Date(withdrawalUntil * 1000).toISOString(),
    canWithdraw: now <= withdrawalUntil * 1000
  }
}

export function setCancelAtPeriodEnd(env, subscriptionId, value) {
  return stripe(env, 'POST', `/subscriptions/${subscriptionId}`, { cancel_at_period_end: String(value) })
}

export function cancelNow(env, subscriptionId) {
  return stripe(env, 'DELETE', `/subscriptions/${subscriptionId}`)
}

export async function createPortalSession(env, customerId, returnUrl) {
  return stripe(env, 'POST', '/billing_portal/sessions', { customer: customerId, return_url: returnUrl })
}

// Montant à rembourser après rétractation : le prix payé, moins la part du service déjà
// fournie (le client a demandé l'accès immédiat à la commande, art. L221-25). En centimes.
export async function withdrawalRefund(env, subscription, now = Date.now()) {
  const { data = [] } = await stripe(env, 'GET', `/invoices?subscription=${encodeURIComponent(subscription.id)}&limit=1`)
  const paid = data[0]?.amount_paid ?? 0
  const info = describeSubscription(subscription, now)
  const start = Date.parse(info.startedAt)
  const end = info.currentPeriodEnd ? Date.parse(info.currentPeriodEnd) : null
  if (!paid || !end || end <= start) return { paid, used: 0, refund: paid }
  const used = Math.min(paid, Math.round(paid * Math.max(0, now - start) / (end - start)))
  return { paid, used, refund: paid - used }
}

// --- Preuve ---

async function ensureTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS contract_requests (id TEXT PRIMARY KEY, user_id TEXT, type TEXT NOT NULL,
     name TEXT, email TEXT, details TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`
  ).run()
}

export async function recordContractRequest(env, { userId = null, type, name = null, email = null, details = {} }) {
  const id = crypto.randomUUID()
  const insert = () => env.DB.prepare(
    'INSERT INTO contract_requests (id, user_id, type, name, email, details) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(id, userId, type, name, email, JSON.stringify(details)).run()
  try {
    await insert()
  } catch (e) {
    if (!/no such table/i.test(e.message)) throw e
    await ensureTable(env)
    await insert()
  }
  return id
}

// --- Emails ---

export const publisherEmail = env => env.BETA_FEEDBACK_TO || 'contact@digitalblueskye.com'

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function formatDate(iso, lang) {
  return new Date(iso).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' })
}

export function formatMoney(cents, lang, currency = 'eur') {
  return new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100)
}

// Renvoie false (sans échouer) si l'email n'a pas pu partir : l'acte reste enregistré.
export async function sendContractEmail(env, to, subject, lines) {
  if (!to) return false
  const html = `<div style="font-family:sans-serif;font-size:14px;line-height:1.6;color:#111">
${lines.filter(Boolean).map(line => `<p>${escapeHtml(line)}</p>`).join('\n')}
<p>VelocityLaunch</p></div>`
  try {
    const result = await sendEmail(env, { to, subject, html })
    return !result?.skipped
  } catch (e) {
    console.log(`[billing] email error: ${e.message}`)
    return false
  }
}

export function orderConfirmationLines(env, lang, subscription) {
  const info = describeSubscription(subscription)
  const price = info?.amount != null ? formatMoney(info.amount, lang, info.currency) : ''
  const yearly = info?.interval === 'year'
  const app = env.APP_URL
  return lang === 'en' ? [
    'Thank you for subscribing to VelocityLaunch Pro. This email confirms your contract.',
    `Plan: Pro, ${yearly ? 'yearly' : 'monthly'}${price ? `, ${price} per ${yearly ? 'year' : 'month'}` : ''}.`,
    'The subscription renews automatically for the same period until you cancel it.',
    `Cancel at any time: ${app}/resilier (access continues until the end of the paid period).`,
    `If you are a consumer, you may withdraw within ${WITHDRAWAL_DAYS} days: ${app}/retractation. As you asked for immediate access, the part of the service already provided is then deducted from the refund.`,
    `Terms of sale in force at your order: ${app}/cgv`
  ] : [
    'Merci pour votre abonnement VelocityLaunch Pro. Cet email confirme votre contrat.',
    `Offre : Pro, ${yearly ? 'annuelle' : 'mensuelle'}${price ? `, ${price} par ${yearly ? 'an' : 'mois'}` : ''}.`,
    'L\'abonnement se renouvelle automatiquement pour la même durée tant que vous ne le résiliez pas.',
    `Résilier à tout moment : ${app}/resilier (l'accès continue jusqu'à la fin de la période payée).`,
    `Si vous êtes consommateur, vous pouvez vous rétracter pendant ${WITHDRAWAL_DAYS} jours : ${app}/retractation. Comme vous avez demandé l'accès immédiat, la part du service déjà fournie est alors déduite du remboursement.`,
    `Conditions générales de vente applicables à votre commande : ${app}/cgv`
  ]
}

// Information avant reconduction d'un abonnement annuel (art. L215-1) : entre trois mois et
// un mois avant l'échéance. Envoyée ici 45 jours avant, une seule fois par période.
export async function sendRenewalNotices(env, now = Date.now()) {
  if (!env.STRIPE_SECRET_KEY) return
  let after = ''
  for (let page = 0; page < 20; page++) {
    const { data = [], has_more: more } = await stripe(env, 'GET', `/subscriptions?status=active&limit=100&expand[]=data.customer${after}`)
    for (const subscription of data) {
      const info = describeSubscription(subscription, now)
      if (info.interval !== 'year' || info.cancelAtPeriodEnd || !info.currentPeriodEnd) continue
      const days = (Date.parse(info.currentPeriodEnd) - now) / 86400000
      if (days > 45 || days <= 31) continue
      const marker = `${subscription.id}:${info.currentPeriodEnd}`
      const sent = await env.DB.prepare("SELECT id FROM contract_requests WHERE type = 'renewal_notice' AND details LIKE ?")
        .bind(`%${marker}%`).first().catch(() => null)
      if (sent) continue
      const email = subscription.customer?.email
      const lang = subscription.metadata?.lang === 'en' ? 'en' : 'fr'
      const end = formatDate(info.currentPeriodEnd, lang)
      const price = info.amount != null ? formatMoney(info.amount, lang, info.currency) : ''
      const ok = await sendContractEmail(env, email,
        lang === 'en' ? `Your yearly subscription renews on ${end}` : `Votre abonnement annuel se renouvelle le ${end}`,
        lang === 'en'
          ? [`Your VelocityLaunch Pro yearly subscription renews automatically on ${end}${price ? ` for ${price}` : ''}.`, `If you do not want to renew, cancel before that date: ${env.APP_URL}/resilier`]
          : [`Votre abonnement annuel VelocityLaunch Pro sera reconduit automatiquement le ${end}${price ? ` pour ${price}` : ''}.`, `Si vous ne souhaitez pas le reconduire, résiliez-le avant cette date : ${env.APP_URL}/resilier`])
      if (ok) await recordContractRequest(env, { type: 'renewal_notice', email, details: { marker } })
    }
    if (!more || !data.length) break
    after = `&starting_after=${data[data.length - 1].id}`
  }
}
