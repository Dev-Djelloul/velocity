import { content } from './contentI18n'
import { detectLang, translateTexts } from './translate'

// Textes rédigés d'un plan — tout ce qui est généré, jamais ce que l'utilisateur a saisi au
// questionnaire, ni les identifiants, statuts, dates, montants ou noms de canaux (utilisés
// comme clés).
const str = 'str'
const persona = {
  title: str, ageRange: str, context: str, painPoints: [str], goals: [str],
  quote: str, preferredChannel: str, buyingTrigger: str
}
const roadmapTexts = {
  sprints: [{
    duration: str,
    risks: [{ risk: str, mitigation: str }],
    stories: [{ title: str, description: str, acceptanceCriteria: [str], assignee: str, priorityRationale: str }]
  }]
}
const planTexts = {
  classification: str,
  executiveSummary: str,
  persona,
  personas: [persona],
  roadmap: roadmapTexts,
  marketing: {
    strategy: str,
    channels: [{ goal: str, cadence: str, contentPillars: [str], assets: { postBrief: str, emailSubject: str, landingTagline: str } }],
    contentCalendar: [{ content: str }]
  },
  kpis: [{ name: str, formula: str, unit: str, timeframe: str }],
  financials: { arpuRationale: str, costBreakdown: [{ category: str }] },
  strategyToolkit: {
    swot: { strengths: [str], weaknesses: [str], opportunities: [str], threats: [str] },
    competitivePositioning: str
  },
  veille: { competitors: [{ name: str, positioning: str, watch: str }], trends: [str], signals: [str], opportunities: [str], threats: [str] },
  benchmarks: { metrics: [{ metric: str, industry: str, yours: str }], channels: [{ channel: str, benchmark: str, note: str }], takeaway: str },
  editorial: { items: [{ channel: str, format: str, title: str, angle: str, cta: str }] },
  advertising: { campaigns: [{ channel: str, format: str, audience: str, kpi: str }] },
  rgpd: { applicability: str, checklist: [{ item: str }], register: [{ data: str, purpose: str, basis: str }], recommendations: [str] }
}

// Copie `value` en passant chaque texte décrit par `shape` à `tx` ; le reste est repris tel quel.
function mapTexts(value, shape, tx) {
  if (value == null) return value
  if (shape === str) return typeof value === 'string' ? tx(value) : value
  if (Array.isArray(shape)) return Array.isArray(value) ? value.map(item => mapTexts(item, shape[0], tx)) : value
  if (typeof value !== 'object' || Array.isArray(value)) return value
  const out = { ...value }
  Object.entries(shape).forEach(([key, sub]) => {
    if (key in out) out[key] = mapTexts(out[key], sub, tx)
  })
  return out
}

export function planLanguage(plan) {
  if (plan?.language === 'fr' || plan?.language === 'en') return plan.language
  // Anciens plans sans champ language : reconnu à l'étiquette du moteur à règles, sinon au résumé.
  if (Object.values(content.en.classification).includes(plan?.classification)) return 'en'
  if (Object.values(content.fr.classification).includes(plan?.classification)) return 'fr'
  return detectLang(plan?.executiveSummary || '') || 'fr'
}

// Prépare la traduction d'un plan. `plan.i18nCache` garde les textes dans l'autre langue :
// revenir en arrière rend exactement l'original, sans nouvel appel IA.
export async function buildPlanTranslation(plan, targetLang) {
  const texts = []
  mapTexts(plan, planTexts, text => { texts.push(text); return text })
  const cached = plan.i18nCache?.lang === targetLang ? plan.i18nCache.map : {}
  const map = new Map()
  const missing = []
  texts.forEach(text => {
    if (Object.prototype.hasOwnProperty.call(cached, text)) map.set(text, cached[text])
    else missing.push(text)
  })
  const translated = await translateTexts(missing, targetLang)
  translated.forEach((value, text) => map.set(text, value))
  return { map, from: planLanguage(plan), to: targetLang }
}

// S'applique à l'état courant du plan : un texte modifié pendant la traduction est laissé tel quel.
export function applyPlanTranslation(plan, { map, from, to }) {
  if (!plan || planLanguage(plan) === to) return plan
  const other = {}
  const next = mapTexts(plan, planTexts, text => {
    const translated = map.get(text)
    if (translated == null) return text
    other[translated] = text
    return translated
  })
  return { ...next, language: to, i18nCache: { lang: from, map: other } }
}

// Roadmap reçue du document partagé encore dans l'ancienne langue (traduction faite pendant
// qu'il était injoignable) : rattrapée avec la mémoire du plan.
export function healRoadmapLanguage(roadmap, plan) {
  if (!plan?.i18nCache?.map) return roadmap
  const inverse = new Map(Object.entries(plan.i18nCache.map).map(([current, other]) => [other, current]))
  return mapTexts(roadmap, roadmapTexts, text => inverse.get(text) ?? text)
}
