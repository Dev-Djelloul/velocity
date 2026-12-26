import { useState } from 'react'
import { createCheckoutSession } from '../lib/serverStorage'
import { LEGAL_INFO } from '../lib/legalInfo'
import { IconRocket, IconX } from './Icons'

// Dernière étape avant le paiement : récapitulatif, acceptation des CGV, demande d'accès
// immédiat et bouton qui dit clairement qu'on paie (art. L221-14 et L221-25).
export default function CheckoutModal({ lang, interval, onClose }) {
  const fr = lang !== 'en'
  const yearly = interval === 'year'
  const [terms, setTerms] = useState(false)
  const [immediate, setImmediate_] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const pay = async () => {
    setLoading(true)
    setError(null)
    const { ok, data } = await createCheckoutSession({ interval, lang, acceptTerms: terms, immediateAccess: immediate })
    if (ok && data.url) {
      window.location.href = data.url
      return
    }
    setLoading(false)
    const messages = {
      sales_closed: fr ? 'La souscription n\'est pas encore ouverte.' : 'Subscriptions are not open yet.',
      already_subscribed: fr ? 'Vous avez déjà un abonnement en cours (voir Mon compte).' : 'You already have a subscription (see My account).',
      interval_unavailable: fr ? 'L\'abonnement annuel n\'est pas disponible pour le moment.' : 'The yearly subscription is not available at the moment.'
    }
    setError(messages[data.error] || (fr ? 'Le paiement n\'a pas pu démarrer. Réessayez plus tard.' : 'Payment could not start. Please try again later.'))
  }

  const price = yearly ? (fr ? '90 € par an' : '€90 per year') : (fr ? '9 € par mois' : '€9 per month')
  const vat = LEGAL_INFO.vatFranchise === true ? (fr ? 'TVA non applicable, art. 293 B du CGI' : 'VAT not applicable (art. 293 B CGI)') : (fr ? 'TVA comprise' : 'VAT included')

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal card checkout-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-title" onClick={e => e.stopPropagation()}>
        <button className="upgrade-modal-close" onClick={onClose} aria-label={fr ? 'Fermer' : 'Close'}><IconX width={16} height={16} /></button>
        <h3 id="checkout-title">{fr ? 'Récapitulatif de votre commande' : 'Your order summary'}</h3>
        <ul className="checkout-summary">
          <li><strong>VelocityLaunch Pro</strong> : {fr ? 'générations de plans illimitées (usage raisonnable de l\'IA), 5 espaces d\'équipe, intégrations, export PPTX' : 'unlimited plan generations (fair use of AI), 5 team spaces, integrations, PPTX export'}</li>
          <li><strong>{price}</strong> · {vat}</li>
          <li>{yearly
            ? (fr ? 'Engagement d\'un an, reconduit automatiquement, résiliable à tout moment avec effet à l\'échéance.' : 'One-year term, renews automatically, cancel at any time with effect at the end of the term.')
            : (fr ? 'Sans engagement, renouvelé chaque mois, résiliable à tout moment.' : 'No commitment, renews monthly, cancel at any time.')}</li>
          <li>{fr ? 'Consommateurs : 14 jours pour vous rétracter.' : 'Consumers: 14 days to withdraw.'}</li>
        </ul>
        <label className="checkout-consent">
          <input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} />
          <span>{fr ? 'J\'accepte les ' : 'I accept the '}<a href="/cgv" target="_blank" rel="noopener">{fr ? 'conditions générales de vente' : 'terms of sale'}</a>.</span>
        </label>
        <label className="checkout-consent">
          <input type="checkbox" checked={immediate} onChange={e => setImmediate_(e.target.checked)} />
          <span>{fr
            ? 'Je demande l\'accès immédiat au service. Si je me rétracte dans les 14 jours, je paierai la part du service déjà fournie.'
            : 'I ask for immediate access to the service. If I withdraw within 14 days, I will pay for the part of the service already provided.'}</span>
        </label>
        {error && <p className="upgrade-note" role="alert">{error}</p>}
        <button className="btn-primary checkout-pay" disabled={!terms || !immediate || loading} onClick={pay}>
          <IconRocket width={14} height={14} /> {loading ? (fr ? 'Redirection…' : 'Redirecting…') : (fr ? 'Commander avec obligation de paiement' : 'Order with obligation to pay')}
        </button>
      </div>
    </div>
  )
}
