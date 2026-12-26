import { useState, useRef, useEffect } from 'react'
import PlanSidebar from './PlanSidebar'
import DashboardBI from './DashboardBI'
import PersonaCard from './PersonaCard'
import VeilleCard from './VeilleCard'
import BenchmarksCard from './BenchmarksCard'
import GtmCalendarCard from './GtmCalendarCard'
import RgpdCard from './RgpdCard'
import RoadmapCard from './RoadmapCard'
import BacklogCard from './BacklogCard'
import MarketingCard from './MarketingCard'
import KPIDashboard from './KPIDashboard'
import ABTestCalculatorCard from './ABTestCalculatorCard'
import FinancialsCard from './FinancialsCard'
import StrategyToolkitCard from './StrategyToolkitCard'
import GanttChart from './GanttChart'
import BurndownChart from './BurndownChart'
import CalendarView from './CalendarView'
import GeneratedTable from './GeneratedTable'
import AgentActivity from './AgentActivity'
import PostLaunchTracking from './PostLaunchTracking'
import WhatIfScenarios from './WhatIfScenarios'
import ExportModal from './ExportModal'
import InfoModal from './InfoModal'
import CopilotChat from './CopilotChat'
import CoverPicker from './CoverPicker'
import PresenceBar from './PresenceBar'
import { connectCollab, seedDocFromRoadmap, roadmapFromDoc, applyRoadmapDiff, replaceRoadmapInDoc } from '../lib/collab'
import { sendTeamPresenceHeartbeat, clearTeamPresence } from '../lib/serverStorage'
import { generateMarketingStrategy, generateRoadmap } from '../lib/planGenerator'
import { generateFinancials } from '../lib/extendedGenerator'
import { resolveBudgetAmount } from '../lib/budgetTiers'
import { weeksFromKey, weeksKeyFor } from '../lib/timelineTiers'
import BudgetTimelineCard from './BudgetTimelineCard'
import { formatMoney } from '../lib/currency'
import { savePlan as savePlanToStorage, getAllPlans, waitForPendingSave } from '../lib/planStorage'
import { planLanguage, buildPlanTranslation, applyPlanTranslation, healRoadmapLanguage } from '../lib/planTranslation'
import { notifyMentions } from '../lib/serverStorage'
import { useAuth, useUser, useTeam } from '../lib/auth'
import { t } from '../lib/i18n'
import { formatFullDateTime, formatDateNumeric } from '../lib/dateFormat'
import { diffRoadmapItems, diffKpiItems, describeDateChange, describeMetricsChange, sectionLabel } from '../lib/changeDescriptions'
import { IconSparkle, IconCopy, IconCheckCircle, IconRocket, IconClock, IconCreditCard, IconMegaphone, IconUser, IconCompass, IconSave, IconAlertTriangle, IconImage, IconPlus, IconDroplet, IconX, IconCalendar, IconPencil } from './Icons'
import '../styles/PlanViewer.css'
import '../styles/PlanSidebar.css'

// Même ordre et mêmes ids que GROUPS dans PlanSidebar.jsx (dupliqué volontairement : les
// deux fichiers ont des besoins différents — ici juste id + libellé pour la navigation
// pas-à-pas mobile, là-bas la structure par groupe pour le sommaire complet). Sert à
// paginer le plan en mode mobile/tablette (voir mobileSectionId ci-dessous) au lieu du
// défilement continu, qui repartait toujours en haut de page sur iOS.
const SECTION_LIST = [
  { id: 'section-dashboard', labelKey: 'dashboardBi.title' },
  { id: 'section-persona', labelKey: 'sidebar.persona' },
  { id: 'section-veille', labelKey: 'veille.title' },
  { id: 'section-strategy', labelKey: 'outputs.strategy.title' },
  { id: 'section-calendar', labelKey: 'calendar.title' },
  { id: 'section-roadmap', labelKey: 'outputs.roadmap' },
  { id: 'section-backlog', labelKey: 'backlog.title' },
  { id: 'section-gantt', labelKey: 'gantt.title' },
  { id: 'section-burndown', labelKey: 'burndown.title' },
  { id: 'section-budget-timeline', labelKey: 'outputs.budgetTimeline.title' },
  { id: 'section-marketing', labelKey: 'outputs.marketing' },
  { id: 'section-gtm-calendar', labelKey: 'gtm.title' },
  { id: 'section-financials', labelKey: 'outputs.financials.title' },
  { id: 'section-kpis', labelKey: 'outputs.kpis' },
  { id: 'section-abtest', labelKey: 'outputs.abTest' },
  { id: 'section-benchmarks', labelKey: 'benchmarks.title' },
  { id: 'section-rgpd', labelKey: 'rgpd.title' },
  { id: 'section-table', labelKey: 'genTable.title' },
  { id: 'section-agents', labelKey: 'agents.title' },
  { id: 'section-tracking', labelKey: 'tracking.title' },
  { id: 'section-whatif', labelKey: 'whatif.title' }
]

// Avancement calendaire du plan : position d'aujourd'hui entre la date de début et la date
// de lancement, en pourcentage — pas un avancement des tâches (ça, c'est le burndown), juste
// où on en est dans le temps par rapport au calendrier prévu.
function scheduleProgress(startIso, launchIso) {
  const start = new Date(startIso).getTime()
  const launch = new Date(launchIso).getTime()
  if (Number.isNaN(start) || Number.isNaN(launch) || launch <= start) return null
  const now = Date.now()
  const pct = ((now - start) / (launch - start)) * 100
  return Math.max(0, Math.min(100, Math.round(pct)))
}

// Jours restants avant le lancement — arrondi au jour supérieur pour rester cohérent avec
// "il reste encore un peu aujourd'hui" plutôt que d'afficher 0 dès le matin du jour J.
function daysUntilLaunch(launchIso) {
  const launch = new Date(launchIso).getTime()
  if (Number.isNaN(launch)) return null
  return Math.ceil((launch - Date.now()) / 86400000)
}

export default function PlanViewer({ plan: initialPlan, justGenerated, onReset, lang, isPro, onRequestUpgrade, readOnly, onDuplicateReadOnly, novaToggle, onCompareVersions, onPlanSaved, focus, onFocusHandled, shareId }) {
  // Choke point unique : un plan partagé (lien /s/:id) ouvert par un visiteur
  // connecté avec SON PROPRE compte ne doit jamais pouvoir écraser le plan d'un autre —
  // avant ce garde-fou, n'importe quel visiteur connecté pouvait modifier la roadmap, le
  // budget, activer le Copilote IA, etc. sur le plan de quelqu'un d'autre et voir ça
  // silencieusement persisté côté serveur (le user_id du propriétaire n'était jamais
  // touché, mais le contenu "data" du plan l'était). En "masquant" savePlan ici, tous les
  // appels existants (une quinzaine, un par section éditable) sont neutralisés d'un coup
  // sans avoir à toucher chacun individuellement.
  const savePlan = (p, options) => {
    if (readOnly) return p
    const saved = savePlanToStorage(p, options)
    // App garde sa propre copie du plan (réutilisée en revenant sur cette page, par les
    // versions et le rapport financier) : sans ce retour, elle restait à l'ancienne version.
    // En microtâche, car savePlan est aussi appelé depuis des fonctions de mise à jour.
    queueMicrotask(() => onPlanSaved?.(saved))
    return saved
  }
  const { userId } = useAuth()
  const { user } = useUser()
  const team = useTeam()
  const [plan, setPlan] = useState(initialPlan)
  // Référence à la dernière version réellement enregistrée (mise à jour dans handleSave),
  // pour pouvoir y revenir depuis handleDiscardChanges — plan lui-même est déjà muté en
  // mémoire à chaque édition (voir plus bas), donc lui seul ne suffit pas à "annuler".
  const lastSavedPlanRef = useRef(initialPlan)
  const [showExport, setShowExport] = useState(false)
  const [showCoverPicker, setShowCoverPicker] = useState(false)
  const [showBgPicker, setShowBgPicker] = useState(false)
  const [budget, setBudget] = useState(plan.marketing.totalBudget)
  const [totalBudget, setTotalBudget] = useState(resolveBudgetAmount(plan.resources?.totalBudget))
  const [timelineWeeks, setTimelineWeeks] = useState(weeksFromKey(plan.resources?.timelineWeeks))
  const [disabledChannels, setDisabledChannels] = useState([])
  const [summaryCopied, setSummaryCopied] = useState(false)
  const [pendingChanges, setPendingChanges] = useState([])
  const [justSaved, setJustSaved] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [confirmRegenerateRoadmap, setConfirmRegenerateRoadmap] = useState(false)
  const [mobileSectionId, setMobileSectionId] = useState(SECTION_LIST[0].id)
  const captureRef = useRef(null)
  const coverBannerRef = useRef(null)
  const coverImgRef = useRef(null)
  const coverDragRef = useRef(null)
  const [isDraggingCover, setIsDraggingCover] = useState(false)
  const [presencePeers, setPresencePeers] = useState([])
  const [collabToast, setCollabToast] = useState(null)
  const collabToastTimerRef = useRef(null)
  // Doc Yjs partagé (voir lib/collab.js) : la référence "dernière roadmap synchronisée
  // avec le doc collab" évite de renvoyer en boucle un changement qu'on vient tout juste
  // de recevoir d'un pair (le remote-update met à jour cette ref en même temps que plan).
  const collabRef = useRef(null)
  const lastSyncedRoadmapRef = useRef(plan.roadmap)
  const planRef = useRef(plan)
  planRef.current = plan
  const translatingRef = useRef(false)
  const translatedHereRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const [translation, setTranslation] = useState({ status: 'idle', target: null })

  const isDirty = pendingChanges.length > 0
  const contentLang = planLanguage(plan)
  const needsTranslation = !readOnly && contentLang !== lang
  const isTeamPlan = !!(plan.team_id || team.teamId)

  const publishRoadmap = (roadmap, detail) => {
    if (!collabRef.current) return
    replaceRoadmapInDoc(collabRef.current.doc, roadmap, detail)
    lastSyncedRoadmapRef.current = roadmap
  }

  // La langue de l'interface a changé depuis la génération : traduit le contenu du plan.
  const translatePlan = async (target) => {
    if (translatingRef.current) return
    translatingRef.current = true
    setTranslation({ status: 'running', target })
    try {
      const result = await buildPlanTranslation(planRef.current, target)
      // Plan fermé entre-temps : ne pas réécrire une copie périmée par-dessus une version plus
      // récente. Les textes traduits sont en cache, la prochaine ouverture sera immédiate.
      if (!mountedRef.current) return
      translatedHereRef.current = true
      const apply = (p) => applyPlanTranslation(p, result)
      lastSavedPlanRef.current = apply(lastSavedPlanRef.current)
      // Seuls les plans déjà enregistrés sont réécrits (pas une démo jamais sauvegardée).
      if (getAllPlans().some(p => p.id === lastSavedPlanRef.current.id)) savePlan(lastSavedPlanRef.current, { snapshot: false })
      publishRoadmap(apply(planRef.current).roadmap, t(target, 'planTranslation.historyDetail'))
      setPlan(apply)
      setTranslation({ status: 'idle', target: null })
    } catch {
      setTranslation({ status: 'error', target })
    } finally {
      translatingRef.current = false
    }
  }

  // Automatique pour un plan personnel ; sur un plan d'équipe, la traduction changerait le
  // plan de tout le monde, elle reste donc un choix explicite (bouton du bandeau).
  useEffect(() => {
    if (!needsTranslation || isTeamPlan || translation.status === 'running') return
    if (translation.status === 'error' && translation.target === lang) return
    translatePlan(lang)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsTranslation, isTeamPlan, lang, translation.status])
  const mobileSectionIndex = SECTION_LIST.findIndex(s => s.id === mobileSectionId)

  // Une seule série de défilements à la fois : deux « smooth » rapprochés s'annulent.
  const sectionScrollTimers = useRef([])
  const scrollToSection = (id, { settle = false } = {}) => {
    sectionScrollTimers.current.forEach(clearTimeout)
    const scroll = () => {
      // En affichage paginé, le tableau de bord reprend en haut de page ; les autres sections
      // s'affichent sous la barre de navigation, sans avoir à passer la couverture et l'en-tête.
      if (window.innerWidth < 900 && id === SECTION_LIST[0].id) window.scrollTo({ top: 0, behavior: 'smooth' })
      else document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    // Après l'affichage de la section ; `settle` ajoute un second passage, pour un plan tout
    // juste ouvert dont une image ou un graphique au-dessus finit de charger.
    sectionScrollTimers.current = (settle ? [50, 900] : [50]).map(delay => setTimeout(scroll, delay))
  }

  // Change de section (sommaire ou boutons précédent/suivant).
  const goToMobileSection = (id) => {
    setMobileSectionId(id)
    // En desktop, le clic vient du sommaire, qui défile déjà via son ancre native.
    if (window.innerWidth < 900) scrollToSection(id)
  }

  // Arrivée depuis une notification : afficher la section concernée (en mobile, une seule
  // est visible à la fois) et, pour un commentaire, ouvrir le panneau Commentaires.
  const [commentFocus, setCommentFocus] = useState(null)
  useEffect(() => {
    if (!focus) return
    if (focus.sectionId) {
      setMobileSectionId(focus.sectionId)
      scrollToSection(focus.sectionId, { settle: true })
    }
    if (focus.comments) setCommentFocus({ id: focus.commentId, nonce: focus.nonce })
    onFocusHandled?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  // Collaboration temps réel sur la roadmap (voir lib/collab.js + backend Durable Object) :
  // ouvre un Y.Doc partagé par plan.id, amorcé depuis la roadmap actuelle si le doc est
  // encore vide côté serveur. Les mises à jour reçues d'un pair remplacent directement
  // plan.roadmap (pas via updateRoadmap : on ne veut pas que l'édition de quelqu'un
  // d'autre déclenche "modifications non enregistrées" chez soi — cette personne est déjà
  // responsable de sauvegarder son propre changement). Désactivé en lecture seule : un
  // visiteur d'un lien partagé peut voir qui édite, mais ne pousse aucune mutation.
  useEffect(() => {
    // Une démo jamais enregistrée n'existe pas côté serveur : rien à partager.
    if (!plan.id || (String(plan.id).startsWith('demo-') && !plan.savedAt)) return
    const collab = connectCollab(plan.id, {
      shareId,
      ready: waitForPendingSave(plan.id),
      // meta.by est fourni par le pair à l'origine de la mutation (voir lib/collab.js) ;
      // absent sur le message "init" (simple synchronisation initiale, pas une édition).
      onRoadmap: (doc, meta) => {
        const prev = lastSyncedRoadmapRef.current
        let next = roadmapFromDoc(doc, plan.roadmap)
        // Rattrapage de langue à la seule synchronisation initiale : appliqué à chaque édition
        // reçue, deux personnes en langues différentes se renverraient la roadmap en boucle.
        if (meta?.init && !readOnly && (!isTeamPlan || translatedHereRef.current)) {
          next = healRoadmapLanguage(next, planRef.current)
          replaceRoadmapInDoc(doc, next)
        }
        lastSyncedRoadmapRef.current = next
        setPlan(p => {
          const nextPlan = { ...p, roadmap: next }
          if (!meta?.by) return nextPlan
          const items = diffRoadmapItems(prev, next, lang)
          if (!items.length) return nextPlan
          // Historique local uniquement : l'entrée "officielle" (persistée en base) sera
          // celle que l'auteur écrira via son propre bouton "Enregistrer" — celle-ci ne fait
          // que refléter en direct, côté spectateur·rice, ce qui vient de changer chez l'autre,
          // sans déclencher la bannière "modifications non enregistrées" ici.
          const entry = { date: new Date().toISOString(), author: meta.by, changes: items.map(({ detail }) => ({ section: 'roadmapCollab', detail })) }
          // Notification visible immédiatement (au lieu de compter sur que quelqu'un
          // remarque une ligne ajoutée en silence dans le panneau Historique, replié par
          // défaut) — l'utilisateur a signalé ne pas avoir vu la mise à jour sans recharger.
          clearTimeout(collabToastTimerRef.current)
          setCollabToast({ author: meta.by, detail: items[0].detail, count: items.length })
          collabToastTimerRef.current = setTimeout(() => setCollabToast(null), 5000)
          return { ...nextPlan, changeLog: [entry, ...(p.changeLog || [])].slice(0, 50) }
        })
      },
      onPresence: setPresencePeers,
      onReady: () => {
        seedDocFromRoadmap(collab.doc, planRef.current.roadmap)
        const name = user?.fullName || user?.firstName || (lang === 'fr' ? 'Anonyme' : 'Anonymous')
        collab.sendPresence(name, user?.imageUrl, userId)
      }
    })
    collabRef.current = readOnly ? null : collab
    return () => { collab.close(); collabRef.current = null; clearTimeout(collabToastTimerRef.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.id, readOnly])

  // Présence d'équipe (dashboard + menu de bascule d'espace) : heartbeat tant qu'un plan de
  // cette équipe reste ouvert — n'a pas de sens pour un plan personnel (team.teamId absent).
  useEffect(() => {
    if (!team.teamId || readOnly) return
    const name = user?.fullName || user?.firstName || (lang === 'fr' ? 'Anonyme' : 'Anonymous')
    const beat = () => sendTeamPresenceHeartbeat(team.teamId, userId, name, user?.imageUrl)
    beat()
    const timer = setInterval(beat, 15000)
    return () => { clearInterval(timer); clearTeamPresence(team.teamId, userId) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team.teamId, userId, readOnly])

  // Avertit avant de fermer/rafraîchir l'onglet s'il reste des modifications non
  // enregistrées — les navigateurs ignorent le texte personnalisé et affichent leur
  // propre message, mais le blocage lui-même fonctionne partout.
  useEffect(() => {
    if (!isDirty) return
    const handler = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isDirty])

  // Le slider de budget marketing (section Stratégie marketing) part d'une copie locale
  // (`budget`) pour rester réactif pendant le drag sans réécrire le plan à chaque pixel —
  // mais ça la déconnecte de `plan.marketing.totalBudget` une fois montée. Sans ce reset,
  // une édition externe (copilote IA, régénération...) restait invisible tant que la page
  // n'était pas rechargée. Se resynchronise donc dès que la valeur source du plan bouge.
  useEffect(() => {
    setBudget(plan.marketing.totalBudget)
  }, [plan.marketing.totalBudget])

  // Même mécanique pour le budget total du lancement (carte Prévisionnel financier),
  // stocké sous forme de tranche (resources.totalBudget, ex. "b25k") — converti en valeur
  // numérique pour le slider, reconverti en tranche à l'enregistrement (voir handleSave).
  useEffect(() => {
    setTotalBudget(resolveBudgetAmount(plan.resources?.totalBudget))
  }, [plan.resources?.totalBudget])

  useEffect(() => {
    setTimelineWeeks(weeksFromKey(plan.resources?.timelineWeeks))
  }, [plan.resources?.timelineWeeks])

  // Une description précise (pas juste le nom de la section) pour chaque modification,
  // calculée au moment du changement pendant qu'on a encore l'ancienne ET la nouvelle
  // valeur sous la main — impossible à reconstituer après coup. `key` identifie l'élément
  // précis modifié (une story, un KPI...) : rééditer le même élément avant d'enregistrer
  // remplace l'entrée en attente au lieu d'en empiler une nouvelle à chaque clic — sinon
  // incrémenter un KPI dix fois de suite crée dix lignes dans le journal.
  const markChanged = (key, section, detail) => {
    setPendingChanges(prev => {
      const idx = prev.findIndex(c => c.key === key)
      if (idx === -1) return [...prev, { key, section, detail }]
      const next = [...prev]
      next[idx] = { key, section, detail }
      return next
    })
  }

  const budgetKeyFor = (value) => {
    if (value <= 3500) return 'b2k'
    if (value <= 7500) return 'b5k'
    if (value <= 17500) return 'b10k'
    if (value <= 37500) return 'b25k'
    return 'b50k'
  }

  const liveMarketing = (() => {
    const base = generateMarketingStrategy(plan.market ?? { b2bVsB2c: 'b2b' }, plan.priorities, budgetKeyFor(budget), plan.language || lang, plan.product?.category)
    const filtered = base.channels.filter(c => !disabledChannels.includes(c.name))
    const totalPct = filtered.reduce((s, c) => s + c.pct, 0) || 1
    const redistributed = filtered.map(c => ({ ...c, budget: Math.round((c.pct / totalPct) * budget) }))
    return { ...base, channels: redistributed, totalBudget: budget }
  })()

  // Le budget marketing ne peut pas dépasser le budget total du lancement (dont il n'est
  // qu'une part, voir le tooltip de la carte d'identité) — plafonné ici plutôt que dans le
  // slider (max de l'<input> figé), pour suivre le budget total même quand il change.
  const handleBudgetChange = (nextBudget) => {
    const clamped = Math.min(nextBudget, totalBudget)
    setBudget(clamped)
    markChanged('marketingBudget', 'marketingBudget', lang === 'fr'
      ? `Budget : ${plan.marketing.totalBudget}€ → ${clamped}€`
      : `Budget: €${plan.marketing.totalBudget} → €${clamped}`)
  }

  // Prévisionnel financier (carte "Prévisionnel financier") : recalculé en direct à partir
  // du budget TOTAL du lancement (pas du budget marketing, qui n'en est qu'une part — voir
  // discussion produit) ET du délai visé (weeks détermine le dénominateur "mois" de la
  // dépense mensuelle dans generateFinancials). totalBudget est passé tel quel, en euros —
  // PAS via budgetKeyFor, dont les tranches plafonnaient silencieusement tout montant
  // au-delà de 100 000€ à 50 000€ (retour utilisateur, capture à l'appui) ; generateFinancials
  // accepte maintenant un montant brut aussi bien qu'une tranche (voir resolveBudgetAmount).
  // Le délai, lui, reste sur tranche (weeksKeyFor) — pas de plafond signalé sur ce champ.
  // Le 4e argument (`budget`, le vrai budget marketing éditable dans Stratégie marketing)
  // garantit que la ligne "Marketing" de la Répartition du budget correspond exactement à
  // ce budget réel, au lieu d'une part fixe de 35% inventée indépendamment.
  const liveFinancials = generateFinancials(
    { ...plan.resources, totalBudget, timelineWeeks: weeksKeyFor(timelineWeeks) },
    plan.market,
    plan.language || lang,
    budget
  )

  // Le délai jusqu'au lancement ne redimensionne PAS automatiquement la roadmap (nombre de
  // sprints, stories déjà planifiées) : ça écraserait silencieusement du travail déjà fait
  // (déplacements, statuts...). Seule la date de lancement cible se déplace en conséquence
  // — elle cascade déjà naturellement partout où elle est lue (carte d'identité, suivi
  // post-lancement, calendrier).
  const handleTimelineChange = (nextWeeks) => {
    setTimelineWeeks(nextWeeks)
    const base = plan.planStartDate || plan.generatedAt || new Date().toISOString()
    const nextLaunchDate = new Date(new Date(base).getTime() + nextWeeks * 7 * 24 * 60 * 60 * 1000).toISOString()
    markChanged('timelineWeeks', 'timelineWeeks', lang === 'fr'
      ? `Délai : ${weeksFromKey(plan.resources?.timelineWeeks)} → ${nextWeeks} semaines`
      : `Timeline: ${weeksFromKey(plan.resources?.timelineWeeks)} → ${nextWeeks} weeks`)
    markChanged('launchDate', 'launchDate', describeDateChange(plan.launchDate, nextLaunchDate, lang))
    // Mutation immédiate de plan.launchDate (même convention que updateLaunchDate
    // ci-dessous) : contrairement au budget, ce n'est pas un slider à haute fréquence de
    // changement, la date doit cascader tout de suite partout où elle est lue (calendrier,
    // suivi post-lancement, carte d'identité).
    setPlan(p => ({ ...p, launchDate: nextLaunchDate }))
  }

  const handleTotalBudgetChange = (nextTotal) => {
    setTotalBudget(nextTotal)
    markChanged('totalBudget', 'totalBudget', lang === 'fr'
      ? `Budget total : ${resolveBudgetAmount(plan.resources?.totalBudget)}€ → ${nextTotal}€`
      : `Total budget: €${resolveBudgetAmount(plan.resources?.totalBudget)} → €${nextTotal}`)
    // Rabaisse aussi le budget marketing s'il dépassait désormais le nouveau total — clamp
    // direct sur nextTotal plutôt que via handleBudgetChange, dont le plafond lirait encore
    // l'ancienne valeur de `totalBudget` (mise à jour asynchrone de l'état React ci-dessus).
    if (budget > nextTotal) {
      setBudget(nextTotal)
      markChanged('marketingBudget', 'marketingBudget', lang === 'fr'
        ? `Budget : ${plan.marketing.totalBudget}€ → ${nextTotal}€`
        : `Budget: €${plan.marketing.totalBudget} → €${nextTotal}`)
    }
  }

  // Reconstruction volontaire de la roadmap à partir du délai courant (voir
  // BudgetTimelineCard) — appelée seulement après confirmation explicite (voir
  // confirmRegenerateRoadmap ci-dessous) : ça remplace entièrement sprints/stories,
  // déplacements et statuts déjà en place, pas de fusion possible avec l'existant.
  const handleRegenerateRoadmap = () => {
    const nextRoadmap = generateRoadmap(
      { ...plan.resources, timelineWeeks: weeksKeyFor(timelineWeeks) },
      plan.product,
      plan.priorities,
      plan.language || lang
    )
    markChanged('roadmap', 'roadmap', lang === 'fr' ? 'Roadmap reconstruite à partir du nouveau délai' : 'Roadmap rebuilt from the new timeline')
    if (collabRef.current) {
      const detail = lang === 'fr' ? 'Roadmap reconstruite' : 'Roadmap rebuilt'
      applyRoadmapDiff(collabRef.current.doc, lastSyncedRoadmapRef.current, nextRoadmap, detail)
      lastSyncedRoadmapRef.current = nextRoadmap
    }
    setPlan(p => ({ ...p, roadmap: nextRoadmap }))
    setConfirmRegenerateRoadmap(false)
  }

  const toggleChannel = (name) => {
    setDisabledChannels(prev => prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name])
  }

  // Éditions de contenu : mises à jour en mémoire seulement, l'enregistrement se fait
  // explicitement via le bouton "Enregistrer" (voir handleSave) pour laisser la main à
  // l'utilisateur — avant, chaque régénération (veille, benchmarks...) ou glisser-déposer
  // écrasait silencieusement la version sauvegardée.
  //
  // RoadmapCard, GanttChart et BacklogCard modifient tous la même donnée (roadmap.sprints)
  // mais depuis des vues différentes : on garde une fonction par origine pour que le
  // journal dise "Roadmap · Gantt" plutôt que juste "Roadmap" quand l'édition vient du
  // Gantt, et une entrée par story déplacée/modifiée (voir diffRoadmapItems).
  const updateRoadmapFrom = (section) => (nextRoadmap) => {
    const items = diffRoadmapItems(plan.roadmap, nextRoadmap, lang)
    if (items.length) {
      items.forEach(({ key, detail }) => markChanged(key, section, detail))
    } else {
      markChanged(section, section, lang === 'fr' ? 'Mise à jour' : 'Updated')
    }
    if (collabRef.current) {
      const detail = items.length ? items.map(i => i.detail).join(' · ') : null
      applyRoadmapDiff(collabRef.current.doc, lastSyncedRoadmapRef.current, nextRoadmap, detail)
      lastSyncedRoadmapRef.current = nextRoadmap
    }
    setPlan(p => ({ ...p, roadmap: nextRoadmap }))
  }
  const updateRoadmap = updateRoadmapFrom('roadmap')
  const updateRoadmapFromGantt = updateRoadmapFrom('roadmapGantt')
  const updateRoadmapFromBacklog = updateRoadmapFrom('roadmapBacklog')
  const updateRoadmapFromAgents = updateRoadmapFrom('roadmapAgents')

  const updatePlanStartDate = (dateStr) => {
    const nextIso = dateStr + 'T00:00:00Z'
    markChanged('planStartDate', 'planStartDate', describeDateChange(plan.planStartDate, nextIso, lang))
    setPlan(p => ({ ...p, planStartDate: nextIso }))
  }

  const updateKpis = (nextKpis) => {
    const items = diffKpiItems(plan.kpis, nextKpis, lang)
    if (items.length) {
      items.forEach(({ key, detail }) => markChanged(key, 'kpis', detail))
    } else {
      markChanged('kpis', 'kpis', lang === 'fr' ? 'Mis à jour' : 'Updated')
    }
    setPlan(p => ({ ...p, kpis: nextKpis }))
  }

  const updateMetricsHistory = (nextHistory) => {
    markChanged('metrics', 'metrics', describeMetricsChange(plan.metricsHistory, nextHistory, lang))
    setPlan(p => ({ ...p, metricsHistory: nextHistory }))
  }

  const updateLaunchDate = (dateStr) => {
    const nextIso = dateStr + 'T00:00:00Z'
    markChanged('launchDate', 'launchDate', describeDateChange(plan.launchDate, nextIso, lang))
    setPlan(p => ({ ...p, launchDate: nextIso }))
  }

  // Le nom du plan (plan.product.name) est lu partout ailleurs dans l'app — cartes du
  // Dashboard, Historique, Galerie, échéances du calendrier — à partir de ce même objet
  // plan stocké : le renommer ici et enregistrer suffit à le propager, pas besoin de
  // toucher chaque page une par une.
  const updateProductName = (nextName) => {
    const trimmed = nextName.trim()
    if (!trimmed || trimmed === plan.product?.name) return
    markChanged('productName', 'productName', `${plan.product?.name || ''} → ${trimmed}`)
    setPlan(p => ({ ...p, product: { ...p.product, name: trimmed } }))
  }

  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const startEditName = () => {
    setNameDraft(plan.product?.name || '')
    setEditingName(true)
  }

  const commitEditName = () => {
    updateProductName(nameDraft)
    setEditingName(false)
  }

  // Veille/benchmarks/éditorial/pub/RGPD sont régénérés en bloc par un agent IA (pas
  // d'édition fine) : la description la plus honnête du changement est "régénéré(e)",
  // ça correspond exactement à ce qui vient de se passer.
  const regeneratedLabel = lang === 'fr' ? 'Régénéré' : 'Regenerated'

  const updateVeille = (nextVeille) => {
    markChanged('veille', 'veille', regeneratedLabel)
    setPlan(p => ({ ...p, veille: nextVeille }))
  }

  const updateBenchmarks = (nextBenchmarks) => {
    markChanged('benchmarks', 'benchmarks', regeneratedLabel)
    setPlan(p => ({ ...p, benchmarks: nextBenchmarks }))
  }

  const updateEditorial = (nextEditorial) => {
    markChanged('editorial', 'editorial', regeneratedLabel)
    setPlan(p => ({ ...p, editorial: nextEditorial }))
  }

  const updateAdvertising = (nextAdvertising) => {
    markChanged('advertising', 'advertising', regeneratedLabel)
    setPlan(p => ({ ...p, advertising: nextAdvertising }))
  }

  const updateRgpd = (nextRgpd) => {
    markChanged('rgpd', 'rgpd', regeneratedLabel)
    setPlan(p => ({ ...p, rgpd: nextRgpd }))
  }

  // Jira/GitHub/Notion restent enregistrés immédiatement : ce ne sont pas des éditions de
  // contenu mais des accusés de réception techniques (quelles issues/pages existent déjà
  // côté provider) qui garantissent la synchronisation idempotente. Les laisser en attente
  // d'un clic sur "Enregistrer" risquerait de recréer les mêmes issues en double.
  const updateJira = (nextJira) => {
    const nextPlan = { ...plan, jira: nextJira }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  const updateLinear = (nextLinear) => {
    const nextPlan = { ...plan, linear: nextLinear }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  // Image de couverture : même circuit immédiat que la visibilité publique ci-dessus (pas
  // soumise au bouton "Enregistrer"). CoverPicker résout déjà la valeur finale (data URL
  // redimensionnée pour un upload, data URL générée pour un dégradé/couleur de la galerie,
  // ou URL externe telle quelle pour l'onglet Lien) — value est directement stockable, ou
  // null pour supprimer la couverture.
  const updateCoverImage = (value) => {
    const nextPlan = { ...plan, coverImage: value }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  // Recadrage de la couverture par glisser directement l'image (façon Notion/Linear) plutôt
  // qu'un bouton cyclant entre 3 réglages fixes (haut/centre/bas) — trop grossier pour la
  // plupart des photos, retour utilisateur explicite. coverPosition devient un pourcentage
  // (0-100, 50 = centré) au lieu d'un mot-clé ; les anciennes valeurs 'top'/'center'/'bottom'
  // restent lues correctement via legacyCoverPositionMap pour les plans déjà enregistrés.
  const legacyCoverPositionMap = { top: 0, center: 50, bottom: 100 }
  const coverPositionPercent = (pos) => {
    if (typeof pos === 'number') return Math.min(100, Math.max(0, pos))
    if (typeof pos === 'string' && pos.endsWith('%')) return Math.min(100, Math.max(0, parseFloat(pos)))
    return legacyCoverPositionMap[pos] ?? 50
  }

  // setPlan fonctionnel (pas de dépendance à `plan` capturé au moment du mousedown) : les
  // écouteurs pointermove/pointerup posés sur window vivent au-delà du re-render déclenché
  // par chaque déplacement, un plan capturé en closure y serait périmé dès le deuxième
  // mouvement de souris.
  const updateCoverPosition = (percent, persist) => {
    setPlan(prev => {
      const nextPlan = { ...prev, coverPosition: Math.round(Math.min(100, Math.max(0, percent))) }
      if (persist && nextPlan.id) savePlan(nextPlan)
      return nextPlan
    })
  }

  const onCoverDrag = (e) => {
    const drag = coverDragRef.current
    if (!drag) return
    const deltaPercent = ((e.clientY - drag.startY) / drag.overflow) * 100
    // Glisser l'image vers le bas doit donner l'impression de la faire descendre (révéler
    // le haut de la photo) : le pourcentage d'objectPosition, lui, baisse dans ce cas.
    updateCoverPosition(drag.startPercent - deltaPercent, false)
  }

  const stopCoverDrag = () => {
    coverDragRef.current = null
    setIsDraggingCover(false)
    window.removeEventListener('pointermove', onCoverDrag)
    window.removeEventListener('pointerup', stopCoverDrag)
    setPlan(prev => {
      if (prev.id) savePlan(prev)
      return prev
    })
  }

  const startCoverDrag = (e) => {
    if (readOnly || !plan.coverImage) return
    const container = coverBannerRef.current
    const img = coverImgRef.current
    if (!container || !img?.naturalWidth) return
    const scale = container.clientWidth / img.naturalWidth
    const renderedHeight = img.naturalHeight * scale
    const overflow = renderedHeight - container.clientHeight
    if (overflow <= 0) return // image plus petite que le cadre dans ce sens : rien à recadrer
    e.preventDefault()
    coverDragRef.current = { startY: e.clientY, startPercent: coverPositionPercent(plan.coverPosition), overflow }
    setIsDraggingCover(true)
    window.addEventListener('pointermove', onCoverDrag)
    window.addEventListener('pointerup', stopCoverDrag)
  }

  // Fond de page derrière tout le plan (distinct de la couverture, qui reste une bannière en
  // haut de page) — même circuit immédiat que coverImage ci-dessus. Le flou est activé par
  // défaut (comme les fonds de Mon Espace/Mon compte...) mais désactivable, l'image choisie
  // ici pouvant déjà être discrète (motif, dégradé...) et ne pas en avoir besoin.
  const updatePageBackground = (value) => {
    const nextPlan = { ...plan, pageBackground: value, pageBackgroundBlur: value ? (plan.pageBackgroundBlur ?? true) : plan.pageBackgroundBlur }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  const togglePageBackgroundBlur = () => {
    const nextPlan = { ...plan, pageBackgroundBlur: !(plan.pageBackgroundBlur ?? true) }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  // Appartenance à la galerie privée : opt-in explicite (contrairement à l'ancienne version
  // qui listait automatiquement tous les plans) — même circuit immédiat que la couverture
  // ci-dessus, indépendant du bouton "Enregistrer".
  const toggleInGallery = () => {
    if (!plan.id) return
    const nextPlan = { ...plan, inGallery: !plan.inGallery }
    setPlan(nextPlan)
    savePlan(nextPlan)
  }

  const updateGoogleCalendar = (nextGoogleCalendar) => {
    const nextPlan = { ...plan, googleCalendar: nextGoogleCalendar }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  const updateGithub = (nextGithub) => {
    const nextPlan = { ...plan, github: nextGithub }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  // Historique du copilote IA : sauvegardé immédiatement comme les commentaires, pas soumis
  // au bouton "Enregistrer" — c'est une conversation, pas une édition de contenu. Plafonné
  // aux 50 derniers messages (même limite que changeLog) pour ne pas alourdir le plan indéfiniment.
  const updateCopilotHistory = (nextMessages) => {
    const nextPlan = { ...plan, copilotHistory: nextMessages.slice(-50) }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  const updateNotion = (nextNotion) => {
    const nextPlan = { ...plan, notion: nextNotion }
    setPlan(nextPlan)
    if (plan.id) savePlan(nextPlan)
  }

  // Copilote IA conversationnel (voir CopilotChat.jsx) : chaque section modifiée passe par
  // le même circuit que les autres éditions (markChanged + pendingChanges) plutôt que
  // d'écraser directement le plan sauvegardé — l'utilisateur valide toujours via "Enregistrer".
  const applyCopilotChanges = (changes) => {
    if (!changes?.length) return
    setPlan(p => {
      const next = { ...p }
      changes.forEach(({ section, value }) => { next[section] = value })
      return next
    })
    changes.forEach(({ section, summary }) => {
      markChanged(section, section, summary || (lang === 'fr' ? 'Modifié via le copilote' : 'Edited via copilot'))
    })
  }

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(plan.executiveSummary)
      setSummaryCopied(true)
      setTimeout(() => setSummaryCopied(false), 2000)
    } catch { /* clipboard indisponible, on ignore silencieusement */ }
  }

  const handleSave = () => {
    if (!plan.id || !isDirty) return
    // L'auteur n'a d'intérêt qu'en équipe (plusieurs personnes sur le même plan) mais on
    // le garde aussi pour un plan personnel — coût nul, et ça rend le futur passage d'un
    // plan personnel vers une équipe cohérent rétroactivement.
    const author = user?.fullName || user?.firstName || null
    const nextChangeLog = [
      { date: new Date().toISOString(), author, changes: pendingChanges.map(({ section, detail }) => ({ section, detail })) },
      ...(plan.changeLog || [])
    ].slice(0, 50)
    const savedPlan = savePlan({
      ...plan,
      // totalBudget seul ne suffit pas : sans remettre à l'échelle chaque canal, leurs
      // montants restaient figés à leur valeur de génération (ex. sommant à 4 000€) pendant
      // que totalBudget affichait 41 000€ — un agent IA (Optimisation budgétaire) a fini par
      // le repérer et le signaler tout seul (retour utilisateur, capture à l'appui). Recalé
      // ici via le pct de chaque canal (stable, indépendant du budget), sans passer par
      // liveMarketing.channels qui EXCLUT les canaux désactivés (disabledChannels, un
      // réglage volontairement éphémère) — les persister les effacerait définitivement.
      marketing: {
        ...plan.marketing,
        totalBudget: budget,
        channels: (plan.marketing.channels || []).map(c => ({ ...c, budget: Math.round((c.pct / 100) * budget) }))
      },
      resources: { ...plan.resources, totalBudget, timelineWeeks: weeksKeyFor(timelineWeeks) },
      financials: liveFinancials,
      changeLog: nextChangeLog
    })
    setPlan(savedPlan)
    lastSavedPlanRef.current = savedPlan
    // Copilote et régénération modifient la roadmap sans passer par le document partagé.
    publishRoadmap(savedPlan.roadmap)
    setPendingChanges([])
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 2500)
  }

  // Annule les modifications en attente : revient à la dernière version enregistrée plutôt
  // que de simplement vider le journal, sinon les données déjà mutées en mémoire (roadmap
  // déplacée, KPI édité...) resteraient affichées malgré le bandeau qui disparaît.
  const handleDiscardChanges = () => {
    setPlan(lastSavedPlanRef.current)
    // Sur un plan d'équipe, le document partagé contient aussi les éditions des autres.
    if (!isTeamPlan) publishRoadmap(lastSavedPlanRef.current.roadmap)
    setPendingChanges([])
  }

  // Efface le journal des modifications (pas le plan lui-même) — action immédiate une fois
  // confirmée dans la popup d'avertissement de PlanSidebar, pas soumise au bouton
  // "Enregistrer" : l'utilisateur vient de valider explicitement une suppression définitive.
  const handleClearHistory = () => {
    if (!plan.id) return
    const cleared = { ...plan, changeLog: [] }
    setPlan(cleared)
    savePlan(cleared)
  }

  // Commentaires : postés/supprimés immédiatement (comme Jira/GitHub/Notion plus haut),
  // pas soumis au bouton "Enregistrer" — c'est une conversation, pas une édition de
  // contenu, ça n'a pas de sens de la faire attendre derrière les modifications en cours.
  const addComment = (section, text, mentionedIds) => {
    const trimmed = text.trim()
    if (!trimmed || !plan.id) return
    const comment = {
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      section,
      text: trimmed,
      authorId: userId,
      authorName: user?.fullName || user?.firstName || (lang === 'fr' ? 'Anonyme' : 'Anonymous'),
      createdAt: new Date().toISOString(),
      mentions: mentionedIds?.length ? mentionedIds : undefined
    }
    const nextPlan = { ...plan, comments: [comment, ...(plan.comments || [])] }
    setPlan(nextPlan)
    savePlan(nextPlan)
    // Best-effort, indépendant de la sauvegarde du plan : notifie chaque personne
    // mentionnée selon SA propre préférence (pas celle du propriétaire du plan).
    if (comment.mentions?.length) notifyMentions(plan, comment, comment.mentions, lang, userId)
  }

  const deleteComment = (id) => {
    if (!plan.id) return
    const nextPlan = { ...plan, comments: (plan.comments || []).filter(c => c.id !== id) }
    setPlan(nextPlan)
    savePlan(nextPlan)
  }

  const handleNewPlanClick = () => {
    if (isDirty) {
      setConfirmLeave(true)
      return
    }
    onReset()
  }

  const generatedDateTime = formatFullDateTime(plan.generatedAt || plan.savedAt || plan.updatedAt, lang)
  const schedulePct = (plan.planStartDate || plan.generatedAt) && plan.launchDate
    ? scheduleProgress(plan.planStartDate || plan.generatedAt, plan.launchDate)
    : null
  const daysLeft = plan.launchDate ? daysUntilLaunch(plan.launchDate) : null

  // Une ligne de changement : compatible avec les entrées enregistrées avant l'ajout du
  // préfixe de section (simples chaînes).
  const ChangeRow = ({ change }) => {
    if (typeof change === 'string') return <li className="change-row"><span className="change-detail">{change}</span></li>
    return (
      <li className="change-row">
        <span className="change-section-tag">{sectionLabel(change.section, lang)}</span>
        <span className="change-detail">{change.detail}</span>
      </li>
    )
  }

  return (
    <div className="plan-page-outer">
      {collabToast && (
        <div className="collab-toast">
          <IconSparkle width={14} height={14} className="collab-toast-icon" />
          <span>
            <strong>{collabToast.author}</strong>{' '}
            {collabToast.count > 1
              ? t(lang, 'collab.toastMultiple')(collabToast.count)
              : collabToast.detail}
          </span>
        </div>
      )}
      {plan.pageBackground && (
        <div
          className={`plan-page-bg${(plan.pageBackgroundBlur ?? true) ? ' page-bg-blur' : ''}`}
          style={{ backgroundImage: `url(${plan.pageBackground})` }}
          aria-hidden="true"
        />
      )}
    {/* Hors de .plan-viewer-layout (rangée sommaire + contenu) : placé dedans, le bandeau
        devenait une colonne et écrasait le plan partagé sur ordinateur. */}
    {readOnly && (
      <div className="readonly-banner" role="status">
        <span>{t(lang, 'app.readOnlyBanner')}</span>
        <button className="btn-primary" onClick={() => onDuplicateReadOnly?.(plan)}>
          <IconCopy width={14} height={14} /> {t(lang, 'app.readOnlyDuplicate')}
        </button>
      </div>
    )}
    <div className="plan-viewer-layout">
      {!readOnly && isDirty && (
        <div className="unsaved-banner" role="status">
          <div className="unsaved-banner-head">
            <IconSave width={15} height={15} className="unsaved-banner-icon" />
            <span className="unsaved-banner-title">{t(lang, 'app.pendingChangesTitle')(pendingChanges.length)}</span>
            <button className="unsaved-banner-save" onClick={handleSave}>{t(lang, 'app.save')}</button>
            <button
              type="button"
              className="unsaved-banner-discard"
              onClick={handleDiscardChanges}
              title={t(lang, 'app.discardPendingChanges')}
              aria-label={t(lang, 'app.discardPendingChanges')}
            >
              <IconX width={13} height={13} />
            </button>
          </div>
          <ul className="change-list">
            {pendingChanges.map(change => <ChangeRow key={change.key} change={change} />)}
          </ul>
        </div>
      )}
      <PlanSidebar
        lang={lang}
        onNewPlan={handleNewPlanClick}
        changeLog={plan.changeLog}
        onClearHistory={handleClearHistory}
        comments={plan.comments}
        onAddComment={readOnly ? undefined : addComment}
        onDeleteComment={deleteComment}
        copilotHistory={plan.copilotHistory}
        teamMembers={team.members}
        currentUserId={userId}
        onSectionSelect={goToMobileSection}
        activeSection={mobileSectionId}
        commentFocus={commentFocus}
        mobileIndex={mobileSectionIndex}
        mobileTotal={SECTION_LIST.length}
        onPrevSection={() => goToMobileSection(SECTION_LIST[mobileSectionIndex - 1].id)}
        onNextSection={() => goToMobileSection(SECTION_LIST[mobileSectionIndex + 1].id)}
        onCompareVersions={plan.id && !readOnly ? onCompareVersions : undefined}
      />
      <div className="plan-viewer plan-viewer-main" ref={captureRef}>
      {needsTranslation && (
        <div className="translation-banner" role="status">
          {translation.status === 'running' ? (
            <>
              <span className="translation-banner-spinner" aria-hidden="true" />
              <span>{t(lang, 'planTranslation.running')}</span>
            </>
          ) : translation.status === 'error' && translation.target === lang ? (
            <>
              <span>{t(lang, 'planTranslation.error')}</span>
              <button className="btn-secondary" onClick={() => translatePlan(lang)}>{t(lang, 'planTranslation.retry')}</button>
            </>
          ) : isTeamPlan ? (
            <>
              <span>{t(lang, 'planTranslation.teamPrompt')}</span>
              <button className="btn-secondary" onClick={() => translatePlan(lang)}>{t(lang, 'planTranslation.teamAction')}</button>
            </>
          ) : null}
        </div>
      )}
      {plan.id && (
        <div className={`plan-cover-banner ${plan.coverImage ? 'has-image' : ''}`} ref={coverBannerRef}>
          {plan.coverImage && (
            <img
              ref={coverImgRef}
              src={plan.coverImage}
              alt=""
              draggable={false}
              className={`plan-cover-banner-img ${!readOnly ? 'is-draggable' : ''} ${isDraggingCover ? 'is-dragging' : ''}`}
              style={{ objectPosition: `center ${coverPositionPercent(plan.coverPosition)}%` }}
              onPointerDown={startCoverDrag}
              title={!readOnly ? (lang === 'fr' ? 'Glisser pour repositionner' : 'Drag to reposition') : undefined}
            />
          )}
          {!readOnly && (
            <div className="plan-cover-banner-actions">
              <button className="plan-cover-banner-btn" onClick={() => setShowCoverPicker(true)}>
                <IconImage width={14} height={14} />
                {plan.coverImage ? t(lang, 'app.coverImageChange') : t(lang, 'app.coverImageAdd')}
              </button>
            </div>
          )}
        </div>
      )}

      {!readOnly && plan.id && (
        <div className="plan-bg-controls">
          <button className="plan-cover-banner-btn" onClick={() => setShowBgPicker(true)}>
            <IconImage width={14} height={14} />
            {plan.pageBackground ? t(lang, 'app.pageBgChange') : t(lang, 'app.pageBgAdd')}
          </button>
          {plan.pageBackground && (
            <button className={`plan-cover-banner-btn${(plan.pageBackgroundBlur ?? true) ? ' active' : ''}`} onClick={togglePageBackgroundBlur}>
              <IconDroplet width={14} height={14} />
              {(plan.pageBackgroundBlur ?? true) ? t(lang, 'app.pageBgBlurOn') : t(lang, 'app.pageBgBlurOff')}
            </button>
          )}
        </div>
      )}

      {/* « On reprend où tu t'es arrêté ? » ne s'adresse pas au visiteur d'un plan partagé. */}
      {generatedDateTime && !readOnly && (
        <div className={`plan-confirmation ${justGenerated ? 'just-generated' : 'loaded'}`}>
          <span className="plan-confirmation-icon" aria-hidden="true">
            {justGenerated ? <IconRocket width={22} height={22} /> : <img src="/assets/icons/icons8-clock.gif" width={22} height={22} alt="" />}
          </span>
          <div className="plan-confirmation-text">
            <h3>{justGenerated ? t(lang, 'outputs.planReadyTitle') : t(lang, 'outputs.planLoadedTitle')}</h3>
            <p>{justGenerated ? t(lang, 'outputs.planReadySubtitle')(generatedDateTime) : t(lang, 'outputs.planLoadedSubtitle')(generatedDateTime)}</p>
          </div>
        </div>
      )}

      <div className="plan-header card">
        <div className="plan-header-main">
          <div className="plan-header-top">
            {editingName ? (
              <input
                className="plan-header-name-input"
                value={nameDraft}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitEditName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commitEditName() }
                  if (e.key === 'Escape') { e.preventDefault(); setEditingName(false) }
                }}
              />
            ) : (
              <h2 className={readOnly ? '' : 'plan-header-name-editable'} onClick={readOnly ? undefined : startEditName}>
                {plan.product?.name}
                {!readOnly && <IconPencil width={13} height={13} className="plan-header-name-pencil" />}
              </h2>
            )}
            <div className="plan-badges">
              {plan.classification && (
                <span className="plan-badge plan-badge-accent plan-stat-tooltip" data-tooltip={t(lang, 'resources.classificationHelp')}>
                  {plan.classification}
                </span>
              )}
              {plan.product?.stage && (
                <span className="plan-badge plan-badge-stage plan-stat-tooltip" data-tooltip={t(lang, 'product.stageGlossary')[plan.product.stage]}>
                  {t(lang, 'product.stageOptions')[plan.product.stage] || plan.product.stage}
                </span>
              )}
              {plan.product?.category && (
                <span className="plan-badge plan-badge-category plan-stat-tooltip" data-tooltip={t(lang, 'product.categoryGlossary')[plan.product.category]}>
                  {t(lang, 'product.categoryOptions')[plan.product.category] || plan.product.category}
                </span>
              )}
            </div>
          </div>

          <div className="plan-header-stats">
            {plan.market?.b2bVsB2c && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'market.marketStatHelp')}>
                <IconCompass width={13} height={13} />
                {t(lang, 'market.b2bVsB2cOptions')[plan.market.b2bVsB2c] || plan.market.b2bVsB2c}
                {plan.market?.geography && ` · ${t(lang, 'market.geographyOptions')[plan.market.geography] || plan.market.geography}`}
              </span>
            )}
            {plan.resources?.totalBudget && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'resources.totalBudgetHelp')}>
                <IconCreditCard width={13} height={13} />
                {typeof plan.resources.totalBudget === 'number'
                  ? formatMoney(plan.resources.totalBudget)
                  : (t(lang, 'resources.budgetOptions')[plan.resources.totalBudget] || plan.resources.totalBudget)}
              </span>
            )}
            {(plan.marketing?.totalBudget != null || plan.resources?.budgetEur) && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'resources.budgetEurHelp')}>
                <IconMegaphone width={13} height={13} />
                {plan.marketing?.totalBudget != null
                  ? formatMoney(plan.marketing.totalBudget)
                  : (t(lang, 'resources.budgetOptions')[plan.resources.budgetEur] || plan.resources.budgetEur)}
              </span>
            )}
            {(plan.planStartDate || plan.generatedAt) && plan.launchDate && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'resources.launchWindowHelp')}>
                <IconCalendar width={13} height={13} />
                {formatDateNumeric(plan.planStartDate || plan.generatedAt, lang)} → {formatDateNumeric(plan.launchDate, lang)}
                {plan.resources?.timelineWeeks && ` (${t(lang, 'resources.timelineOptions')[plan.resources.timelineWeeks] || plan.resources.timelineWeeks})`}
              </span>
            )}
            {schedulePct !== null && (
              <span className="plan-stat plan-stat-tooltip plan-stat-progress" data-tooltip={t(lang, 'resources.scheduleProgressHelp')}>
                <span className="plan-progress-track">
                  <span className="plan-progress-fill" style={{ width: `${schedulePct}%` }} />
                </span>
                {schedulePct}%
              </span>
            )}
            {daysLeft !== null && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'resources.daysLeftHelp')}>
                <IconClock width={13} height={13} />
                {daysLeft > 0
                  ? t(lang, 'resources.daysLeft')(daysLeft)
                  : (daysLeft === 0 ? t(lang, 'resources.daysLeftToday') : t(lang, 'resources.daysLeftOverdue')(-daysLeft))}
              </span>
            )}
            {!((plan.planStartDate || plan.generatedAt) && plan.launchDate) && plan.resources?.timelineWeeks && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'resources.timelineWeeksHelp')}>
                <IconClock width={13} height={13} />
                {t(lang, 'resources.timelineOptions')[plan.resources.timelineWeeks] || plan.resources.timelineWeeks}
              </span>
            )}
            {plan.resources?.teamSize && (
              <span className="plan-stat plan-stat-tooltip" data-tooltip={t(lang, 'resources.teamSizeHelp')}>
                <IconUser width={13} height={13} />
                {t(lang, 'resources.teamSizeOptions')[plan.resources.teamSize] || plan.resources.teamSize}
              </span>
            )}
          </div>
        </div>
        <div className="plan-actions">
          <PresenceBar peers={presencePeers} lang={lang} />
          {plan.id && !readOnly && (
            <button
              className={`btn-secondary plan-gallery-toggle ${plan.inGallery ? 'is-in-gallery' : ''}`}
              onClick={toggleInGallery}
              title={plan.inGallery ? t(lang, 'gallery.removeFromGallery') : t(lang, 'gallery.addToGallery')}
            >
              {plan.inGallery ? <IconCheckCircle width={14} height={14} /> : <IconPlus width={14} height={14} />}
              {plan.inGallery ? t(lang, 'gallery.inGallery') : t(lang, 'gallery.addToGallery')}
            </button>
          )}
          <button className="btn-secondary" onClick={() => setShowExport(true)}>{t(lang, 'app.export')}</button>
          {!readOnly && (
            <button
              className={`plan-save-btn ${isDirty ? 'is-dirty' : ''} ${justSaved ? 'just-saved' : ''}`}
              onClick={handleSave}
              disabled={!isDirty}
              title={isDirty ? t(lang, 'app.save') : t(lang, 'app.saved')}
            >
              {justSaved
                ? <IconCheckCircle width={14} height={14} className="plan-save-btn-icon" />
                : <IconSave width={14} height={14} className="plan-save-btn-icon" />}
              <span className="plan-save-btn-label">
                {justSaved ? t(lang, 'app.saved') : (isDirty ? t(lang, 'app.save') : t(lang, 'app.saved'))}
              </span>
            </button>
          )}
        </div>
      </div>

      {plan.executiveSummary && (
        <div className="executive-summary card">
          <div className="executive-summary-header">
            <div className="executive-summary-icon"><IconSparkle width={18} height={18} /></div>
            <h3 className="executive-summary-title">{t(lang, 'outputs.executiveSummaryTitle')}</h3>
            <button className="executive-summary-copy" onClick={copySummary} title={t(lang, 'outputs.copySummary')}>
              {summaryCopied ? <IconCheckCircle width={16} height={16} /> : <IconCopy width={16} height={16} />}
            </button>
          </div>
          <p className="executive-summary-text">{plan.executiveSummary}</p>
        </div>
      )}

      <div className="plan-grid">
        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.synthese')}</h2>
        <div id="section-dashboard" className={`plan-section-anchor ${mobileSectionId === 'section-dashboard' ? 'is-active' : ''}`}><DashboardBI plan={plan} lang={lang} teamMembers={team.teamId ? team.members : []} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.market')}</h2>
        <div id="section-persona" className={`plan-section-anchor ${mobileSectionId === 'section-persona' ? 'is-active' : ''}`}>
          <div className="persona-cards-row">
            <PersonaCard persona={plan.persona} lang={lang} />
            {(plan.personas || []).map((p, i) => <PersonaCard key={i} persona={p} lang={lang} />)}
          </div>
        </div>
        <div id="section-veille" className={`plan-section-anchor ${mobileSectionId === 'section-veille' ? 'is-active' : ''}`}><VeilleCard plan={plan} lang={lang} onVeilleChange={updateVeille} userId={userId} /></div>
        <div id="section-strategy" className={`plan-section-anchor ${mobileSectionId === 'section-strategy' ? 'is-active' : ''}`}><StrategyToolkitCard strategyToolkit={plan.strategyToolkit} lang={lang} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.execution')}</h2>
        <div id="section-calendar" className={`plan-section-anchor ${mobileSectionId === 'section-calendar' ? 'is-active' : ''}`}><CalendarView plan={plan} roadmap={plan.roadmap} lang={lang} generatedAt={plan.planStartDate || plan.generatedAt} launchDate={plan.launchDate} marketing={plan.marketing} /></div>
        <div id="section-roadmap" className={`plan-section-anchor ${mobileSectionId === 'section-roadmap' ? 'is-active' : ''}`}><RoadmapCard roadmap={plan.roadmap} lang={lang} planStartDate={plan.planStartDate || plan.generatedAt} onPlanStartDateChange={updatePlanStartDate} onRoadmapChange={updateRoadmap} targetTimelineWeeks={timelineWeeks} onRegenerateRoadmap={() => setConfirmRegenerateRoadmap(true)} /></div>
        <div id="section-backlog" className={`plan-section-anchor ${mobileSectionId === 'section-backlog' ? 'is-active' : ''}`}><BacklogCard roadmap={plan.roadmap} lang={lang} onRoadmapChange={updateRoadmapFromBacklog} jira={plan.jira} plan={plan} userId={userId} isPro={isPro} onRequestUpgrade={onRequestUpgrade} onNotionStoriesSynced={updateNotion} onJiraExported={updateJira} teamMembers={team.teamId ? team.members : []} /></div>
        <div id="section-gantt" className={`plan-section-anchor ${mobileSectionId === 'section-gantt' ? 'is-active' : ''}`}><GanttChart roadmap={plan.roadmap} lang={lang} generatedAt={plan.planStartDate || plan.generatedAt} onRoadmapChange={updateRoadmapFromGantt} /></div>
        <div id="section-burndown" className={`plan-section-anchor ${mobileSectionId === 'section-burndown' ? 'is-active' : ''}`}><BurndownChart roadmap={plan.roadmap} lang={lang} generatedAt={plan.planStartDate || plan.generatedAt} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.gtm')}</h2>
        <div id="section-budget-timeline" className={`plan-section-anchor ${mobileSectionId === 'section-budget-timeline' ? 'is-active' : ''}`}><BudgetTimelineCard lang={lang} totalBudget={totalBudget} onTotalBudgetChange={handleTotalBudgetChange} timelineWeeks={timelineWeeks} onTimelineWeeksChange={handleTimelineChange} onRegenerateRoadmap={() => setConfirmRegenerateRoadmap(true)} /></div>
        <div id="section-marketing" className={`plan-section-anchor ${mobileSectionId === 'section-marketing' ? 'is-active' : ''}`}><MarketingCard marketing={liveMarketing} lang={lang} disabledChannels={disabledChannels} onToggleChannel={toggleChannel} budget={budget} onBudgetChange={handleBudgetChange} maxBudget={totalBudget} /></div>
        <div id="section-gtm-calendar" className={`plan-section-anchor ${mobileSectionId === 'section-gtm-calendar' ? 'is-active' : ''}`}><GtmCalendarCard plan={{ ...plan, marketing: liveMarketing }} lang={lang} onEditorialChange={updateEditorial} onAdvertisingChange={updateAdvertising} userId={userId} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.performance')}</h2>
        <div id="section-financials" className={`plan-section-anchor ${mobileSectionId === 'section-financials' ? 'is-active' : ''}`}><FinancialsCard financials={liveFinancials} lang={lang} /></div>
        <div id="section-kpis" className={`plan-section-anchor ${mobileSectionId === 'section-kpis' ? 'is-active' : ''}`}><KPIDashboard kpis={plan.kpis} lang={lang} onKpisChange={updateKpis} /></div>
        <div id="section-abtest" className={`plan-section-anchor ${mobileSectionId === 'section-abtest' ? 'is-active' : ''}`}><ABTestCalculatorCard lang={lang} /></div>
        <div id="section-benchmarks" className={`plan-section-anchor ${mobileSectionId === 'section-benchmarks' ? 'is-active' : ''}`}><BenchmarksCard plan={plan} lang={lang} onBenchmarksChange={updateBenchmarks} userId={userId} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.compliance')}</h2>
        <div id="section-rgpd" className={`plan-section-anchor ${mobileSectionId === 'section-rgpd' ? 'is-active' : ''}`}><RgpdCard plan={plan} lang={lang} onRgpdChange={updateRgpd} userId={userId} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.aitools')}</h2>
        <div id="section-table" className={`plan-section-anchor ${mobileSectionId === 'section-table' ? 'is-active' : ''}`}><GeneratedTable lang={lang} plan={{ ...plan, marketing: liveMarketing }} userId={userId} /></div>
        <div id="section-agents" className={`plan-section-anchor ${mobileSectionId === 'section-agents' ? 'is-active' : ''}`}><AgentActivity plan={plan} userId={userId} lang={lang} onRoadmapChange={updateRoadmapFromAgents} /></div>

        <h2 className="plan-section-title">{t(lang, 'sidebar.groups.postlaunch')}</h2>
        <div id="section-tracking" className={`plan-section-anchor ${mobileSectionId === 'section-tracking' ? 'is-active' : ''}`}><PostLaunchTracking plan={plan} lang={lang} onMetricsChange={updateMetricsHistory} onLaunchDateChange={updateLaunchDate} /></div>
        <div id="section-whatif" className={`plan-section-anchor ${mobileSectionId === 'section-whatif' ? 'is-active' : ''}`}><WhatIfScenarios plan={plan} lang={lang} /></div>
      </div>

      {showCoverPicker && (
        <CoverPicker
          lang={lang}
          hasCover={!!plan.coverImage}
          onChange={updateCoverImage}
          onClose={() => setShowCoverPicker(false)}
        />
      )}

      {showBgPicker && (
        <CoverPicker
          lang={lang}
          hasCover={!!plan.pageBackground}
          onChange={updatePageBackground}
          onClose={() => setShowBgPicker(false)}
          title={t(lang, 'app.pageBgTitle')}
          removeLabel={t(lang, 'app.pageBgRemove')}
        />
      )}

      {showExport && (
        <ExportModal
          plan={{ ...plan, marketing: liveMarketing }}
          lang={lang}
          userId={userId}
          isPro={isPro}
          onRequestUpgrade={() => { setShowExport(false); onRequestUpgrade?.() }}
          onClose={() => setShowExport(false)}
          captureRef={captureRef}
          onJiraExported={updateJira}
          onGithubExported={updateGithub}
          onLinearExported={updateLinear}
          onGoogleCalendarExported={updateGoogleCalendar}
        />
      )}

      {confirmLeave && (
        <InfoModal
          icon={<IconAlertTriangle width={22} height={22} />}
          title={t(lang, 'app.unsavedChangesTitle')}
          onClose={() => setConfirmLeave(false)}
        >
          <p className="unsaved-changes-body">{t(lang, 'app.unsavedChangesBody')}</p>
          <div className="unsaved-changes-actions">
            <button className="btn-secondary" onClick={() => { setConfirmLeave(false); onReset() }}>
              {t(lang, 'app.discardChanges')}
            </button>
            <button className="btn-primary" onClick={() => { handleSave(); setConfirmLeave(false); onReset() }}>
              {t(lang, 'app.saveAndContinue')}
            </button>
          </div>
        </InfoModal>
      )}

      {confirmRegenerateRoadmap && (
        <InfoModal
          icon={<IconAlertTriangle width={22} height={22} />}
          title={t(lang, 'outputs.budgetTimeline.regenerateConfirmTitle')}
          onClose={() => setConfirmRegenerateRoadmap(false)}
        >
          <p className="unsaved-changes-body">{t(lang, 'outputs.budgetTimeline.regenerateConfirmBody')}</p>
          <div className="unsaved-changes-actions">
            <button className="btn-secondary" onClick={() => setConfirmRegenerateRoadmap(false)}>
              {t(lang, 'outputs.budgetTimeline.regenerateCancel')}
            </button>
            <button className="btn-primary" onClick={handleRegenerateRoadmap}>
              {t(lang, 'outputs.budgetTimeline.regenerateConfirm')}
            </button>
          </div>
        </InfoModal>
      )}

      <p className="ai-notice">{lang === 'en' ? 'Content generated with AI and automated rules: check it before using it.' : 'Contenu généré avec l\'IA et des règles automatiques : à vérifier avant usage.'}</p>

      {!readOnly && <CopilotChat plan={plan} lang={lang} userId={userId} onApplyChanges={applyCopilotChanges} onHistoryChange={updateCopilotHistory} toggleSignal={novaToggle} />}
      </div>
    </div>
    </div>
  )
}
