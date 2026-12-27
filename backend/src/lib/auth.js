// Qui appelle l'API, et à quoi cette personne a droit. L'identité vient du jeton de session
// Clerk envoyé par le site (JWT RS256, vérifié avec les clés publiques de notre instance) :
// aucun userId ni rôle envoyé par le navigateur n'est cru sans ce jeton.
import { listUserOrganizationMemberships } from './clerk'
import { getPlanOwnerAndTeam } from './db'

const JWKS_URL = 'https://api.clerk.com/v1/jwks'
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const CLOCK_SKEW_SECONDS = 5
const KEYS_TTL_MS = 60 * 60 * 1000
const KEYS_RETRY_MS = 10 * 1000
const TEAMS_TTL_MS = 30 * 1000

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export class AuthError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

// Tout est privé par défaut : seules ces routes répondent sans session. Les autres
// protections qu'elles ont (signature Stripe/Clerk, ADMIN_SECRET, état OAuth chiffré) sont
// vérifiées dans la route elle-même.
export function isPublicRoute(method, pathname) {
  if (method === 'GET' || method === 'HEAD') {
    return pathname === '/tip-of-the-day' || pathname === '/admin/attribution' ||
      /^\/shares\/[^/]+$/.test(pathname) || /^\/og\/[^/]+\.png$/.test(pathname) ||
      /^\/(notion|jira|github|google-calendar)\/callback$/.test(pathname)
  }
  return method === 'POST' && ['/beta-feedback', '/contract-requests', '/webhooks/stripe', '/webhooks/clerk', '/admin/grant-pro'].includes(pathname)
}

// Développement local avec connexion simulée (aucune clé Clerk côté site) : à activer dans
// backend/.dev.vars, et sans aucun effet ailleurs que sur localhost.
function isLocalDev(request, env) {
  const { hostname } = new URL(request.url)
  return env.AUTH_DEV_INSECURE === 'true' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}

export async function authenticate(request, env) {
  const header = request.headers.get('Authorization') || ''
  if (header.startsWith('Bearer ')) {
    const userId = await verifySessionToken(header.slice(7).trim(), env)
    if (!userId) throw new AuthError(401, 'invalid_token')
    return { userId, dev: false }
  }
  if (isLocalDev(request, env)) {
    const body = request.method === 'POST' ? await request.clone().json().catch(() => null) : null
    return { userId: new URL(request.url).searchParams.get('userId') || body?.userId || 'dev-local', dev: true }
  }
  throw new AuthError(401, 'auth_required')
}

function fromBase64Url(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
}

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

let signingKeys = new Map()
let keysFetchedAt = 0

async function signingKey(env, kid) {
  const age = Date.now() - keysFetchedAt
  // Rechargées toutes les heures, ou quand Clerk change de clé (au plus une fois par 10 s,
  // pour qu'un jeton fantaisiste ne déclenche pas un appel à chaque requête).
  if (age > KEYS_TTL_MS || (!signingKeys.has(kid) && age > KEYS_RETRY_MS)) {
    try {
      const res = await fetch(JWKS_URL, { headers: { Authorization: `Bearer ${env.CLERK_SECRET_KEY}` } })
      if (!res.ok) throw new Error(`jwks ${res.status}`)
      const { keys = [] } = await res.json()
      signingKeys = new Map(await Promise.all(keys.filter(k => k.kty === 'RSA').map(async k => (
        [k.kid, await crypto.subtle.importKey('jwk', k, RS256, false, ['verify'])]
      ))))
      keysFetchedAt = Date.now()
    } catch (e) {
      console.log(`[auth] jwks error: ${e.message}`)
      if (!signingKeys.has(kid)) throw new AuthError(503, 'auth_unavailable')
    }
  }
  return signingKeys.get(kid) || null
}

// Renvoie l'id Clerk porté par le jeton, ou null s'il n'est pas valable.
export async function verifySessionToken(token, env) {
  if (!env.CLERK_SECRET_KEY) throw new AuthError(503, 'auth_not_configured')
  let header, claims, signature, signed
  try {
    const [head, payload, sig, extra] = token.split('.')
    if (!sig || extra !== undefined) return null
    header = JSON.parse(decoder.decode(fromBase64Url(head)))
    claims = JSON.parse(decoder.decode(fromBase64Url(payload)))
    signature = fromBase64Url(sig)
    signed = encoder.encode(`${head}.${payload}`)
  } catch {
    return null
  }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string') return null
  const key = await signingKey(env, header.kid)
  if (!key || !(await crypto.subtle.verify(RS256.name, key, signature, signed))) return null

  const now = Math.floor(Date.now() / 1000)
  if (!(claims.exp > now - CLOCK_SKEW_SECONDS)) return null
  if (claims.nbf > now + CLOCK_SKEW_SECONDS) return null
  // Facultatif : liste d'origines autorisées (claim azp), séparées par des virgules.
  const parties = (env.CLERK_AUTHORIZED_PARTIES || '').split(',').map(s => s.trim()).filter(Boolean)
  if (parties.length && claims.azp && !parties.includes(claims.azp)) return null
  return typeof claims.sub === 'string' && claims.sub.startsWith('user_') ? claims.sub : null
}

// --- Équipes (organisations Clerk) ---

const teamCache = new Map() // userId -> { at, roles: Map<teamId, role> }

async function teamRoles(env, userId, fresh = false) {
  const cached = teamCache.get(userId)
  if (!fresh && cached && Date.now() - cached.at < TEAMS_TTL_MS) return cached.roles
  let memberships
  try {
    memberships = await listUserOrganizationMemberships(env, userId)
  } catch (e) {
    console.log(`[auth] memberships error: ${e.message}`)
    throw new AuthError(503, 'auth_unavailable')
  }
  const roles = new Map(memberships.map(m => [m.organization?.id, m.role]))
  teamCache.set(userId, { at: Date.now(), roles })
  return roles
}

// Parmi `teamIds`, les équipes dont la personne est membre.
export async function memberTeams(env, auth, teamIds) {
  if (auth.dev || !teamIds.length) return teamIds
  let roles = await teamRoles(env, auth.userId)
  // Équipe créée ou rejointe à l'instant : relire avant de refuser.
  if (teamIds.some(id => !roles.has(id))) roles = await teamRoles(env, auth.userId, true)
  return teamIds.filter(id => roles.has(id))
}

export async function requireTeam(env, auth, teamId) {
  if (!(await memberTeams(env, auth, [teamId])).length) throw new AuthError(403, 'forbidden')
}

export async function requireTeamAdmin(env, auth, teamId) {
  if (auth.dev) return
  if ((await teamRoles(env, auth.userId, true)).get(teamId) !== 'org:admin') throw new AuthError(403, 'forbidden')
}

// --- Plans ---

// 'ok' : plan enregistré auquel la personne a droit (le sien, ou celui d'une de ses équipes) ;
// 'denied' : plan d'autrui ; 'missing' : pas (encore) enregistré côté serveur (démo, premier
// envoi en cours).
export async function planAccess(env, auth, planId) {
  const { userId: ownerId, teamId } = await getPlanOwnerAndTeam(env, planId)
  if (!ownerId) return 'missing'
  if (auth.dev) return 'ok'
  if (teamId) return (await memberTeams(env, auth, [teamId])).length ? 'ok' : 'denied'
  return ownerId === auth.userId ? 'ok' : 'denied'
}

export async function requirePlan(env, auth, planId) {
  if (!planId || (await planAccess(env, auth, planId)) !== 'ok') throw new AuthError(403, 'forbidden')
}

// Une connexion de collaboration déjà ouverte a-t-elle toujours droit au plan ? (membre
// retiré de l'équipe, plan déplacé ou supprimé, lien de partage expiré). Une panne passagère
// ne coupe personne : la vérification sera retentée.
export async function collabStillAllowed(env, session, planId, sharedPlanId) {
  try {
    if (session.mode === 'write') return (await planAccess(env, { userId: session.userId, dev: false }, planId)) === 'ok'
    if (session.mode === 'read') return (await sharedPlanId(env, session.share)) === planId
    return true
  } catch (e) {
    console.log(`[collab] access recheck error: ${e.message}`)
    return true
  }
}

// --- Retours OAuth (Notion, Jira, GitHub, Google Agenda) ---
// L'état envoyé au fournisseur et le ticket rendu au site sont chiffrés (AES-GCM, clé dérivée
// du secret Clerk) : ils ne peuvent être ni lus, ni fabriqués, ni modifiés côté navigateur.

async function sealingKey(request, env) {
  const secret = env.CLERK_SECRET_KEY || (isLocalDev(request, env) ? 'velocity-local-dev' : null)
  if (!secret) throw new AuthError(503, 'auth_not_configured')
  const material = await crypto.subtle.digest('SHA-256', encoder.encode(`velocity-oauth:${secret}`))
  return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function seal(request, env, payload, ttlSeconds) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = encoder.encode(JSON.stringify({ ...payload, exp: Date.now() + ttlSeconds * 1000 }))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealingKey(request, env), data)
  return toBase64Url(new Uint8Array([...iv, ...new Uint8Array(cipher)]))
}

export async function unseal(request, env, value) {
  const key = await sealingKey(request, env)
  try {
    const bytes = fromBase64Url(value)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12))
    const payload = JSON.parse(decoder.decode(plain))
    return payload.exp > Date.now() ? payload : null
  } catch {
    return null
  }
}

// --- Collaboration temps réel (WebSocket) ---

// Un navigateur ne peut pas poser d'en-tête Authorization sur un WebSocket : le jeton voyage
// en sous-protocole ("velocity", jeton), pas dans l'adresse (qui finit dans les journaux).
// Un visiteur d'un lien de partage (?share=) suit les modifications sans pouvoir en envoyer.
export async function collabAccess(request, env, url, planId, sharedPlanId) {
  const [name, token] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(s => s.trim())
  const share = url.searchParams.get('share')
  if (name === 'velocity' && token) {
    const userId = await verifySessionToken(token, env)
    if (userId && (await planAccess(env, { userId, dev: false }, planId)) === 'ok') return { mode: 'write', userId }
  } else if (!share && isLocalDev(request, env)) {
    return { mode: 'dev', userId: null }
  }
  if (share && (await sharedPlanId(env, share)) === planId) return { mode: 'read', userId: null, share }
  return null
}
