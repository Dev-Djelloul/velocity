import { LEGAL_INFO as i, HOST_INFO, field } from './legalInfo'

// Mentions légales et CGV. Un document = un titre, une date et des sections
// { h: titre, p: [paragraphes], l: [liste] }. La version française fait foi.
const mediator = () => `${field(i.mediator.name, 'nom du médiateur')}, ${field(i.mediator.address, 'adresse du médiateur')}, ${field(i.mediator.website, 'site du médiateur')}`

const vat = (lang) => {
  if (i.vatFranchise === true) return lang === 'en' ? 'VAT not applicable (article 293 B of the French General Tax Code).' : 'TVA non applicable, article 293 B du CGI.'
  if (i.vatFranchise === false) return lang === 'en' ? `Prices include VAT. VAT number: ${field(i.vatNumber, 'VAT number')}.` : `Prix toutes taxes comprises. Numéro de TVA : ${field(i.vatNumber, 'numéro de TVA')}.`
  return lang === 'en' ? '[to be completed: VAT status]' : '[à compléter : régime de TVA]'
}

const notices = {
  fr: () => ({
    title: 'Mentions légales',
    updated: 'Mise à jour : 27 décembre 2026',
    sections: [
      { h: 'Éditeur', l: [
        `${field(i.publisherName, 'nom ou raison sociale')}, ${field(i.legalForm, 'forme juridique')}`,
        `Nom commercial : ${i.tradeName}`,
        `Adresse : ${field(i.address, 'adresse')}`,
        `SIREN / SIRET : ${field(i.siret, 'SIRET')}${i.registrationPending ? ' (immatriculation en cours)' : ''}${i.rcs ? ` · ${i.rcs}` : ''}`,
        `Email : ${i.email}`,
        ...(i.phone ? [`Téléphone : ${i.phone}`] : []),
        vat('fr')
      ] },
      { h: 'Directeur de la publication', p: [field(i.director, 'directeur de la publication')] },
      { h: 'Hébergeur', p: [HOST_INFO] },
      { h: 'Propriété intellectuelle', p: ['La marque VelocityLaunch, le site et ses contenus sont protégés. Toute reproduction sans autorisation est interdite. Les plans que vous créez vous appartiennent.'] },
      { h: 'Données personnelles', p: ['Voir la politique de confidentialité sur la page /confidentialite.'] },
      { h: 'Médiation de la consommation', p: [`Après une réclamation écrite restée sans solution, un consommateur peut saisir gratuitement : ${mediator()}.`] }
    ]
  }),
  en: () => ({
    title: 'Legal notice',
    updated: 'Updated: December 27, 2026',
    sections: [
      { h: 'Publisher', l: [
        `${field(i.publisherName, 'name or company name')}, ${field(i.legalForm, 'legal form')}`,
        `Trade name: ${i.tradeName}`,
        `Address: ${field(i.address, 'address')}`,
        `SIREN / SIRET: ${field(i.siret, 'SIRET')}${i.registrationPending ? ' (registration pending)' : ''}${i.rcs ? ` · ${i.rcs}` : ''}`,
        `Email: ${i.email}`,
        ...(i.phone ? [`Phone: ${i.phone}`] : []),
        vat('en')
      ] },
      { h: 'Publication director', p: [field(i.director, 'publication director')] },
      { h: 'Host', p: [HOST_INFO] },
      { h: 'Intellectual property', p: ['The VelocityLaunch brand, the website and its content are protected. Reproduction without permission is prohibited. The plans you create belong to you.'] },
      { h: 'Personal data', p: ['See the privacy policy at /confidentialite.'] },
      { h: 'Consumer mediation', p: [`After a written complaint left unresolved, a consumer may refer the matter, free of charge, to: ${mediator()}.`] }
    ]
  })
}

const sales = {
  fr: () => ({
    title: 'Conditions générales de vente',
    updated: 'Version du 26 décembre 2026',
    sections: [
      { h: '1. Vendeur et champ d\'application', p: [`Les présentes conditions régissent les abonnements payants à VelocityLaunch vendus par ${field(i.publisherName, 'nom ou raison sociale')} (${field(i.address, 'adresse')}, SIRET ${field(i.siret, 'SIRET')}, ${i.email}). Elles s'appliquent aux consommateurs et aux professionnels ; certaines clauses ne concernent que les uns ou les autres. Elles sont acceptées avant la commande, et la version en vigueur à cette date s'applique.`] },
      { h: '2. Offres', l: [
        'Gratuit : 3 plans générés, avec des limites d\'utilisation de l\'IA.',
        'Pro, mensuel : 9 € par mois.',
        'Pro, annuel : 90 € par an.',
        'Entreprise : sur devis, objet d\'un contrat séparé.'
      ], p: [vat('fr'), 'Les fonctionnalités de chaque offre sont décrites sur la page Tarification au moment de la commande.'] },
      { h: '3. Usage raisonnable de l\'IA', p: ['L\'offre Pro permet de générer des plans sans limite de nombre, dans la limite de 300 appels à l\'IA par jour et 3 000 par mois (40 par jour et 200 par mois pour l\'offre gratuite). Ces seuils protègent le service contre les abus ; un message vous prévient s\'ils sont atteints.'] },
      { h: '4. Commande et paiement', p: ['La commande se fait en ligne depuis « Mon compte » : récapitulatif, acceptation des CGV, puis paiement sécurisé par carte chez Stripe. Le paiement est exigible à la commande puis à chaque échéance. Une confirmation est envoyée par email. Les factures sont disponibles auprès de Stripe depuis « Mon compte ».'] },
      { h: '5. Durée, reconduction et prix', p: ['L\'abonnement mensuel est conclu pour une durée indéterminée et facturé chaque mois. L\'abonnement annuel est conclu pour un an et reconduit tacitement pour la même durée ; un email vous informe avant l\'échéance de la possibilité de ne pas le reconduire. Tout changement de prix est annoncé au moins 30 jours à l\'avance et ne s\'applique qu\'à la période suivante : vous pouvez résilier avant.'] },
      { h: '6. Résiliation', p: ['Vous pouvez résilier à tout moment, en ligne, depuis « Résilier votre abonnement » (page /resilier) ou « Mon compte ». La résiliation prend effet à la fin de la période déjà payée, sans frais, et vous est confirmée par email. Vos plans restent accessibles avec l\'offre gratuite. L\'éditeur peut suspendre ou résilier un compte en cas de manquement grave aux conditions d\'utilisation, après vous en avoir informé, et rembourse alors la période non consommée sauf fraude.'] },
      { h: '7. Droit de rétractation (consommateurs)', p: [
        'Vous disposez de 14 jours à compter de la souscription pour vous rétracter, sans motif, depuis la page /retractation, « Mon compte », ou par email avec le formulaire ci-dessous.',
        'Le service commençant immédiatement à votre demande, la rétractation donne lieu au remboursement du prix payé, déduction faite de la part correspondant au service fourni jusqu\'à votre demande (article L221-25 du Code de la consommation). Le remboursement intervient au plus tard 14 jours après votre demande, sur le moyen de paiement utilisé.',
        `Formulaire : « À l'attention de ${field(i.publisherName, 'nom ou raison sociale')}, ${field(i.address, 'adresse')}, ${i.email} : je vous notifie ma rétractation du contrat portant sur l'abonnement VelocityLaunch Pro, commandé le …. Nom : …. Adresse email du compte : …. Date : …. »`
      ] },
      { h: '8. Garantie légale de conformité (consommateurs)', p: ['Le service bénéficie de la garantie légale de conformité des services numériques (articles L224-25-12 et suivants du Code de la consommation) pendant toute la durée de sa fourniture. En cas de défaut de conformité, vous avez droit à la mise en conformité sans frais ni retard injustifié et, à défaut, à une réduction du prix ou à la résolution du contrat. Cette garantie s\'ajoute à la garantie des vices cachés (articles 1641 et suivants du Code civil).'] },
      { h: '9. Disponibilité et contenus générés par IA', p: ['L\'éditeur fait ses meilleurs efforts pour assurer un service continu, hors maintenance, panne d\'un prestataire ou force majeure. Les plans, budgets et analyses sont générés par une intelligence artificielle ou des règles automatiques : ce sont des aides à la décision, à vérifier avant usage, et non des conseils juridiques, financiers ou comptables.'] },
      { h: '10. Responsabilité', p: ['Vis-à-vis d\'un professionnel, la responsabilité de l\'éditeur est limitée aux dommages directs, dans la limite des sommes payées sur les 12 derniers mois. Cette limite ne s\'applique pas aux consommateurs, ni aux cas où la loi l\'interdit.'] },
      { h: '11. Clients professionnels', p: ['En cas de retard de paiement : pénalités au taux de trois fois le taux d\'intérêt légal et indemnité forfaitaire de recouvrement de 40 € (article L441-10 du Code de commerce). Le droit de rétractation ne s\'applique pas aux professionnels. Tout litige entre professionnels relève des tribunaux du siège de l\'éditeur.'] },
      { h: '12. Données personnelles', p: ['Voir la politique de confidentialité (/confidentialite). Vous pouvez télécharger ou supprimer vos données depuis « Mon compte ».'] },
      { h: '13. Réclamations, médiation et droit applicable', p: [`Adressez d'abord votre réclamation à ${i.email}. Sans solution, le consommateur peut saisir gratuitement, dans l'année de sa réclamation écrite, le médiateur de la consommation : ${mediator()}. Le droit français s'applique, sans priver le consommateur des protections de son pays de résidence.`] }
    ]
  }),
  en: () => ({
    title: 'Terms of sale',
    updated: 'Version of December 26, 2026 (the French version prevails)',
    sections: [
      { h: '1. Seller and scope', p: [`These terms govern paid VelocityLaunch subscriptions sold by ${field(i.publisherName, 'name or company name')} (${field(i.address, 'address')}, SIRET ${field(i.siret, 'SIRET')}, ${i.email}). They apply to consumers and businesses; some clauses concern only one of them. They are accepted before ordering, and the version in force on that date applies.`] },
      { h: '2. Plans', l: [
        'Free: 3 generated plans, with AI usage limits.',
        'Pro, monthly: €9 per month.',
        'Pro, yearly: €90 per year.',
        'Enterprise: custom quote, under a separate contract.'
      ], p: [vat('en'), 'The features of each plan are described on the Pricing page at the time of the order.'] },
      { h: '3. Fair use of AI', p: ['The Pro plan allows any number of plans, within 300 AI calls per day and 3,000 per month (40 per day and 200 per month on the free plan). These thresholds protect the service against abuse; a message tells you when you reach them.'] },
      { h: '4. Order and payment', p: ['Orders are placed online from "My account": summary, acceptance of these terms, then secure card payment with Stripe. Payment is due on order and then on each renewal. A confirmation is sent by email. Invoices are available from Stripe through "My account".'] },
      { h: '5. Term, renewal and price', p: ['The monthly subscription runs for an indefinite period and is billed each month. The yearly subscription runs for one year and renews automatically for the same period; an email reminds you before the renewal date that you may decline it. Any price change is announced at least 30 days in advance and applies only to the following period: you may cancel before then.'] },
      { h: '6. Cancellation', p: ['You may cancel at any time online, from "Cancel your subscription" (/resilier) or "My account". Cancellation takes effect at the end of the paid period, free of charge, and is confirmed by email. Your plans remain available on the free plan. The publisher may suspend or terminate an account for a serious breach of the terms of use, after informing you, and then refunds the unused period except in case of fraud.'] },
      { h: '7. Right of withdrawal (consumers)', p: [
        'You have 14 days from subscribing to withdraw, without giving a reason, from /retractation, "My account", or by email using the form below.',
        'Because the service starts immediately at your request, withdrawal leads to a refund of the price paid, less the part corresponding to the service provided until your request (article L221-25 of the French Consumer Code). The refund is made within 14 days of your request, to the payment method used.',
        `Form: "To ${field(i.publisherName, 'name or company name')}, ${field(i.address, 'address')}, ${i.email}: I hereby withdraw from my contract for the VelocityLaunch Pro subscription, ordered on …. Name: …. Account email: …. Date: …."`
      ] },
      { h: '8. Legal guarantee of conformity (consumers)', p: ['The service is covered by the legal guarantee of conformity for digital services (articles L224-25-12 and following of the French Consumer Code) for as long as it is supplied. If it does not conform, you are entitled to have it brought into conformity free of charge and without undue delay and, failing that, to a price reduction or termination. This is in addition to the guarantee against hidden defects (articles 1641 and following of the Civil Code).'] },
      { h: '9. Availability and AI-generated content', p: ['The publisher uses best efforts to keep the service available, except for maintenance, provider outages or force majeure. Plans, budgets and analyses are generated by artificial intelligence or automated rules: they are decision aids to be checked before use, not legal, financial or accounting advice.'] },
      { h: '10. Liability', p: ['Towards a business customer, the publisher\'s liability is limited to direct damage, up to the amounts paid over the previous 12 months. This limit does not apply to consumers, or where the law forbids it.'] },
      { h: '11. Business customers', p: ['Late payment: penalties at three times the French legal interest rate and a flat €40 recovery fee (article L441-10 of the French Commercial Code). The right of withdrawal does not apply to businesses. Disputes between businesses are heard by the courts of the publisher\'s registered office.'] },
      { h: '12. Personal data', p: ['See the privacy policy (/confidentialite). You can download or delete your data from "My account".'] },
      { h: '13. Complaints, mediation and governing law', p: [`Send your complaint to ${i.email} first. If unresolved, a consumer may refer it free of charge, within one year of the written complaint, to the consumer mediator: ${mediator()}. French law applies, without depriving consumers of the protections of their country of residence.`] }
    ]
  })
}

export const getLegalDocument = (id, lang) => ({ notices, sales }[id])[lang === 'en' ? 'en' : 'fr']()
