// Où mène une notification dans un plan : la section concernée et, pour un commentaire,
// le panneau Commentaires avec ce commentaire.
const SECTION_BY_TYPE = {
  roadmap_collab: 'section-roadmap',
  story_brief: 'section-agents',
  recalc_kpis: 'section-agents',
  risk_analysis: 'section-agents',
  budget_optimization: 'section-agents',
  dynamic_reschedule: 'section-agents',
  external_signal_prioritization: 'section-agents',
  veille: 'section-veille',
  benchmarks: 'section-benchmarks',
  editorial: 'section-gtm-calendar',
  advertising: 'section-gtm-calendar',
  rgpd: 'section-rgpd',
  table: 'section-table'
}

// Sujets proposés à l'écriture d'un commentaire (voir PlanSidebar) ; « général » ne
// renvoie à aucune section en particulier.
const SECTION_BY_TOPIC = {
  roadmap: 'section-roadmap',
  marketing: 'section-marketing',
  kpis: 'section-kpis',
  financials: 'section-financials'
}

export function notificationTarget(item, plan) {
  // La page Notifications transmet directement le commentaire (sans type) ; la cloche
  // transmet une notification « mention », qui ne porte que le texte du commentaire.
  if (item.type && item.type !== 'mention') return { sectionId: SECTION_BY_TYPE[item.type] || null }
  const comment = item.type ? plan.comments?.find(c => c.text === item.detail) : item
  return {
    sectionId: SECTION_BY_TOPIC[comment?.section] || null,
    comments: true,
    commentId: comment?.id || null
  }
}
