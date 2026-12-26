import * as Y from 'yjs'
import { getAuthToken } from './apiAuth'

// Même hôte que les autres appels serveur (voir serverStorage.js), juste en ws(s)://
// au lieu de http(s):// — le Worker Cloudflare répond aux deux sur la même route.
const WS_BASE = (import.meta.env.VITE_BACKEND_URL || '').replace(/^http/, 'ws')

const PRESENCE_COLORS = ['#f97316', '#22c55e', '#3b82f6', '#ec4899', '#a855f7', '#14b8a6', '#eab308', '#ef4444']

function colorFor(seed) {
  let hash = 0
  const s = String(seed || 'x')
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0
  return PRESENCE_COLORS[Math.abs(hash) % PRESENCE_COLORS.length]
}

// Traduit roadmap.sprints (JSON plain) en structure Yjs partagée à granularité story —
// Y.Array de sprints, chacun avec un Y.Array de stories en Y.Map — pour que deux
// personnes éditant des stories différentes (ou des champs différents d'une même story)
// fusionnent leurs changements au lieu de s'écraser. N'amorce que si le doc est vide :
// un doc déjà peuplé (par un pair déjà connecté, ou restauré côté Durable Object) est
// la source de vérité, pas le state local qu'on avait avant de se connecter.
export function seedDocFromRoadmap(doc, roadmap) {
  const sprintsArr = doc.getArray('sprints')
  if (sprintsArr.length > 0 || !roadmap?.sprints?.length) return
  doc.transact(() => {
    roadmap.sprints.forEach(sp => sprintsArr.push([sprintToMap(sp)]))
  })
}

function sprintToMap(sp) {
  const sprintMap = new Y.Map()
  sprintMap.set('sprintId', sp.sprintId)
  sprintMap.set('duration', sp.duration)
  sprintMap.set('estimatedCost', sp.estimatedCost)
  sprintMap.set('risks', sp.risks || [])
  const storiesArr = new Y.Array()
  ;(sp.stories || []).forEach(story => {
    const storyMap = new Y.Map()
    Object.entries(story).forEach(([k, v]) => storyMap.set(k, v))
    storiesArr.push([storyMap])
  })
  sprintMap.set('stories', storiesArr)
  return sprintMap
}

// Comparaison insensible à l'ordre des clés (l'ordre change après une édition dans le doc).
const stable = (value) => JSON.stringify(value, (key, v) => (
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v
))

const sharedShape = (sprints) => sprints.map(sp => ({
  sprintId: sp.sprintId, duration: sp.duration, estimatedCost: sp.estimatedCost, risks: sp.risks || [], stories: sp.stories || []
}))

// Remplace le contenu partagé par `roadmap` quand un changement n'est pas passé par
// applyRoadmapDiff (traduction, copilote, régénération) — sans ça, le document partagé
// réimposerait l'ancienne version à la réouverture du plan. Sans effet tant que le document
// est vide : il sera alors amorcé normalement.
export function replaceRoadmapInDoc(doc, roadmap, detail) {
  const sprintsArr = doc.getArray('sprints')
  if (!sprintsArr.length || !roadmap?.sprints) return
  if (stable(sharedShape(roadmapFromDoc(doc).sprints)) === stable(sharedShape(roadmap.sprints))) return
  doc.transact(() => {
    sprintsArr.delete(0, sprintsArr.length)
    roadmap.sprints.forEach(sp => sprintsArr.push([sprintToMap(sp)]))
  }, detail ? { summary: detail } : undefined)
}

export function roadmapFromDoc(doc, fallback) {
  const sprintsArr = doc.getArray('sprints')
  if (sprintsArr.length === 0) return fallback
  return {
    ...fallback,
    sprints: sprintsArr.toArray().map(sprintMap => ({
      sprintId: sprintMap.get('sprintId'),
      duration: sprintMap.get('duration'),
      estimatedCost: sprintMap.get('estimatedCost'),
      risks: sprintMap.get('risks') || [],
      stories: sprintMap.get('stories').toArray().map(storyMap => storyMap.toJSON())
    }))
  }
}

function findStoryEntry(doc, storyId) {
  for (const sprintMap of doc.getArray('sprints').toArray()) {
    const storiesArr = sprintMap.get('stories')
    const list = storiesArr.toArray()
    const idx = list.findIndex(storyMap => storyMap.get('id') === storyId)
    if (idx !== -1) return { storiesArr, idx, storyMap: list[idx] }
  }
  return null
}

function findSprintMap(doc, sprintId) {
  return doc.getArray('sprints').toArray().find(sp => sp.get('sprintId') === sprintId)
}

// Traduit une mutation locale de `roadmap` (déjà calculée par les composants existants :
// BacklogCard, RoadmapCard, GanttChart, AgentActivity) en opérations Yjs ciblées, plutôt
// que de remplacer tout le document — remplacer tout annulerait l'intérêt du CRDT (deux
// remplacements concurrents s'écrasent exactement comme le JSON brut le fait déjà).
// `detail` (texte déjà calculé par diffRoadmapItems côté appelant, celui affiché dans le
// panneau Historique) transite via l'origin de la transaction Yjs jusqu'au handler
// doc.on('update') plus bas, qui le renvoie au serveur — pour que la notification
// persistante (cloche) porte le même texte précis que l'historique local, au lieu d'un
// générique "X a modifié la roadmap".
export function applyRoadmapDiff(doc, prevRoadmap, nextRoadmap, detail) {
  if (!nextRoadmap?.sprints) return
  const prevById = new Map()
  ;(prevRoadmap?.sprints || []).forEach(sp => (sp.stories || []).forEach(s => prevById.set(s.id, { ...s, sprintId: sp.sprintId })))
  const nextById = new Map()
  nextRoadmap.sprints.forEach(sp => (sp.stories || []).forEach(s => nextById.set(s.id, { ...s, sprintId: sp.sprintId })))

  doc.transact(() => {
    for (const [id, story] of nextById) {
      const prev = prevById.get(id)
      if (!prev) continue // création de story : hors scope de cette itération (régénération rare, pas d'édition concurrente typique)
      if (prev.sprintId !== story.sprintId) {
        const found = findStoryEntry(doc, id)
        const targetSprint = findSprintMap(doc, story.sprintId)
        if (found && targetSprint) {
          found.storiesArr.delete(found.idx, 1)
          const clone = new Y.Map()
          Object.entries(story).forEach(([k, v]) => { if (k !== 'sprintId') clone.set(k, v) })
          targetSprint.get('stories').push([clone])
        }
        continue
      }
      const found = findStoryEntry(doc, id)
      if (!found) continue
      Object.entries(story).forEach(([k, v]) => {
        if (k === 'sprintId') return
        const current = found.storyMap.get(k)
        if (JSON.stringify(current) !== JSON.stringify(v)) found.storyMap.set(k, v)
      })
    }
  }, detail ? { summary: detail } : undefined)
}

// Ouvre la connexion WebSocket vers la Durable Object du plan (voir
// backend/src/durable/planCollabRoom.js) et maintient un Y.Doc synchronisé. Reconnexion
// automatique (délai fixe, suffisant vu l'usage attendu : quelques personnes par plan).
export function connectCollab(planId, { onRoadmap, onPresence, onReady, shareId, ready } = {}) {
  const doc = new Y.Doc()
  if (!WS_BASE || !planId) return { doc, sendPresence: () => {}, close: () => {}, clientId: null }

  let ws = null
  let closed = false
  let clientId = null
  let myName = null
  let myUserId = null
  let heartbeatTimer = null
  let pongTimeoutTimer = null

  // Une connexion WebSocket non hibernée côté Durable Object peut devenir "zombie" après un
  // redéploiement du Worker qui l'héberge (ou une coupure réseau) : le navigateur la croit
  // encore ouverte (readyState reste OPEN) alors que le serveur l'a fermée sans frame de
  // clôture propre — aucun événement 'close'/'error' ne se déclenche alors côté client, donc
  // rien ne relançait la reconnexion sans recharger la page. Ce ping applicatif détecte ce
  // cas : pas de pong sous 8s → on force la fermeture pour déclencher la reconnexion normale.
  const stopHeartbeat = () => {
    clearInterval(heartbeatTimer)
    clearTimeout(pongTimeoutTimer)
    heartbeatTimer = null
    pongTimeoutTimer = null
  }
  const startHeartbeat = () => {
    stopHeartbeat()
    heartbeatTimer = setInterval(() => {
      if (ws?.readyState !== WebSocket.OPEN) return
      ws.send(JSON.stringify({ type: 'ping' }))
      clearTimeout(pongTimeoutTimer)
      pongTimeoutTimer = setTimeout(() => { try { ws?.close() } catch { /* ignore */ } }, 8000)
    }, 15000)
  }

  // Reconnexion de plus en plus espacée (2,5 s jusqu'à 1 min) : un accès refusé ou un plan pas
  // encore enregistré ne doit pas marteler le serveur.
  let retryDelay = 2500
  const retry = () => {
    if (closed) return
    setTimeout(connect, retryDelay)
    retryDelay = Math.min(retryDelay * 2, 60000)
  }

  const connect = async () => {
    if (closed) return
    // `ready` : envoi du plan encore en cours (plan tout juste généré).
    await ready
    // Un WebSocket n'accepte pas d'en-tête : le jeton de session voyage en sous-protocole.
    const token = await getAuthToken()
    if (closed) return
    const query = shareId ? `?share=${encodeURIComponent(shareId)}` : ''
    const url = `${WS_BASE}/collab/${encodeURIComponent(planId)}${query}`
    try {
      ws = token ? new WebSocket(url, ['velocity', token]) : new WebSocket(url)
    } catch {
      retry()
      return
    }
    ws.addEventListener('open', () => { retryDelay = 2500; startHeartbeat() })
    ws.addEventListener('message', (evt) => {
      let msg
      try { msg = JSON.parse(evt.data) } catch { return }
      if (msg.type === 'pong') {
        clearTimeout(pongTimeoutTimer)
      } else if (msg.type === 'init') {
        clientId = msg.id
        Y.applyUpdate(doc, new Uint8Array(msg.update), 'remote')
        onRoadmap?.(doc, { by: null, byUserId: null, init: true })
        onReady?.()
      } else if (msg.type === 'update') {
        Y.applyUpdate(doc, new Uint8Array(msg.update), 'remote')
        onRoadmap?.(doc, { by: msg.name || null, byUserId: msg.userId || null })
      } else if (msg.type === 'presence') {
        onPresence?.((msg.peers || []).filter(p => p.id !== clientId))
      }
    })
    ws.addEventListener('close', () => { stopHeartbeat(); retry() })
    ws.addEventListener('error', () => { try { ws.close() } catch { /* ignore */ } })
  }
  connect()

  doc.on('update', (update, origin) => {
    if (origin === 'remote') return // évite de renvoyer au serveur ce qu'il vient d'envoyer
    if (ws?.readyState === WebSocket.OPEN) {
      // `name` + `userId` accompagnent chaque update pour que les pairs puissent attribuer
      // l'entrée d'historique correspondante (voir PlanViewer.jsx), et pour que le serveur
      // sache précisément QUI exclure de la notification de la Durable Object (voir
      // notifyOwnerOfEdits côté backend) — un simple nom affiché ne suffit pas à ça,
      // deux personnes pouvant partager un même prénom.
      const detail = origin && typeof origin === 'object' ? origin.summary : undefined
      ws.send(JSON.stringify({ type: 'update', update: Array.from(update), name: myName, userId: myUserId, detail }))
    }
  })

  const sendPresence = (name, avatar, userId, section) => {
    myName = name
    myUserId = userId || null
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'presence', name, avatar: avatar || null, userId: myUserId, color: colorFor(clientId || name), section }))
    }
  }

  const close = () => {
    closed = true
    stopHeartbeat()
    try { ws?.close() } catch { /* ignore */ }
  }

  return { doc, sendPresence, close, get clientId() { return clientId } }
}
