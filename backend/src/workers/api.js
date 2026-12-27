import * as db from '../lib/db'
import { verifyWebhookSignature } from '../lib/stripe'
import { verifyClerkWebhook, listUserOrganizationMemberships, listOrganizationMembers, deleteOrganization, TEAM_SPACE_LIMITS, getUserProfile } from '../lib/clerk'
import { AuthError, authenticate, isPublicRoute, memberTeams, requireTeam, requireTeamAdmin, planAccess, requirePlan, seal, unseal } from '../lib/auth'
import { generateTableWithAI } from '../lib/ai/tableClient'
import { generateTableFromPrompt } from '../lib/generator/tableFallback'
import { generateVeilleWithAI } from '../lib/ai/veilleClient'
import { generateVeilleFallback } from '../lib/generator/veilleFallback'
import { generateBenchmarksWithAI } from '../lib/ai/benchmarksClient'
import { generateBenchmarksFallback } from '../lib/generator/benchmarksFallback'
import { generateEditorialWithAI } from '../lib/ai/editorialClient'
import { generateEditorialFallback } from '../lib/generator/editorialFallback'
import { generateAdvertisingWithAI, reconcileAdvertisingBudget } from '../lib/ai/advertisingClient'
import { generateAdvertisingFallback } from '../lib/generator/advertisingFallback'
import { generateRgpdWithAI } from '../lib/ai/rgpdClient'
import { generateRgpdFallback } from '../lib/generator/rgpdFallback'
import { AGENT_RUNNERS } from '../lib/ai/agentClient'
import { runCopilotChat } from '../lib/ai/copilotClient'
import { generateDailyTip } from '../lib/ai/dailyTipClient'
import { generateWeeklySummary } from '../lib/ai/weeklySummaryClient'
import { translateTexts, TRANSLATE_LIMITS } from '../lib/ai/translateClient'
import { recordUsage } from '../lib/ai/usageTracker'
import { takeAiCall } from '../lib/quota'
import { CORS_HEADERS } from './cors'
import { handleAccountApi, closeAccount } from './accountApi'
import { PRO_STATUSES, listLiveSubscriptions, recordContractRequest, sendContractEmail, orderConfirmationLines } from '../lib/billing'
import { buildAuthorizeUrl, exchangeCode, createPlanPage, syncStoriesToNotion } from '../lib/notion/notionClient'
import * as jira from '../lib/jira/jiraClient'
import * as linear from '../lib/linear/linearClient'
import * as googleCalendar from '../lib/google/googleCalendarClient'
import * as github from '../lib/github/githubClient'
import { sendEmail, agentDoneEmail, extractHighlights, AGENT_TYPE_LABELS, mentionEmail, feedNotificationContent, betaFeedbackEmail } from '../lib/email/resendClient'
import { sendSlackMessage, agentDoneSlackMessage, mentionSlackMessage } from '../lib/slack/slackClient'
import { triggerWebhooks, generateSecret } from '../lib/webhooks/webhookClient'
import { generatePlanOgImage } from '../lib/og/ogImage'

// Email + Slack best-effort à la fin d'une génération IA (veille, benchmarks, calendriers,
// RGPD, tableau IA, ou agent async) — deux canaux indépendants (un utilisateur peut n'activer
// que l'un des deux) ; n'échoue jamais la réponse HTTP, même si un envoi rate.
async function createFeedNotification(env, userId, lang, taskType, plan, output) {
  const { title, detail } = feedNotificationContent(taskType, output, lang)
  const { teamId } = plan?.id ? await db.getPlanOwnerAndTeam(env, plan.id) : { teamId: null }
  await db.createNotification(env, { userId, type: taskType, title, detail, planId: plan?.id || null, teamId })
}

async function notifyGenerationDone(env, userId, plan, lang, taskType, output) {
  if (!userId) { console.log(`[notify] skipped (${taskType}): no userId`); return }
  const resolvedLang = lang || plan?.language || 'fr'

  // Canal indépendant des préférences email/Slack ci-dessous (pas de ligne notification_prefs
  // nécessaire) — déclenché avant le early-return sur prefs manquantes.
  await triggerWebhooks(env, userId, 'generation.completed', {
    taskType,
    planId: plan?.id || null,
    productName: plan?.product?.name || null
  })

  // Centre de notifications in-app : toujours créé, indépendamment des préférences
  // email/Slack ci-dessous (celles-ci ne gouvernent que l'envoi externe).
  await createFeedNotification(env, userId, resolvedLang, taskType, plan, output).catch(() => {})

  const prefs = await db.getNotificationPrefs(env, userId).catch(() => null)
  if (!prefs) { console.log(`[notify] skipped (${taskType}): no prefs`); return }

  if (prefs.agent_done && prefs.email) {
    try {
      const { subject, html } = agentDoneEmail(resolvedLang, {
        productName: plan?.product?.name,
        classification: plan?.classification,
        taskType,
        output,
        appUrl: env.APP_URL
      })
      await sendEmail(env, { to: prefs.email, subject, html })
    } catch (e) { console.log(`[notify] email error (${taskType}): ${e.message}`) }
  }

  if (prefs.slack_enabled && prefs.slack_webhook_url) {
    try {
      const en = resolvedLang === 'en'
      const typeLabel = AGENT_TYPE_LABELS[taskType]?.[en ? 'en' : 'fr'] || taskType
      const highlights = extractHighlights(taskType, output, en)
      const msg = agentDoneSlackMessage(resolvedLang, { productName: plan?.product?.name, taskType, typeLabel, highlights, appUrl: env.APP_URL })
      await sendSlackMessage(prefs.slack_webhook_url, msg)
    } catch (e) { console.log(`[notify] slack error (${taskType}): ${e.message}`) }
  }
}

function flattenStories(roadmap) {
  return (roadmap?.sprints || []).flatMap(sp => sp.stories || [])
}

function flattenDoneStoryIds(roadmap) {
  return flattenStories(roadmap).filter(s => s.status === 'done').map(s => s.id)
}

const AGENT_TASK_TYPES = Object.keys(AGENT_RUNNERS)

function genTaskId() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 20)
}

export { CORS_HEADERS }

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS })
}

// Retour d'un fournisseur OAuth (route publique) : le code d'autorisation n'est pas échangé
// ici. Il repart chiffré vers le site, qui le confirme avec la session de la personne
// connectée (/oauth/complete). Sans cela, n'importe qui pouvait rattacher son compte
// Notion/GitHub à celui d'un autre, ou faire rattacher le compte d'un autre au sien.
async function oauthCallback(request, env, url, provider) {
  const code = url.searchParams.get('code')
  const state = await unseal(request, env, url.searchParams.get('state') || '')
  const appUrl = env.APP_URL || '/'
  const flag = provider === 'google-calendar' ? 'googleCalendar' : provider
  if (!code || state?.provider !== provider) return Response.redirect(`${appUrl}?${flag}=error`, 302)
  const ticket = await seal(request, env, { userId: state.userId, provider, code }, 300)
  return Response.redirect(`${appUrl}?oauth_ticket=${ticket}`, 302)
}

async function authorizeState(request, env, auth, provider) {
  return seal(request, env, { userId: auth.userId, provider }, 600)
}

const OAUTH_COMPLETERS = {
  notion: async (env, userId, code) => db.saveNotionToken(env, userId, await exchangeCode(env, code)),
  jira: async (env, userId, code) => db.saveJiraToken(env, userId, await jira.exchangeCode(env, code)),
  github: async (env, userId, code) => db.saveGithubToken(env, userId, await github.exchangeCode(env, code)),
  'google-calendar': async (env, userId, code) => {
    const tokenData = await googleCalendar.exchangeCode(env, code)
    if (!tokenData.refreshToken) throw new Error('no_refresh_token')
    await db.saveGoogleCalendarToken(env, userId, tokenData)
  }
}

// Route /plans, /drafts, /credits, /shares — stockage serveur par utilisateur
// (remplace le localStorage côté client une fois connecté). Retourne `null` si
// le chemin ne correspond à aucune de ces routes, pour laisser le fetch principal
// retomber sur la génération de plan.
// Routes qui déclenchent un appel IA : comptées par compte (voir lib/quota.js).
const AI_ROUTES = new Set([
  '/generate-table', '/generate-veille', '/generate-benchmarks', '/generate-editorial',
  '/generate-advertising', '/generate-rgpd', '/copilot/chat', '/translate',
  '/weekly-summary', '/agents/enqueue'
])
// Un corps démesuré ferait un appel IA démesuré (et coûteux).
const AI_BODY_LIMIT = 2 * 1024 * 1024

export async function handleApi(request, env, url) {
  try {
    const auth = isPublicRoute(request.method, url.pathname) ? null : await authenticate(request, env)
    if (auth && request.method === 'POST' && AI_ROUTES.has(url.pathname)) {
      if ((await request.clone().arrayBuffer()).byteLength > AI_BODY_LIMIT) return json({ error: 'payload_too_large' }, 413)
      const { isPro } = await db.getCredits(env, auth.userId)
      const scope = await takeAiCall(env, auth.userId, isPro)
      if (scope) return json({ error: 'ai_quota', scope }, 429)
    }
    return (await handleAccountApi(request, env, url, auth)) || await routeApi(request, env, url, auth)
  } catch (e) {
    if (e instanceof AuthError) return json({ error: e.code }, e.status)
    throw e
  }
}

// `auth` ({ userId, dev }) n'est nul que pour les routes publiques (voir isPublicRoute).
// Les userId envoyés par le navigateur sont ignorés.
async function routeApi(request, env, url, auth) {
  const { pathname, searchParams } = url
  const method = request.method

  if (pathname === '/plans' && method === 'GET') {
    const teamId = searchParams.get('teamId') || null
    if (teamId) await requireTeam(env, auth, teamId)
    return json(await db.listPlans(env, auth.userId, teamId))
  }

  if (pathname === '/plans' && method === 'POST') {
    const { plan, teamId, skipVersion } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    // Un plan déjà enregistré garde son espace (voir /plans/:id/move pour en changer) ; un
    // nouveau ne peut naître que dans un espace dont la personne est membre.
    const existing = plan.id ? await db.getPlanOwnerAndTeam(env, plan.id) : null
    const isStored = !!existing?.userId
    if (isStored && (await planAccess(env, auth, plan.id)) !== 'ok') return json({ error: 'forbidden' }, 403)
    const targetTeam = isStored ? existing.teamId : ((plan.id ? plan.team_id : teamId) || null)
    if (!isStored && targetTeam) await requireTeam(env, auth, targetTeam)
    // Diff roadmap avant/après pour l'événement webhook story.completed — coût d'une lecture
    // supplémentaire seulement si l'utilisateur a effectivement un webhook sur cet événement,
    // pour ne pas ralentir l'enregistrement (le chemin chaud) dans le cas commun sans webhook.
    if (plan.id) {
      const storyHooks = await db.getWebhooksForEvent(env, userId, 'story.completed').catch(() => [])
      if (storyHooks.length) {
        const previous = await db.getPlan(env, plan.id).catch(() => null)
        const doneBefore = new Set(flattenDoneStoryIds(previous?.roadmap))
        for (const story of flattenStories(plan.roadmap)) {
          if (story.status === 'done' && !doneBefore.has(story.id)) {
            await triggerWebhooks(env, userId, 'story.completed', {
              planId: plan.id,
              productName: plan.product?.name || null,
              storyId: story.id,
              storyTitle: story.title
            })
          }
        }
      }
    }
    const saved = await db.upsertPlan(env, userId, { ...plan, team_id: targetTeam }, targetTeam)
    // Best-effort, comme la vérification de webhooks ci-dessus : un instantané raté ne doit
    // jamais faire échouer l'enregistrement lui-même (le chemin chaud).
    if (!skipVersion) await db.snapshotPlanVersion(env, userId, saved.id, saved).catch(() => {})
    return json(saved)
  }

  // Recherche de photos libres de droit (couverture de plan, voir CoverPicker.jsx) — proxy
  // côté serveur pour ne jamais exposer PEXELS_API_KEY au navigateur. Ne renvoie que ce dont
  // le sélecteur a besoin (pas la réponse Pexels brute) : url d'aperçu, url pleine résolution
  // à utiliser comme couverture, et l'attribution (nom + lien du photographe), obligatoire
  // par les conditions d'utilisation de Pexels.
  if (pathname === '/pexels/search' && method === 'GET') {
    if (!env.PEXELS_API_KEY) return json({ error: 'pexels_not_configured' }, 501)
    const query = searchParams.get('query')
    if (!query) return json({ error: 'query required' }, 400)
    const page = searchParams.get('page') || '1'
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=24&page=${page}&orientation=landscape`,
      { headers: { Authorization: env.PEXELS_API_KEY } }
    )
    if (!res.ok) return json({ error: 'pexels_request_failed' }, 502)
    const data = await res.json()
    return json({
      page: data.page,
      totalResults: data.total_results,
      photos: (data.photos || []).map(p => ({
        id: p.id,
        thumbUrl: p.src.medium,
        fullUrl: p.src.large2x,
        width: p.width,
        height: p.height,
        alt: p.alt || '',
        photographer: p.photographer,
        photographerUrl: p.photographer_url
      }))
    })
  }

  // Conseil du jour du dashboard (voir DashboardHome.jsx) — généré par IA, mis en cache
  // 15 minutes dans le KV AI_USAGE (régénération "paresseuse" : au premier appel après
  // expiration, pas de cron dédié — le dashboard n'est de toute façon consulté qu'en étant
  // connecté). Un échec de génération renvoie le tip encore en cache (même expiré) plutôt
  // qu'une erreur, pour ne jamais casser l'affichage du dashboard.
  if (pathname === '/tip-of-the-day' && method === 'GET') {
    const cacheKey = 'tip_of_the_day'
    const TTL_MS = 15 * 60 * 1000
    const cached = env.AI_USAGE ? await env.AI_USAGE.get(cacheKey, 'json') : null
    if (cached && (Date.now() - cached.generatedAt) < TTL_MS) {
      return json(cached)
    }
    try {
      const tip = await generateDailyTip(env)
      const payload = { theme: tip.theme, tipFr: tip.tip_fr, tipEn: tip.tip_en, generatedAt: Date.now() }
      if (env.AI_USAGE) await env.AI_USAGE.put(cacheKey, JSON.stringify(payload), { expirationTtl: 20 * 60 })
      return json(payload)
    } catch (err) {
      if (cached) return json(cached)
      return json({ error: 'tip_generation_failed' }, 502)
    }
  }

  // Résumé hebdomadaire cross-plans pour la carte "Nova" du Dashboard principal (voir
  // dashboard.resumeSquare / DashboardWeeklySummary.jsx) — Pro uniquement, comme
  // l'agrégation cross-espaces elle-même (fetchAllPlansAggregated côté client, dont ces
  // stats sont dérivées) : en gratuit il n'y a de toute façon qu'un seul espace visible.
  if (pathname === '/weekly-summary' && method === 'POST') {
    const body = await request.json().catch(() => ({}))
    const { lang, stats } = body
    const userId = auth.userId
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    try {
      const result = await generateWeeklySummary(env, { stats, lang })
      return json({ summary: result.summary })
    } catch {
      return json({ error: 'weekly_summary_failed' }, 502)
    }
  }

  // Octroi manuel du Pro — pour les testeurs beta qui donnent du feedback en échange d'un
  // accès gratuit (voir le plan de lancement), en attendant un vrai mécanisme de coupon
  // Stripe. Protégé par un secret partagé (env.ADMIN_SECRET) plutôt qu'une authentification
  // complète : usage occasionnel, à la main, pas une surface d'admin exposée dans l'UI.
  if (pathname === '/admin/grant-pro' && method === 'POST') {
    if (!env.ADMIN_SECRET) return json({ error: 'admin_not_configured' }, 501)
    const body = await request.json().catch(() => ({}))
    if (body.secret !== env.ADMIN_SECRET) return json({ error: 'unauthorized' }, 401)
    if (!body.userId) return json({ error: 'userId required' }, 400)
    await db.setPro(env, body.userId, body.isPro !== false, null)
    return json({ ok: true, userId: body.userId, isPro: body.isPro !== false })
  }

  if (pathname === '/beta-feedback' && method === 'POST') {
    if (!env.RESEND_API_KEY || !env.RESEND_FROM) return json({ error: 'email_not_configured' }, 503)
    const raw = await request.text()
    if (raw.length > 100000) return json({ error: 'payload_too_large' }, 413)
    let feedback
    try { feedback = JSON.parse(raw || '{}') } catch { return json({ error: 'invalid_payload' }, 400) }
    if (!feedback || typeof feedback !== 'object' || Array.isArray(feedback)) return json({ error: 'invalid_payload' }, 400)
    if (feedback.website) return json({ ok: true })
    if (!feedback.name || typeof feedback.name !== 'string') return json({ error: 'name_required' }, 400)
    const destination = env.BETA_FEEDBACK_TO || 'contact@digitalblueskye.com'
    const email = betaFeedbackEmail(feedback)
    try {
      await sendEmail(env, { to: destination, ...email })
      return json({ ok: true })
    } catch {
      return json({ error: 'email_send_failed' }, 502)
    }
  }

  // Consultation du canal d'acquisition des inscriptions (voir /webhooks/clerk plus bas) —
  // même protection que /admin/grant-pro, en GET puisqu'il n'y a rien à modifier ici.
  if (pathname === '/admin/attribution' && method === 'GET') {
    if (!env.ADMIN_SECRET) return json({ error: 'admin_not_configured' }, 501)
    if (searchParams.get('secret') !== env.ADMIN_SECRET) return json({ error: 'unauthorized' }, 401)
    const userId = searchParams.get('userId')
    if (userId) {
      const entry = await db.getSignupAttribution(env, userId)
      if (entry && env.CLERK_SECRET_KEY) Object.assign(entry, await getUserProfile(env, entry.user_id) || {})
      return json(entry)
    }
    const entries = await db.listSignupAttribution(env)
    // Enrichit avec l'email Clerk (jamais stocké localement, voir getUserEmail) : sans ça
    // la liste ne montre que des user_id Clerk opaques, illisibles pour savoir "qui" s'est
    // inscrit par quel canal (retour utilisateur). Best-effort, en parallèle plutôt qu'en
    // série vu le nombre d'entrées potentiel (jusqu'à 100).
    if (env.CLERK_SECRET_KEY) {
      await Promise.all(entries.map(async e => { Object.assign(e, await getUserProfile(env, e.user_id) || {}) }))
    }
    return json(entries)
  }

  if (pathname === '/plan-versions' && method === 'GET') {
    const planId = searchParams.get('planId')
    if (!planId) return json({ error: 'planId required' }, 400)
    const access = await planAccess(env, auth, planId)
    if (access === 'denied') return json({ error: 'forbidden' }, 403)
    return json(access === 'ok' ? await db.listPlanVersions(env, planId) : [])
  }

  const planVersionMatch = pathname.match(/^\/plan-versions\/([^/]+)$/)
  if (planVersionMatch && method === 'GET') {
    const version = await db.getPlanVersion(env, planVersionMatch[1])
    if (!version || (await planAccess(env, auth, version.planId)) !== 'ok') return json({ error: 'not found' }, 404)
    return json(version)
  }

  // Historique multi-fils du copilote Nova — voir CopilotChat.jsx.
  if (pathname === '/copilot/conversations' && method === 'GET') {
    const planId = searchParams.get('planId')
    if (!planId) return json({ error: 'planId required' }, 400)
    const access = await planAccess(env, auth, planId)
    if (access === 'denied') return json({ error: 'forbidden' }, 403)
    // Plan pas encore enregistré (démo) : chacun ne voit que ses propres fils.
    const onlyOwn = access === 'missing' && !auth.dev
    return json(await db.listCopilotConversations(env, planId, onlyOwn ? auth.userId : null))
  }

  if (pathname === '/copilot/conversations' && method === 'POST') {
    const { planId, conversation } = await request.json()
    if (!planId || !conversation?.id) return json({ error: 'planId and conversation.id required' }, 400)
    const access = await planAccess(env, auth, planId)
    if (access === 'denied') return json({ error: 'forbidden' }, 403)
    // Un identifiant déjà utilisé doit désigner un fil de ce plan (et, tant que le plan n'est
    // pas enregistré, un fil à soi) : sinon on pouvait réécrire la conversation d'un autre.
    const existing = await db.getCopilotConversation(env, conversation.id)
    if (existing && (existing.planId !== planId || (access === 'missing' && !auth.dev && existing.userId !== auth.userId))) {
      return json({ error: 'forbidden' }, 403)
    }
    return json(await db.upsertCopilotConversation(env, auth.userId, planId, conversation))
  }

  const copilotConversationMatch = pathname.match(/^\/copilot\/conversations\/([^/]+)$/)
  if (copilotConversationMatch && method === 'GET') {
    const conversation = await db.getCopilotConversation(env, copilotConversationMatch[1])
    const access = conversation ? await planAccess(env, auth, conversation.planId) : null
    const allowed = access === 'ok' || (access === 'missing' && (auth.dev || conversation.userId === auth.userId))
    if (!allowed) return json({ error: 'not found' }, 404)
    const { userId, ...payload } = conversation
    return json(payload)
  }
  if (copilotConversationMatch && method === 'DELETE') {
    await db.deleteCopilotConversation(env, auth.userId, copilotConversationMatch[1])
    return json({ ok: true })
  }

  const planMatch = pathname.match(/^\/plans\/([^/]+)$/)
  if (planMatch && method === 'DELETE') {
    const teamId = searchParams.get('teamId') || null
    // Un plan d'équipe ne peut être supprimé que par un admin — un membre simple peut
    // créer/éditer mais pas supprimer. Le rôle est lu directement auprès de Clerk (jamais
    // pris dans un paramètre envoyé par le navigateur).
    if (teamId) await requireTeamAdmin(env, auth, teamId)
    const deleted = await db.deletePlan(env, auth.userId, planMatch[1], teamId)
    if (!deleted) return json({ error: 'not_found' }, 404)
    return json({ ok: true })
  }

  const planMoveMatch = pathname.match(/^\/plans\/([^/]+)\/move$/)
  if (planMoveMatch && method === 'POST') {
    const { fromTeamId, toTeamId } = await request.json()
    // Sortir un plan d'une équipe est réservé à ses admins (même règle que la suppression) ;
    // y entrer demande d'en faire partie.
    if (fromTeamId) await requireTeamAdmin(env, auth, fromTeamId)
    if (toTeamId) await requireTeam(env, auth, toTeamId)
    const moved = await db.movePlan(env, auth.userId, planMoveMatch[1], fromTeamId || null, toTeamId || null)
    if (!moved) return json({ error: 'not found' }, 404)
    return json(moved)
  }

  if (pathname === '/plans/all' && method === 'GET') {
    const teamIds = await memberTeams(env, auth, (searchParams.get('teamIds') || '').split(',').map(s => s.trim()).filter(Boolean))
    return json(await db.getAllPlansForUser(env, auth.userId, teamIds))
  }

  if (pathname === '/notifications' && method === 'GET') {
    const teamIds = await memberTeams(env, auth, (searchParams.get('teamIds') || '').split(',').map(s => s.trim()).filter(Boolean))
    return json(await db.getRecentComments(env, auth.userId, teamIds))
  }

  if (pathname === '/drafts' && method === 'GET') {
    return json(await db.listDrafts(env, auth.userId))
  }

  if (pathname === '/drafts' && method === 'POST') {
    const { draft } = await request.json()
    if (!draft) return json({ error: 'draft required' }, 400)
    const saved = await db.upsertDraft(env, auth.userId, draft)
    if (!saved) return json({ error: 'forbidden' }, 403)
    return json(saved)
  }

  const draftMatch = pathname.match(/^\/drafts\/([^/]+)$/)
  if (draftMatch && method === 'DELETE') {
    await db.deleteDraft(env, auth.userId, draftMatch[1])
    return json({ ok: true })
  }

  if (pathname === '/credits' && method === 'GET') {
    return json(await db.getCredits(env, auth.userId))
  }

  if (pathname === '/credits/consume' && method === 'POST') {
    await db.consumeCredit(env, auth.userId)
    return json({ ok: true })
  }

  if (pathname === '/shares' && method === 'POST') {
    const { planId } = await request.json()
    if (!planId) return json({ error: 'planId required' }, 400)
    await requirePlan(env, auth, planId)
    const shareId = await db.createShare(env, planId)
    return json({ shareId })
  }

  const shareMatch = pathname.match(/^\/shares\/([^/]+)$/)
  if (shareMatch && method === 'GET') {
    const resolved = await db.resolveShare(env, shareMatch[1])
    if (!resolved) return json({ error: 'not found or expired' }, 404)
    return json(resolved)
  }

  // Image de partage (og:image) pour un plan partagé — id d'un shareId (lien de partage
  // classique, 30 jours). Générée à la volée, jamais stockée (voir generatePlanOgImage).
  const ogMatch = pathname.match(/^\/og\/([^/]+)\.png$/)
  if (ogMatch && (method === 'GET' || method === 'HEAD')) {
    const id = ogMatch[1]
    const shared = await db.resolveShare(env, id).catch(() => null)
    const plan = shared?.plan
    if (!plan) return json({ error: 'not found' }, 404)
    // LinkedIn/Facebook/Slack envoient d'abord un HEAD sur og:image pour vérifier son
    // type avant de faire le GET réel — un 405 sur ce HEAD (avant ce correctif, seul GET
    // était géré) leur faisait abandonner sans jamais récupérer l'image ("No image found"
    // dans LinkedIn Post Inspector alors que l'image répondait très bien en GET direct).
    // Réponse légère sans regénérer l'image pour un simple HEAD.
    if (method === 'HEAD') {
      return new Response(null, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' } })
    }
    try {
      return await generatePlanOgImage(plan)
    } catch (e) {
      console.log(`[og] generation error: ${e.message}`)
      return json({ error: 'og_generation_failed' }, 500)
    }
  }

  if (pathname === '/generate-table' && method === 'POST') {
    const { prompt, plan, lang } = await request.json()
    const userId = auth.userId
    if (!prompt) return json({ error: 'prompt required' }, 400)
    let result
    try {
      result = { ...(await generateTableWithAI(prompt, plan, lang || 'fr', env)), source: 'ai' }
    } catch {
      result = { ...generateTableFromPrompt(prompt), source: 'rules' }
    }
    await notifyGenerationDone(env, userId, plan, lang, 'table', result)
    return json(result)
  }

  // @mentions dans les commentaires : notification ciblée à chaque personne mentionnée
  // (indépendant de notifyGenerationDone plus haut, qui notifie le propriétaire du plan —
  // ici c'est la préférence du membre MENTIONNÉ qui compte, pas celle de l'auteur du plan).
  // Best-effort, comme les autres notifications : n'échoue jamais la requête HTTP.
  if (pathname === '/comments/notify' && method === 'POST') {
    const { plan, comment, mentionedUserIds, lang } = await request.json()
    if (!Array.isArray(mentionedUserIds) || !mentionedUserIds.length) return json({ ok: true })
    // Seules les personnes qui ont accès au plan peuvent être prévenues, et le nom de
    // l'auteur·e vient de son compte : sinon on pouvait faire envoyer à n'importe qui un
    // email au texte libre, en notre nom.
    await requirePlan(env, auth, plan?.id)
    const stored = await db.getPlan(env, plan.id)
    const { userId: ownerId, teamId } = await db.getPlanOwnerAndTeam(env, plan.id)
    let readers = [ownerId]
    if (auth.dev) readers = mentionedUserIds
    else if (teamId) readers = (await listOrganizationMembers(env, teamId).catch(() => [])).map(m => m.userId)
    const authorName = (!auth.dev && (await getUserProfile(env, auth.userId))?.name) || comment?.authorName
    const resolvedLang = lang || stored?.language || 'fr'
    const productName = stored?.product?.name
    const results = await Promise.allSettled([...new Set(mentionedUserIds)]
      .filter(uid => uid && uid !== auth.userId && readers.includes(uid))
      .map(async (uid) => {
        await db.createNotification(env, {
          userId: uid,
          type: 'mention',
          title: resolvedLang === 'en' ? `${authorName || 'Someone'} mentioned you` : `${authorName || 'Quelqu\'un'} vous a mentionné·e`,
          detail: comment?.text || null,
          planId: plan.id,
          teamId
        }).catch(() => {})

        const prefs = await db.getNotificationPrefs(env, uid).catch(() => null)
        if (!prefs || !prefs.mentions) return
        if (prefs.email) {
          const { subject, html } = mentionEmail(resolvedLang, {
            productName, authorName, commentText: comment?.text, appUrl: env.APP_URL
          })
          await sendEmail(env, { to: prefs.email, subject, html }).catch(e => console.log(`[notify] mention email error: ${e.message}`))
        }
        if (prefs.slack_enabled && prefs.slack_webhook_url) {
          const msg = mentionSlackMessage(resolvedLang, {
            productName, authorName, commentText: comment?.text, appUrl: env.APP_URL
          })
          await sendSlackMessage(prefs.slack_webhook_url, msg).catch(e => console.log(`[notify] mention slack error: ${e.message}`))
        }
      }))
    return json({ ok: true, notified: results.length })
  }

  if (pathname === '/copilot/chat' && method === 'POST') {
    const { plan, message, history, lang } = await request.json()
    if (!plan || !message) return json({ error: 'plan and message required' }, 400)
    try {
      const result = await runCopilotChat(env, { plan, message, history, lang })
      return json(result)
    } catch (e) {
      console.log(`[copilot] error: ${e.message}`)
      return json({ error: 'copilot_failed' }, 502)
    }
  }

  if (pathname === '/translate' && method === 'POST') {
    const { texts, targetLang } = await request.json().catch(() => ({}))
    const valid = ['fr', 'en'].includes(targetLang) &&
      Array.isArray(texts) && texts.length > 0 && texts.length <= TRANSLATE_LIMITS.items &&
      texts.every(t => typeof t === 'string' && t.length <= TRANSLATE_LIMITS.itemChars) &&
      texts.reduce((sum, t) => sum + t.length, 0) <= TRANSLATE_LIMITS.totalChars
    if (!valid) return json({ error: 'invalid translation request' }, 400)
    try {
      const translations = await translateTexts(env, texts, targetLang)
      try { await recordUsage(env) } catch { /* le suivi d'usage ne doit jamais faire échouer la traduction */ }
      return json({ translations })
    } catch (e) {
      console.log(`[translate] error: ${e.message}`)
      return json({ error: 'translation_failed' }, 502)
    }
  }

  if (pathname === '/generate-veille' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    let result
    try {
      result = { ...(await generateVeilleWithAI(plan, lang || 'fr', env)), source: 'ai' }
    } catch {
      result = { ...generateVeilleFallback(plan, lang || 'fr'), source: 'rules' }
    }
    await notifyGenerationDone(env, userId, plan, lang, 'veille', result)
    return json(result)
  }

  if (pathname === '/generate-benchmarks' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    let result
    try {
      result = { ...(await generateBenchmarksWithAI(plan, lang || 'fr', env)), source: 'ai' }
    } catch {
      result = { ...generateBenchmarksFallback(plan, lang || 'fr'), source: 'rules' }
    }
    await notifyGenerationDone(env, userId, plan, lang, 'benchmarks', result)
    return json(result)
  }

  if (pathname === '/generate-editorial' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    let result
    try {
      result = { ...(await generateEditorialWithAI(plan, lang || 'fr', env)), source: 'ai' }
    } catch {
      result = { ...generateEditorialFallback(plan, lang || 'fr'), source: 'rules' }
    }
    await notifyGenerationDone(env, userId, plan, lang, 'editorial', result)
    return json(result)
  }

  if (pathname === '/generate-advertising' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    let result
    try {
      const ai = await generateAdvertisingWithAI(plan, lang || 'fr', env)
      // Le budget marketing réel (plan.marketing.totalBudget) prime toujours sur ce que
      // l'IA a renvoyé — voir reconcileAdvertisingBudget, même filet de sécurité que pour
      // le prévisionnel financier et le coût de la roadmap.
      const budget = plan?.marketing?.totalBudget
      result = { ...(budget != null ? reconcileAdvertisingBudget(ai, budget) : ai), source: 'ai' }
    } catch {
      result = { ...generateAdvertisingFallback(plan, lang || 'fr'), source: 'rules' }
    }
    await notifyGenerationDone(env, userId, plan, lang, 'advertising', result)
    return json(result)
  }

  if (pathname === '/generate-rgpd' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    let result
    try {
      result = { ...(await generateRgpdWithAI(plan, lang || 'fr', env)), source: 'ai' }
    } catch {
      result = { ...generateRgpdFallback(plan, lang || 'fr'), source: 'rules' }
    }
    await notifyGenerationDone(env, userId, plan, lang, 'rgpd', result)
    return json(result)
  }

  // Fin d'une connexion OAuth : seule la personne qui l'a demandée peut la confirmer.
  if (pathname === '/oauth/complete' && method === 'POST') {
    const { ticket } = await request.json().catch(() => ({}))
    const data = await unseal(request, env, ticket || '')
    if (!data?.code || data.userId !== auth.userId || !OAUTH_COMPLETERS[data.provider]) return json({ error: 'forbidden' }, 403)
    try {
      await OAUTH_COMPLETERS[data.provider](env, auth.userId, data.code)
      return json({ connected: true, provider: data.provider })
    } catch (e) {
      console.log(`[oauth] ${data.provider} error: ${e.message}`)
      return json({ error: 'oauth_failed' }, 502)
    }
  }

  // --- Intégration Notion (OAuth + export de page) ---

  if (pathname === '/notion/status' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getNotionToken(env, userId)
    return json({ connected: !!token, workspace: token?.workspace_name || null })
  }

  if (pathname === '/notion/authorize-url' && method === 'GET') {
    const userId = auth.userId
    if (!env.NOTION_CLIENT_ID) return json({ error: 'notion_not_configured' }, 500)
    return json({ url: buildAuthorizeUrl(env, await authorizeState(request, env, auth, 'notion')) })
  }

  if (pathname === '/notion/callback' && method === 'GET') {
    return oauthCallback(request, env, url, 'notion')
  }

  if (pathname === '/notion/disconnect' && method === 'POST') {
    const userId = auth.userId
    await db.deleteNotionToken(env, userId)
    return json({ ok: true })
  }

  if (pathname === '/notion/export' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    const token = await db.getNotionToken(env, userId)
    if (!token) return json({ needsAuth: true })
    try {
      const url = await createPlanPage(token.access_token, plan, lang || 'fr', env.NOTION_COVER_URL)
      return json({ url })
    } catch (e) {
      if (String(e.message).includes('no_parent')) return json({ error: 'no_parent' }, 400)
      return json({ error: 'export_failed' }, 500)
    }
  }

  // Sync par story (base dédiée, deep-links individuels) — indépendant de l'export page ci-dessus.
  if (pathname === '/notion/sync-stories' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    const token = await db.getNotionToken(env, userId)
    if (!token) return json({ needsAuth: true })
    try {
      const result = await syncStoriesToNotion(token.access_token, plan, lang || 'fr', plan.notion)
      return json(result)
    } catch (e) {
      if (String(e.message).includes('no_parent')) return json({ error: 'no_parent' }, 400)
      return json({ error: 'sync_failed' }, 500)
    }
  }

  // --- Intégration Jira (OAuth 3LO + création Epics/Stories) ---

  if (pathname === '/jira/status' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getJiraToken(env, userId)
    return json({
      connected: !!token,
      site: token?.site_name || null,
      project: token?.project_key ? { key: token.project_key, name: token.project_name } : null
    })
  }

  if (pathname === '/jira/authorize-url' && method === 'GET') {
    const userId = auth.userId
    if (!env.JIRA_CLIENT_ID) return json({ error: 'jira_not_configured' }, 500)
    return json({ url: jira.buildAuthorizeUrl(env, await authorizeState(request, env, auth, 'jira')) })
  }

  if (pathname === '/jira/callback' && method === 'GET') {
    return oauthCallback(request, env, url, 'jira')
  }

  if (pathname === '/jira/disconnect' && method === 'POST') {
    const userId = auth.userId
    await db.deleteJiraToken(env, userId)
    return json({ ok: true })
  }

  // Liste les sites + projets accessibles, pour que l'utilisateur choisisse sa cible.
  if (pathname === '/jira/projects' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getJiraToken(env, userId)
    if (!token) return json({ needsAuth: true })
    try {
      const accessToken = await jira.ensureAccessToken(env, userId, token)
      const sites = await jira.listAccessibleResources(accessToken)
      const result = []
      for (const site of sites) {
        const projects = await jira.listProjects(accessToken, site.id)
        result.push({ cloudId: site.id, siteUrl: site.url, siteName: site.name, projects })
      }
      return json({ sites: result })
    } catch {
      return json({ error: 'jira_projects_failed' }, 500)
    }
  }

  // Mémorise le site + projet choisis.
  if (pathname === '/jira/select' && method === 'POST') {
    const { cloudId, siteUrl, siteName, projectKey, projectName } = await request.json()
    const userId = auth.userId
    if (!cloudId || !projectKey) return json({ error: 'cloudId and projectKey required' }, 400)
    await db.setJiraTarget(env, userId, { cloudId, siteUrl, siteName, projectKey, projectName })
    return json({ ok: true })
  }

  if (pathname === '/jira/export' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    const token = await db.getJiraToken(env, userId)
    if (!token) return json({ needsAuth: true })
    if (!token.project_key) return json({ needsProject: true })
    try {
      const accessToken = await jira.ensureAccessToken(env, userId, token)
      const result = await jira.exportPlanToJira(accessToken, token, plan, lang || 'fr', env)
      return json(result)
    } catch {
      return json({ error: 'jira_export_failed' }, 500)
    }
  }

  // --- Intégration Linear (clé API personnelle, pas d'OAuth + création/mise à jour d'issues) ---

  if (pathname === '/linear/status' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getLinearToken(env, userId)
    return json({
      connected: !!token,
      team: token?.team_key ? { key: token.team_key, name: token.team_name } : null
    })
  }

  // Pas de popup OAuth pour Linear : l'utilisateur colle sa clé API personnelle, validée
  // ici en un appel avant d'être enregistrée.
  if (pathname === '/linear/connect' && method === 'POST') {
    const { apiKey } = await request.json()
    const userId = auth.userId
    if (!apiKey) return json({ error: 'apiKey required' }, 400)
    try {
      await linear.validateApiKey(apiKey)
      await db.saveLinearToken(env, userId, apiKey)
      return json({ ok: true })
    } catch {
      return json({ error: 'invalid_api_key' }, 400)
    }
  }

  if (pathname === '/linear/disconnect' && method === 'POST') {
    const userId = auth.userId
    await db.deleteLinearToken(env, userId)
    return json({ ok: true })
  }

  if (pathname === '/linear/teams' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getLinearToken(env, userId)
    if (!token) return json({ needsAuth: true })
    try {
      const teams = await linear.listTeams(token.api_key)
      return json({ teams })
    } catch {
      return json({ error: 'linear_teams_failed' }, 500)
    }
  }

  if (pathname === '/linear/select' && method === 'POST') {
    const { teamId, teamKey, teamName } = await request.json()
    const userId = auth.userId
    if (!teamId) return json({ error: 'teamId required' }, 400)
    await db.setLinearTarget(env, userId, { teamId, teamKey, teamName })
    return json({ ok: true })
  }

  if (pathname === '/linear/export' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    const token = await db.getLinearToken(env, userId)
    if (!token) return json({ needsAuth: true })
    if (!token.team_id) return json({ needsProject: true })
    try {
      const result = await linear.exportPlanToLinear(token.api_key, token, plan, lang || 'fr', env)
      return json(result)
    } catch {
      return json({ error: 'linear_export_failed' }, 500)
    }
  }

  // --- Intégration Google Calendar (OAuth + sync calendrier éditorial/pub + date de lancement) ---

  if (pathname === '/google-calendar/status' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getGoogleCalendarToken(env, userId)
    return json({
      connected: !!token,
      calendar: token?.calendar_id ? { id: token.calendar_id, name: token.calendar_name } : null
    })
  }

  if (pathname === '/google-calendar/authorize-url' && method === 'GET') {
    const userId = auth.userId
    if (!env.GOOGLE_CALENDAR_CLIENT_ID) return json({ error: 'google_calendar_not_configured' }, 500)
    return json({ url: googleCalendar.buildAuthorizeUrl(env, await authorizeState(request, env, auth, 'google-calendar')) })
  }

  if (pathname === '/google-calendar/callback' && method === 'GET') {
    return oauthCallback(request, env, url, 'google-calendar')
  }

  if (pathname === '/google-calendar/disconnect' && method === 'POST') {
    const userId = auth.userId
    await db.deleteGoogleCalendarToken(env, userId)
    return json({ ok: true })
  }

  if (pathname === '/google-calendar/calendars' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getGoogleCalendarToken(env, userId)
    if (!token) return json({ needsAuth: true })
    try {
      const accessToken = await googleCalendar.ensureAccessToken(env, userId, token)
      const calendars = await googleCalendar.listCalendars(accessToken)
      return json({ calendars })
    } catch {
      return json({ error: 'google_calendar_list_failed' }, 500)
    }
  }

  if (pathname === '/google-calendar/select' && method === 'POST') {
    const { calendarId, calendarName } = await request.json()
    const userId = auth.userId
    if (!calendarId) return json({ error: 'calendarId required' }, 400)
    await db.setGoogleCalendarTarget(env, userId, { calendarId, calendarName })
    return json({ ok: true })
  }

  if (pathname === '/google-calendar/export' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    const token = await db.getGoogleCalendarToken(env, userId)
    if (!token) return json({ needsAuth: true })
    if (!token.calendar_id) return json({ needsProject: true })
    try {
      const accessToken = await googleCalendar.ensureAccessToken(env, userId, token)
      const result = await googleCalendar.syncPlanToCalendar(accessToken, token, plan, lang || 'fr')
      return json(result)
    } catch {
      return json({ error: 'google_calendar_export_failed' }, 500)
    }
  }

  // --- Intégration GitHub (OAuth + création/mise à jour d'issues) ---

  if (pathname === '/github/status' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getGithubToken(env, userId)
    return json({
      connected: !!token,
      repo: token?.repo_full_name ? { fullName: token.repo_full_name, owner: token.owner, repo: token.repo } : null
    })
  }

  if (pathname === '/github/authorize-url' && method === 'GET') {
    const userId = auth.userId
    if (!env.GITHUB_CLIENT_ID) return json({ error: 'github_not_configured' }, 500)
    return json({ url: github.buildAuthorizeUrl(env, await authorizeState(request, env, auth, 'github')) })
  }

  if (pathname === '/github/callback' && method === 'GET') {
    return oauthCallback(request, env, url, 'github')
  }

  if (pathname === '/github/disconnect' && method === 'POST') {
    const userId = auth.userId
    await db.deleteGithubToken(env, userId)
    return json({ ok: true })
  }

  if (pathname === '/github/repos' && method === 'GET') {
    const userId = auth.userId
    const token = await db.getGithubToken(env, userId)
    if (!token) return json({ needsAuth: true })
    try {
      const repos = await github.listRepos(token.access_token)
      return json({ repos })
    } catch {
      return json({ error: 'github_repos_failed' }, 500)
    }
  }

  if (pathname === '/github/select' && method === 'POST') {
    const { owner, repo } = await request.json()
    const userId = auth.userId
    if (!owner || !repo) return json({ error: 'owner and repo required' }, 400)
    await db.setGithubTarget(env, userId, { owner, repo, repoFullName: `${owner}/${repo}` })
    return json({ ok: true })
  }

  if (pathname === '/github/export' && method === 'POST') {
    const { plan, lang } = await request.json()
    const userId = auth.userId
    if (!plan) return json({ error: 'plan required' }, 400)
    if (!(await db.getCredits(env, userId)).isPro) return json({ error: 'pro_required' }, 403)
    const token = await db.getGithubToken(env, userId)
    if (!token) return json({ needsAuth: true })
    if (!token.repo) return json({ needsRepo: true })
    try {
      const result = await github.exportPlanToGithub(token.access_token, token, plan, lang || 'fr')
      return json(result)
    } catch {
      return json({ error: 'github_export_failed' }, 500)
    }
  }

  // --- Préférences de notification par email ---

  if (pathname === '/notifications/prefs' && method === 'GET') {
    const userId = auth.userId
    const prefs = await db.getNotificationPrefs(env, userId)
    return json({
      email: prefs?.email || null,
      agentDone: !!prefs?.agent_done,
      inactivityReminder: !!prefs?.inactivity_reminder,
      slackWebhookUrl: prefs?.slack_webhook_url || null,
      slackEnabled: !!prefs?.slack_enabled,
      veilleAutoRefresh: !!prefs?.veille_auto_refresh,
      mentions: prefs ? !!prefs.mentions : true,
      weeklyDigest: !!prefs?.weekly_digest
    })
  }

  if (pathname === '/notifications/prefs' && method === 'POST') {
    const { email, agentDone, inactivityReminder, slackWebhookUrl, slackEnabled, veilleAutoRefresh, mentions, weeklyDigest } = await request.json()
    const userId = auth.userId
    await db.setNotificationPrefs(env, userId, { email, agentDone, inactivityReminder, slackWebhookUrl, slackEnabled, veilleAutoRefresh, mentions, weeklyDigest })
    return json({ ok: true })
  }

  // --- Webhooks sortants (Zapier, Make, backend perso...) ---

  const VALID_WEBHOOK_EVENTS = ['generation.completed', 'story.completed']

  if (pathname === '/webhooks' && method === 'GET') {
    const userId = auth.userId
    const hooks = await db.listWebhooks(env, userId)
    // Le secret n'est renvoyé qu'à la création (voir POST ci-dessous) — jamais relu ensuite,
    // même par son propriétaire, pour limiter la fenêtre d'exposition si le compte est compromis.
    return json(hooks.map(({ secret, ...rest }) => rest))
  }

  if (pathname === '/webhooks' && method === 'POST') {
    const { url, events } = await request.json()
    const userId = auth.userId
    if (!url) return json({ error: 'url required' }, 400)
    let parsedUrl
    try { parsedUrl = new URL(url) } catch { return json({ error: 'invalid_url' }, 400) }
    if (parsedUrl.protocol !== 'https:') return json({ error: 'https_required' }, 400)
    const validEvents = (Array.isArray(events) ? events : []).filter(e => VALID_WEBHOOK_EVENTS.includes(e))
    if (!validEvents.length) return json({ error: 'at_least_one_event_required' }, 400)
    const secret = generateSecret()
    const hook = await db.createWebhook(env, userId, { url, events: validEvents, secret })
    return json({ ...hook, secret }) // seule occasion où le secret est renvoyé en clair
  }

  const webhookToggleMatch = pathname.match(/^\/webhooks\/([^/]+)\/toggle$/)
  if (webhookToggleMatch && method === 'POST') {
    const { enabled } = await request.json()
    const userId = auth.userId
    await db.updateWebhookEnabled(env, userId, webhookToggleMatch[1], !!enabled)
    return json({ ok: true })
  }

  const webhookMatch = pathname.match(/^\/webhooks\/([^/]+)$/)
  if (webhookMatch && method === 'DELETE') {
    const userId = auth.userId
    await db.deleteWebhook(env, userId, webhookMatch[1])
    return json({ ok: true })
  }

  // Agents IA asynchrones — la requête ne fait qu'empiler le message sur la queue
  // et retourne immédiatement ; le traitement réel se fait dans le consumer (queue()
  // dans generate.js), potentiellement bien après la fin de cette requête HTTP.
  if (pathname === '/agents/enqueue' && method === 'POST') {
    const { planId, type, input } = await request.json()
    const userId = auth.userId
    if (!planId || !type || !input) {
      return json({ error: 'planId, type and input required' }, 400)
    }
    if (!AGENT_TASK_TYPES.includes(type)) {
      return json({ error: `unknown agent type: ${type}` }, 400)
    }
    if ((await planAccess(env, auth, planId)) === 'denied') return json({ error: 'forbidden' }, 403)
    const id = genTaskId()
    await db.createAgentTask(env, { id, planId, userId, type, input })
    await env.AGENT_TASKS_QUEUE.send({ taskId: id })
    return json({ id, status: 'queued' })
  }

  if (pathname === '/agents/tasks' && method === 'GET') {
    const planId = searchParams.get('planId')
    if (!planId) return json({ error: 'planId required' }, 400)
    const access = await planAccess(env, auth, planId)
    if (access === 'denied') return json({ error: 'forbidden' }, 403)
    const tasks = await db.listAgentTasksForPlan(env, planId)
    return json(access === 'missing' && !auth.dev ? tasks.filter(t => t.userId === auth.userId) : tasks)
  }

  const agentTaskMatch = pathname.match(/^\/agents\/tasks\/([^/]+)$/)
  if (agentTaskMatch && method === 'DELETE') {
    const userId = auth.userId
    const deleted = await db.deleteAgentTask(env, userId, agentTaskMatch[1])
    if (!deleted) return json({ error: 'not found' }, 404)
    return json({ ok: true })
  }

  // Centre de notifications (cloche du header) : flux persistant, distinct de la route
  // /notifications ci-dessus (notifications de commentaires calculées à la volée depuis
  // les plans, pas de table dédiée) et des routes /notification-prefs qui ne gèrent que
  // l'envoi email/Slack.
  if (pathname === '/notification-feed' && method === 'GET') {
    const userId = auth.userId
    const [items, unread] = await Promise.all([
      db.listNotifications(env, userId),
      db.countUnreadNotifications(env, userId)
    ])
    return json({ items, unread })
  }

  const notifReadMatch = pathname.match(/^\/notification-feed\/([^/]+)\/read$/)
  if (notifReadMatch && method === 'POST') {
    const userId = auth.userId
    await db.markNotificationRead(env, userId, notifReadMatch[1])
    return json({ ok: true })
  }

  if (pathname === '/notification-feed/read-all' && method === 'POST') {
    const userId = auth.userId
    await db.markAllNotificationsRead(env, userId)
    return json({ ok: true })
  }

  if (pathname === '/notification-feed' && method === 'DELETE') {
    const userId = auth.userId
    await db.deleteAllNotifications(env, userId)
    return json({ ok: true })
  }

  // Présence d'équipe (dashboard + menu de bascule d'espace) — heartbeat périodique côté
  // client tant qu'un plan de l'équipe est ouvert, voir PlanViewer.jsx.
  if (pathname === '/team-presence/heartbeat' && method === 'POST') {
    const { teamId, name, avatar } = await request.json()
    if (!teamId) return json({ error: 'teamId required' }, 400)
    await requireTeam(env, auth, teamId)
    await db.heartbeatTeamPresence(env, { teamId, userId: auth.userId, name, avatar })
    return json({ ok: true })
  }

  if (pathname === '/team-presence' && method === 'GET') {
    const teamId = searchParams.get('teamId')
    if (!teamId) return json({ error: 'teamId required' }, 400)
    await requireTeam(env, auth, teamId)
    return json(await db.listTeamPresence(env, teamId))
  }

  if (pathname === '/team-presence' && method === 'DELETE') {
    const teamId = searchParams.get('teamId')
    if (!teamId) return json({ error: 'teamId required' }, 400)
    await db.clearTeamPresence(env, teamId, auth.userId)
    return json({ ok: true })
  }

  // Webhook Stripe : active/désactive le Pro selon l'abonnement. La signature est
  // vérifiée avant tout traitement pour ne faire confiance qu'aux events Stripe réels.
  if (pathname === '/webhooks/stripe' && method === 'POST') {
    const payload = await request.text()
    const signature = request.headers.get('stripe-signature')
    if (!signature || !(await verifyWebhookSignature(payload, signature, env.STRIPE_WEBHOOK_SECRET))) {
      return json({ error: 'invalid signature' }, 400)
    }

    const event = JSON.parse(payload)

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object
      const userId = session.client_reference_id
      if (userId) {
        await db.setPro(env, userId, true, session.customer)
        // Confirmation du contrat par email (art. L221-13). Un échec ne doit pas faire
        // rejouer le webhook : l'accès est déjà ouvert.
        try {
          const [subscription] = await listLiveSubscriptions(env, session.customer)
          const email = session.customer_details?.email || session.customer_email
          const lang = session.metadata?.lang === 'en' ? 'en' : 'fr'
          const sent = await sendContractEmail(env, email,
            lang === 'en' ? 'Your VelocityLaunch Pro subscription' : 'Votre abonnement VelocityLaunch Pro',
            orderConfirmationLines(env, lang, subscription))
          await recordContractRequest(env, { userId, type: 'order_confirmation', email, details: { subscription: subscription?.id, termsVersion: session.metadata?.termsVersion, sent } })
        } catch (e) { console.log(`[billing] confirmation error: ${e.message}`) }
      }
    }

    // Changement d'état (impayé définitif, reprise…) : l'accès Pro suit l'abonnement.
    if (event.type === 'customer.subscription.updated') {
      const subscription = event.data.object
      const userId = await db.findUserIdByStripeCustomer(env, subscription.customer)
      if (userId && PRO_STATUSES.includes(subscription.status)) await db.setPro(env, userId, true, subscription.customer)
      if (userId && ['canceled', 'unpaid', 'incomplete_expired'].includes(subscription.status)) await db.setPro(env, userId, false, subscription.customer)
    }

    if (event.type === 'customer.subscription.deleted') {
      const subscription = event.data.object
      const userId = await db.findUserIdByStripeCustomer(env, subscription.customer)
      if (userId) await db.setPro(env, userId, false, subscription.customer)
    }

    return json({ received: true })
  }

  // Webhook Clerk : applique côté serveur la limite d'espaces d'équipe par plan (le
  // bouton "Créer une équipe" bloque déjà côté client, mais rien n'empêchait jusqu'ici
  // d'appeler l'API Clerk directement pour la contourner). Réagit à organization.created
  // uniquement — rejoindre une équipe via invitation n'est pas limité, on ne pénalise pas
  // quelqu'un pour un espace qu'il n'a pas créé lui-même.
  if (pathname === '/webhooks/clerk' && method === 'POST') {
    const payload = await request.text()
    if (!(await verifyClerkWebhook(payload, request.headers, env.CLERK_WEBHOOK_SECRET))) {
      return json({ error: 'invalid signature' }, 400)
    }

    const event = JSON.parse(payload)

    // Canal d'acquisition (utm_*/referrer, voir frontend/src/lib/attribution.js) transmis
    // en unsafeMetadata au moment de l'inscription (AuthPage.jsx <SignUp unsafeMetadata=.../>)
    // — c'est le seul moment où on peut le relier à un user_id, Clerk ne le redonne pas
    // ailleurs (retour utilisateur : impossible de savoir après coup d'où vient un testeur).
    // Enregistré même sans utm_*/referrer (inscription directe) : sinon ces comptes
    // n'apparaissent jamais dans /admin/attribution, impossible de savoir même juste QUI
    // s'est inscrit (retour utilisateur, table vide alors que des comptes existaient bien
    // côté Clerk).
    if (event.type === 'user.created') {
      const meta = event.data.unsafe_metadata || {}
      try {
        await db.saveSignupAttribution(env, event.data.id, meta)
      } catch (err) {
        console.error('clerk webhook: saveSignupAttribution failed', err)
      }
    }

    // Compte supprimé depuis Clerk : on résilie et on efface ses données. En cas d'échec, la
    // réponse en erreur fait réessayer Clerk.
    if (event.type === 'user.deleted' && event.data.id) await closeAccount(env, event.data.id)

    if (event.type === 'organization.created') {
      const org = event.data
      const creatorId = org.created_by
      if (creatorId && env.CLERK_SECRET_KEY) {
        try {
          const isPro = (await db.getCredits(env, creatorId)).isPro
          const limit = isPro ? TEAM_SPACE_LIMITS.pro : TEAM_SPACE_LIMITS.free
          const memberships = await listUserOrganizationMemberships(env, creatorId)
          if (memberships.length > limit) {
            await deleteOrganization(env, org.id)
          }
        } catch (err) {
          // Best-effort : une erreur d'appel Clerk (clé mal configurée, API indisponible)
          // ne doit pas faire échouer le webhook — Clerk réessaierait indéfiniment sinon.
          console.error('clerk webhook: team limit check failed', err)
        }
      }
    }

    return json({ received: true })
  }

  return null
}
