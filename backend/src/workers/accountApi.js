// Routes du compte et de l'abonnement : commande, résiliation, rétractation, export et
// suppression des données. `auth` est nul pour la seule route publique (/contract-requests).
import { CORS_HEADERS } from './cors'
import * as db from '../lib/db'
import { createCheckoutSession } from '../lib/stripe'
import { getUserProfile, deleteClerkUser } from '../lib/clerk'
import { exportAccount, purgeAccount } from '../lib/account'
import { takeRequest } from '../lib/quota'
import {
  WITHDRAWAL_DAYS, getStripeCustomerId, listLiveSubscriptions, describeSubscription, setCancelAtPeriodEnd,
  cancelNow, createPortalSession, withdrawalRefund, recordContractRequest, sendContractEmail, publisherEmail,
  formatDate, formatMoney
} from '../lib/billing'

export const TERMS_VERSION = '2026-12-26'
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: CORS_HEADERS })
const readBody = request => request.json().catch(() => ({}))
const clean = (value, max) => String(value || '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)

async function identity(env, auth) {
  const profile = auth.dev ? null : await getUserProfile(env, auth.userId)
  return { email: profile?.email || null, name: profile?.name || null }
}

async function currentSubscription(env, userId) {
  const customerId = await getStripeCustomerId(env, userId)
  const [subscription] = await listLiveSubscriptions(env, customerId)
  return { customerId, subscription }
}

// Ferme tous les abonnements puis efface les données. Si Stripe ne répond pas, rien n'est
// supprimé : on ne doit jamais effacer un compte qui continue d'être prélevé.
export async function closeAccount(env, userId) {
  const customerId = await getStripeCustomerId(env, userId)
  for (const subscription of await listLiveSubscriptions(env, customerId)) await cancelNow(env, subscription.id)
  const planIds = await purgeAccount(env, userId)
  if (env.PLAN_COLLAB) {
    await Promise.allSettled(planIds.map(id => env.PLAN_COLLAB.get(env.PLAN_COLLAB.idFromName(id))
      .fetch('https://collab.internal/', { method: 'DELETE' })))
  }
}

async function checkout(request, env, auth) {
  // Les ventes restent fermées tant que l'éditeur ne les a pas ouvertes (voir wrangler.toml).
  if (env.SALES_ENABLED !== 'true') return json({ error: 'sales_closed' }, 503)
  const { successUrl, cancelUrl, interval, acceptTerms, immediateAccess, lang } = await readBody(request)
  if (!successUrl || !cancelUrl) return json({ error: 'successUrl and cancelUrl required' }, 400)
  if (acceptTerms !== true || immediateAccess !== true) return json({ error: 'consent_required' }, 400)
  // Sans prix annuel configuré, on refuse : facturer au mois ce qui a été commandé à l'année
  // ne serait pas le contrat accepté.
  if (interval === 'year' && !env.STRIPE_PRICE_ID_YEARLY) return json({ error: 'interval_unavailable' }, 400)
  const { customerId, subscription } = await currentSubscription(env, auth.userId)
  if (subscription) return json({ error: 'already_subscribed' }, 409)
  const { email, name } = await identity(env, auth)
  await recordContractRequest(env, {
    userId: auth.userId, type: 'order_consent', name, email,
    details: { termsVersion: TERMS_VERSION, interval: interval === 'year' ? 'year' : 'month', acceptTerms: true, immediateAccess: true }
  })
  const session = await createCheckoutSession(env, {
    userId: auth.userId, email, customerId, successUrl, cancelUrl, interval, lang, termsVersion: TERMS_VERSION
  })
  return json({ url: session.url })
}

// Résiliation (art. L215-1-1) : prend effet à la fin de la période payée.
async function cancel(request, env, auth) {
  const { lang = 'fr' } = await readBody(request)
  const { subscription } = await currentSubscription(env, auth.userId)
  if (!subscription) return json({ error: 'no_subscription' }, 404)
  const updated = describeSubscription(await setCancelAtPeriodEnd(env, subscription.id, true))
  const endsAt = updated.currentPeriodEnd || describeSubscription(subscription).currentPeriodEnd
  const { email, name } = await identity(env, auth)
  await recordContractRequest(env, { userId: auth.userId, type: 'cancel', name, email, details: { subscription: subscription.id, endsAt } })
  const end = endsAt ? formatDate(endsAt, lang) : null
  const emailSent = await sendContractEmail(env, email,
    lang === 'en' ? 'Your cancellation is confirmed' : 'Confirmation de votre résiliation',
    lang === 'en'
      ? [`We received your cancellation on ${formatDate(new Date().toISOString(), lang)}.`, `Contract: VelocityLaunch Pro (${subscription.id}).`, end && `It ends on ${end}. You keep Pro access until then and will not be charged again.`]
      : [`Nous avons reçu votre résiliation le ${formatDate(new Date().toISOString(), lang)}.`, `Contrat : VelocityLaunch Pro (${subscription.id}).`, end && `Il prend fin le ${end}. Vous gardez l'accès Pro jusque-là et ne serez plus prélevé·e.`])
  return json({ endsAt, emailSent })
}

async function resume(env, auth) {
  const { subscription } = await currentSubscription(env, auth.userId)
  if (!subscription) return json({ error: 'no_subscription' }, 404)
  await setCancelAtPeriodEnd(env, subscription.id, false)
  await recordContractRequest(env, { userId: auth.userId, type: 'resume', details: { subscription: subscription.id } })
  return json({ ok: true })
}

// Rétractation (art. L221-18 et L221-21) : fin immédiate. Le remboursement est calculé ici
// mais exécuté par l'éditeur dans Stripe, qui en est prévenu : aucun argent ne part seul.
async function withdraw(request, env, auth) {
  const { lang = 'fr' } = await readBody(request)
  const { subscription } = await currentSubscription(env, auth.userId)
  if (!subscription) return json({ error: 'no_subscription' }, 404)
  if (!describeSubscription(subscription).canWithdraw) return json({ error: 'withdrawal_expired' }, 409)
  const amounts = await withdrawalRefund(env, subscription)
  await cancelNow(env, subscription.id)
  const customerId = await getStripeCustomerId(env, auth.userId)
  await db.setPro(env, auth.userId, false, customerId)
  const { email, name } = await identity(env, auth)
  await recordContractRequest(env, { userId: auth.userId, type: 'withdraw', name, email, details: { subscription: subscription.id, ...amounts } })
  const refund = formatMoney(amounts.refund, lang)
  const emailSent = await sendContractEmail(env, email,
    lang === 'en' ? 'Your withdrawal is confirmed' : 'Confirmation de votre rétractation',
    lang === 'en'
      ? [`We received your withdrawal on ${formatDate(new Date().toISOString(), lang)}.`, `Contract: VelocityLaunch Pro (${subscription.id}). It ends now.`, `Refund due: ${refund}, paid within ${WITHDRAWAL_DAYS} days to the card used for payment.`]
      : [`Nous avons reçu votre rétractation le ${formatDate(new Date().toISOString(), lang)}.`, `Contrat : VelocityLaunch Pro (${subscription.id}). Il prend fin immédiatement.`, `Remboursement dû : ${refund}, versé sous ${WITHDRAWAL_DAYS} jours sur la carte utilisée pour le paiement.`])
  await sendContractEmail(env, publisherEmail(env), `[Action requise] Rembourser ${formatMoney(amounts.refund, 'fr')}`, [
    'Une rétractation vient d\'être exercée. Effectuez le remboursement dans Stripe sous 14 jours.',
    `Client : ${name || ''} ${email || auth.userId}`,
    `Abonnement : ${subscription.id} · Payé : ${formatMoney(amounts.paid, 'fr')} · Déjà fourni : ${formatMoney(amounts.used, 'fr')} · À rembourser : ${formatMoney(amounts.refund, 'fr')}`
  ])
  return json({ refund: amounts.refund, emailSent })
}

// Résiliation ou rétractation sans connexion (compte perdu, par exemple) : la demande est
// enregistrée, transmise à l'éditeur et accusée par email.
async function publicRequest(request, env) {
  const body = await readBody(request)
  if (body.website) return json({ ok: true }) // champ piège pour les robots
  const type = body.type === 'withdraw' ? 'withdraw' : body.type === 'cancel' ? 'cancel' : null
  const name = clean(body.name, 100)
  const email = clean(body.email, 200)
  const reference = clean(body.reference, 200)
  const lang = body.lang === 'en' ? 'en' : 'fr'
  if (!type || !name || !EMAIL_PATTERN.test(email)) return json({ error: 'invalid_request' }, 400)
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  if (!(await takeRequest(env, `ip:${ip}`, 5)) || !(await takeRequest(env, 'contract-requests', 200))) {
    return json({ error: 'too_many_requests' }, 429)
  }
  await recordContractRequest(env, { type: `${type}_request`, name, email, details: { reference } })
  const label = type === 'withdraw' ? (lang === 'en' ? 'withdrawal' : 'rétractation') : (lang === 'en' ? 'cancellation' : 'résiliation')
  const when = formatDate(new Date().toISOString(), lang)
  const sent = await sendContractEmail(env, publisherEmail(env), `[Action requise] Demande de ${type === 'withdraw' ? 'rétractation' : 'résiliation'}`, [
    `Demande reçue le ${formatDate(new Date().toISOString(), 'fr')} sans connexion : à traiter dans Stripe.`,
    `Nom : ${name}`, `Email : ${email}`, `Référence : ${reference || 'non précisée'}`
  ])
  if (!sent) return json({ error: 'email_not_configured' }, 503)
  const emailSent = await sendContractEmail(env, email,
    lang === 'en' ? `We received your ${label}` : `Nous avons reçu votre ${label}`,
    lang === 'en'
      ? [`Hello ${name},`, `We received your ${label} request on ${when}. Keep this email as proof. We will confirm its effective date.`, 'If you did not send this request, you can ignore this message.']
      : [`Bonjour ${name},`, `Nous avons reçu votre demande de ${label} le ${when}. Conservez cet email comme preuve. Nous vous confirmerons sa date d'effet.`, 'Si vous n\'êtes pas à l\'origine de cette demande, ignorez ce message.'])
  return json({ ok: true, emailSent })
}

export async function handleAccountApi(request, env, url, auth) {
  const { pathname } = url
  const method = request.method

  if (pathname === '/contract-requests' && method === 'POST') return publicRequest(request, env)
  if (!auth) return null

  if (pathname === '/checkout' && method === 'POST') return checkout(request, env, auth).catch(billingError)
  if (pathname === '/subscription' && method === 'GET') {
    return currentSubscription(env, auth.userId)
      .then(async ({ customerId, subscription }) => json({
        isPro: (await db.getCredits(env, auth.userId)).isPro,
        billing: !!customerId,
        subscription: describeSubscription(subscription)
      }))
      .catch(billingError)
  }
  if (pathname === '/subscription/cancel' && method === 'POST') return cancel(request, env, auth).catch(billingError)
  if (pathname === '/subscription/resume' && method === 'POST') return resume(env, auth).catch(billingError)
  if (pathname === '/subscription/withdraw' && method === 'POST') return withdraw(request, env, auth).catch(billingError)
  if (pathname === '/subscription/portal' && method === 'POST') {
    const { returnUrl } = await readBody(request)
    const customerId = await getStripeCustomerId(env, auth.userId)
    if (!customerId) return json({ error: 'no_subscription' }, 404)
    return createPortalSession(env, customerId, returnUrl || env.APP_URL)
      .then(session => json({ url: session.url }))
      .catch(billingError)
  }
  if (pathname === '/account/export' && method === 'GET') return json(await exportAccount(env, auth.userId))
  if (pathname === '/account' && method === 'DELETE') {
    try {
      await closeAccount(env, auth.userId)
      if (!auth.dev) await deleteClerkUser(env, auth.userId)
    } catch (e) {
      console.log(`[account] deletion error: ${e.message}`)
      return json({ error: 'deletion_failed' }, 502)
    }
    return json({ ok: true })
  }
  return null
}

function billingError(e) {
  console.log(`[billing] error: ${e.message}`)
  return json({ error: 'billing_unavailable' }, 502)
}
