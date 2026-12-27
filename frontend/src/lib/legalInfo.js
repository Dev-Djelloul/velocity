// Identité de l'éditeur, affichée dans les mentions légales, les CGV et les emails.
// À COMPLÉTER avant toute vente : tant qu'un champ obligatoire est vide, le bouton
// d'abonnement reste fermé sur le site. Ouvrir ensuite les ventes côté serveur avec
// SALES_ENABLED = "true" (backend/wrangler.toml).
export const LEGAL_INFO = {
  publisherName: 'Djelloul ABID (EI)', // Nom et prénom (micro-entreprise) ou raison sociale
  tradeName: 'Digital Blue Skye',       // Nom commercial
  legalForm: 'Entrepreneur individuel (micro-entreprise)',
  address: '4 rue de la Folie-Méricourt, 75011 Paris, France',
  siret: '534 595 814',   // SIREN ou SIRET
  registrationPending: true, // Retirer une fois l'immatriculation validée (greffe, INSEE)
  rcs: '',                // Ex. : « RCS Paris 123 456 789 » (laisser vide si non concerné)
  phone: '+33 7 69 02 31 08',
  email: 'contact@digitalblueskye.com',
  director: 'Djelloul ABID',
  vatFranchise: true,     // true : franchise en base (pas de TVA) ; false : assujetti
  vatNumber: '',          // Numéro de TVA intracommunautaire, si assujetti
  mediator: {
    name: '',             // Médiateur de la consommation auquel l'éditeur a adhéré
    address: '',
    website: ''
  }
}

export const HOST_INFO = 'Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, USA · +1 650 319 8930 · www.cloudflare.com'

// Version des CGV acceptée à la commande (identique à backend/src/workers/accountApi.js).
export const TERMS_VERSION = '2026-12-26'

export const legalInfoComplete = () => {
  const i = LEGAL_INFO
  return [i.publisherName, i.legalForm, i.address, i.siret, i.phone, i.director, i.mediator.name, i.mediator.website].every(Boolean) &&
    (i.vatFranchise === true || (i.vatFranchise === false && !!i.vatNumber))
}

export const field = (value, label) => value || `[à compléter : ${label}]`
