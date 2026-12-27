import { detectLang, useTranslatedTexts } from './translate'

// Les notifications sont enregistrées toutes rédigées, dans la langue du moment : on les
// reconstruit à l'affichage dans la langue de l'interface (y compris les anciennes). Les
// phrases à modèle fixe (voir backend/src/lib/email/resendClient.js) sont refaites ici
// sans appel IA ; seul le texte libre passe par la traduction.
const GENERATION_TITLES = {
  story_brief: { fr: "Brief d'exécution prêt", en: 'Execution brief ready' },
  recalc_kpis: { fr: 'Recalcul des KPIs terminé', en: 'KPI recalculation ready' },
  risk_analysis: { fr: 'Analyse des risques prête', en: 'Risk analysis ready' },
  budget_optimization: { fr: 'Optimisation budgétaire prête', en: 'Budget optimization ready' },
  dynamic_reschedule: { fr: 'Replanification dynamique prête', en: 'Dynamic reschedule ready' },
  external_signal_prioritization: { fr: 'Priorisation par signaux externes prête', en: 'External signal prioritization ready' },
  veille: { fr: 'Veille IA prête', en: 'AI market watch ready' },
  benchmarks: { fr: 'Benchmarks générés', en: 'Benchmarks ready' },
  editorial: { fr: 'Calendrier éditorial généré', en: 'Editorial calendar ready' },
  advertising: { fr: 'Calendrier publicitaire généré', en: 'Advertising calendar ready' },
  rgpd: { fr: 'Conformité RGPD générée', en: 'GDPR compliance ready' },
  table: { fr: 'Tableau IA généré', en: 'AI table ready' }
}

const SOMEONE = { fr: 'Quelqu\'un', en: 'Someone' }

const PEOPLE_TITLES = [
  { pattern: /^(.*) (?:vous a mentionné·e|mentioned you)$/s, fr: name => `${name} vous a mentionné·e`, en: name => `${name} mentioned you` },
  { pattern: /^(.*) (?:a modifié la roadmap|edited the roadmap)$/s, fr: name => `${name} a modifié la roadmap`, en: name => `${name} edited the roadmap` }
]

const COUNT_LINES = [
  { fr: '{0} métriques comparées au secteur', en: '{0} metrics compared to industry' },
  { fr: '{0} contenus planifiés', en: '{0} content pieces planned' },
  { fr: '{0} campagnes planifiées', en: '{0} campaigns planned' },
  { fr: '{0} points de conformité identifiés ({1} prioritaires)', en: '{0} compliance items identified ({1} high priority)' },
  { fr: '{0} cible(s) ajustée(s)', en: '{0} target(s) adjusted' }
].map(line => ({
  ...line,
  patterns: [line.fr, line.en].map(text => new RegExp(`^${text.replace(/[()]/g, '\\$&').replace(/\{\d\}/g, '(\\d+)')}$`))
}))

const PREFIXES = [
  { fr: 'Concurrents identifiés: ', en: 'Competitors identified: ' },
  { fr: 'Titre: ', en: 'Title: ' },
  { fr: '[Élevé] ', en: '[High] ' },
  { fr: '[Moyen] ', en: '[Medium] ' },
  { fr: '[Faible] ', en: '[Low] ' }
]

export function notificationTitle(item, lang) {
  if (GENERATION_TITLES[item.type]) return GENERATION_TITLES[item.type][lang]
  for (const rule of PEOPLE_TITLES) {
    const name = item.title?.match(rule.pattern)?.[1]
    if (name) return rule[lang](Object.values(SOMEONE).includes(name) ? SOMEONE[lang] : name)
  }
  return item.title
}

// Découpe le détail en une partie déjà dans la bonne langue et un reste libre à traduire.
function splitDetail(item, lang) {
  const detail = item.detail || ''
  // Le texte d'un commentaire est celui de son auteur : jamais traduit.
  if (item.type === 'mention') return { fixed: detail, free: '' }
  for (const line of COUNT_LINES) {
    const match = line.patterns.map(p => detail.match(p)).find(Boolean)
    if (match) return { fixed: line[lang].replace(/\{(\d)\}/g, (_, i) => match[Number(i) + 1]), free: '' }
  }
  for (const prefix of PREFIXES) {
    const found = [prefix.fr, prefix.en].find(p => detail.startsWith(p))
    if (found) return { fixed: prefix[lang], free: detail.slice(found.length) }
  }
  return { fixed: '', free: detail }
}

export function useLocalizedNotifications(items, lang) {
  const parts = items.map(item => splitDetail(item, lang))
  // La langue d'origine se lit dans le titre quand le détail est trop court pour trancher.
  const foreign = parts.map((part, i) => {
    const source = part.free && (detectLang(part.free) || detectLang(items[i].title || ''))
    return source && source !== lang ? part.free : null
  })
  const tr = useTranslatedTexts(foreign, lang)
  return items.map((item, i) => ({
    ...item,
    title: notificationTitle(item, lang),
    detail: item.detail && parts[i].fixed + (foreign[i] ? tr(foreign[i]) : parts[i].free)
  }))
}
