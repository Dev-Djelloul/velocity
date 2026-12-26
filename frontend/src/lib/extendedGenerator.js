// Miroir frontend de backend/src/lib/generator/extendedGenerator.js — utilisé quand
// l'application génère un plan hors-ligne / sans backend (repli local).

import { resolveBudgetAmount } from './budgetTiers'
import { TIMELINE_WEEKS } from './timelineTiers'

const ARPU_BY_MODEL = { b2b: 99, b2c: 15, hybrid: 40 }

// Postes de dépense du budget de lancement (hors marketing, additif — voir generateFinancials)
// — les poids somment à 1 et pilotent la répartition détaillée demandée en retour utilisateur
// (avant : seulement Développement/Opérations, jugé trop grossier).
const COST_CATEGORY_LABELS = {
  fr: {
    product: 'Développement produit', design: 'Design & UX', infra: 'Infrastructure & outils',
    ops: 'Opérations & support', legal: 'Légal & conformité', reserve: 'Réserve pour imprévus', marketing: 'Marketing'
  },
  en: {
    product: 'Product development', design: 'Design & UX', infra: 'Infrastructure & tools',
    ops: 'Operations & support', legal: 'Legal & compliance', reserve: 'Contingency reserve', marketing: 'Marketing'
  }
}
const COST_WEIGHTS = [
  { key: 'product', w: 0.45 },
  { key: 'design', w: 0.10 },
  { key: 'infra', w: 0.10 },
  { key: 'ops', w: 0.20 },
  { key: 'legal', w: 0.05 },
  { key: 'reserve', w: 0.10 }
]

// Répartit `amount` selon des poids qui somment à 1, en assignant l'écart d'arrondi à la
// première catégorie (la plus grosse) pour que la somme retombe exactement sur `amount`.
function distributeByWeights(amount, weights) {
  const amounts = weights.map(x => Math.round(amount * x.w))
  const diff = amount - amounts.reduce((s, a) => s + a, 0)
  amounts[0] += diff
  return amounts
}

const MODEL_LABEL = {
  fr: { b2b: 'B2B (vente à d\'autres entreprises)', b2c: 'B2C (vente directe aux particuliers)', hybrid: 'hybride B2B/B2C' },
  en: { b2b: 'B2B (selling to other businesses)', b2c: 'B2C (direct-to-consumer)', hybrid: 'hybrid B2B/B2C' }
}

function arpuRationaleFor(model, arpu, lang) {
  const labels = MODEL_LABEL[lang] || MODEL_LABEL.fr
  const label = labels[model] || labels.hybrid
  return lang === 'en'
    ? `${arpu} €/month reflects a typical ARPU for a ${label} product at this stage — adjust once real pricing is validated.`
    : `${arpu} €/mois correspond à un ARPU typique pour un modèle ${label} à ce stade — à ajuster une fois le prix réel validé.`
}

export function generateFinancials(resources, market, lang, marketingBudget) {
  // totalBudget (enveloppe globale du lancement) pilote le prévisionnel financier — pas
  // budgetEur, qui n'est que la part marketing. Repli sur budgetEur pour les plans/brouillons
  // générés avant l'introduction de ce champ distinct.
  const budget = resources?.totalBudget != null ? resolveBudgetAmount(resources.totalBudget) : resolveBudgetAmount(resources?.budgetEur)
  const weeks = TIMELINE_WEEKS[resources?.timelineWeeks] ?? 8
  const months = Math.max(1, weeks / 4.33)

  const monthlyBurn = Math.round(budget / months)
  const runwayMonths = Math.round((budget / monthlyBurn) * 10) / 10
  const assumedArpu = ARPU_BY_MODEL[market?.b2bVsB2c] ?? 40
  const breakEvenUsers = Math.ceil(monthlyBurn / assumedArpu)
  const breakEvenMonthlyRevenue = breakEvenUsers * assumedArpu

  const labels = COST_CATEGORY_LABELS[lang] || COST_CATEGORY_LABELS.fr
  // Le marketing s'AJOUTE au budget de lancement, il n'en fait pas partie (même convention
  // que le tableau de bord équipe : budget cumulé = budget de lancement + budget marketing,
  // voir SpacePage.jsx) — avant ce correctif, la Répartition du budget affichait le marketing
  // comme une part DU budget total, ce qui gonflait artificiellement les 100% affichés et
  // sous-évaluait développement/opérations (retour utilisateur, capture à l'appui).
  const marketing = Math.max(0, marketingBudget ?? Math.round(budget * 0.35))
  const grandTotal = budget + marketing
  const amounts = distributeByWeights(budget, COST_WEIGHTS)
  const costBreakdown = [
    ...COST_WEIGHTS.map((entry, i) => ({
      category: labels[entry.key],
      amount: amounts[i],
      pct: grandTotal ? Math.round((amounts[i] / grandTotal) * 100) : 0
    })),
    { category: labels.marketing, amount: marketing, pct: grandTotal ? Math.round((marketing / grandTotal) * 100) : 0 }
  ]

  const arpuRationale = arpuRationaleFor(market?.b2bVsB2c, assumedArpu, lang)

  return { monthlyBurn, runwayMonths, assumedArpu, arpuRationale, breakEvenUsers, breakEvenMonthlyRevenue, costBreakdown }
}

const SWOT_FR = {
  strengths: {
    prelaunch: 'Page blanche : aucune dette technique ni promesse déjà faite au marché',
    mvp: 'Produit déjà fonctionnel, retours utilisateurs réels disponibles',
    growing: 'Traction existante à exploiter pour accélérer'
  },
  weakness: 'Notoriété de marque encore à construire face à des acteurs installés',
  opportunityLow: 'Peu de concurrence directe identifiée : fenêtre pour occuper le terrain rapidement',
  opportunityHigh: 'Marché déjà éduqué par la concurrence : moins de pédagogie nécessaire côté acquisition',
  threatHigh: 'Concurrents établis avec des budgets d\'acquisition plus importants',
  threatLow: 'Risque qu\'un acteur mieux financé entre sur le segment après validation du marché',
  sectorRisk: {
    fintech: 'Contraintes réglementaires fortes (KYC/AML, agrément) pouvant ralentir le lancement',
    healthtech: 'Exigences de conformité sur les données de santé (hébergement agréé, consentement) à cadrer tôt',
    marketplace: 'Problème de démarrage à froid : les deux côtés de la marketplace doivent s\'amorcer simultanément',
    edtech: 'Cycles de décision longs côté institutions, budget souvent annuel et contraint',
    ecommerce: 'Marges compressées par les coûts d\'acquisition payante et la logistique',
    devtools: 'Adoption dépendante de la confiance de la communauté développeur, difficile à acheter'
  }
}

const SWOT_EN = {
  strengths: {
    prelaunch: 'Clean slate: no technical debt or existing market promises to walk back',
    mvp: 'Working product already, real user feedback available',
    growing: 'Existing traction to build on for faster growth'
  },
  weakness: 'Brand awareness still to build against established players',
  opportunityLow: 'Little direct competition identified: window to claim the space quickly',
  opportunityHigh: 'Market already educated by competitors: less acquisition groundwork needed',
  threatHigh: 'Established competitors with larger acquisition budgets',
  threatLow: 'Risk of a better-funded player entering once the market is validated',
  sectorRisk: {
    fintech: 'Heavy regulatory constraints (KYC/AML, licensing) that can slow down launch',
    healthtech: 'Health data compliance requirements (approved hosting, consent) to scope early',
    marketplace: 'Cold-start problem: both sides of the marketplace need to bootstrap at once',
    edtech: 'Long institutional decision cycles, often tied to an annual, constrained budget',
    ecommerce: 'Margins squeezed by paid acquisition costs and logistics',
    devtools: 'Adoption depends on developer-community trust, which can\'t simply be bought'
  }
}

const COMPETITION_LABEL = {
  fr: { none: 'aucune', low: 'faible', moderate: 'modérée', high: 'forte' },
  en: { none: 'no', low: 'low', moderate: 'moderate', high: 'high' }
}

export function generateStrategyToolkit(product, market, lang) {
  const dict = lang === 'en' ? SWOT_EN : SWOT_FR
  const highCompetition = market?.competition === 'high'
  const competitionLabel = COMPETITION_LABEL[lang === 'en' ? 'en' : 'fr'][market?.competition] ?? COMPETITION_LABEL.fr.moderate

  const sectorThreat = dict.sectorRisk?.[product?.category]

  const swot = {
    strengths: [dict.strengths[product?.stage] || dict.strengths.mvp, product?.usp || (lang === 'en' ? 'Distinctive value proposition' : 'Proposition de valeur différenciante')],
    weaknesses: [dict.weakness],
    opportunities: [highCompetition ? dict.opportunityHigh : dict.opportunityLow],
    threats: sectorThreat ? [highCompetition ? dict.threatHigh : dict.threatLow, sectorThreat] : [highCompetition ? dict.threatHigh : dict.threatLow]
  }

  const competitivePositioning = lang === 'en'
    ? `With ${competitionLabel} competition on this segment, positioning should lean on "${product?.usp || 'the stated differentiator'}" rather than competing on price alone.`
    : `Avec une concurrence ${competitionLabel} sur ce segment, le positionnement doit s'appuyer sur "${product?.usp || 'la différenciation déclarée'}" plutôt que sur le prix seul.`

  return { swot, competitivePositioning }
}

export function generateExecutiveSummary(product, classification, resources, lang) {
  const budget = resources?.totalBudget != null ? resolveBudgetAmount(resources.totalBudget) : resolveBudgetAmount(resources?.budgetEur)
  const weeks = TIMELINE_WEEKS[resources?.timelineWeeks] ?? 8

  return lang === 'en'
    ? `${product?.name || 'This product'} enters a "${classification}" phase over ${weeks} weeks with a ${budget.toLocaleString('en-US')} € budget. ${product?.pitch || ''} The plan below breaks that down into sprints, marketing spend and KPIs to track.`
    : `${product?.name || 'Ce produit'} entre en phase "${classification}" sur ${weeks} semaines avec un budget de ${budget.toLocaleString('fr-FR')} €. ${product?.pitch || ''} Le plan ci-dessous détaille cela en sprints, dépenses marketing et KPIs à suivre.`
}
