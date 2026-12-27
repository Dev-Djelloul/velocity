import { useEffect, useState } from 'react'
import { fetchSubscription, cancelSubscription, resumeSubscription, withdrawSubscription, openBillingPortal, isServerConfigured } from '../lib/serverStorage'
import { formatDateShort } from '../lib/dateFormat'

// Abonnement dans « Mon compte » et sur les pages /resilier et /retractation. Chaque acte
// irréversible est confirmé par un second bouton au libellé explicite (art. L215-1-1 et
// L221-21), puis accusé par email par le serveur.
export default function SubscriptionSection({ lang, focus, onChanged }) {
  const fr = lang !== 'en'
  const [state, setState] = useState({ loading: true })
  const [confirming, setConfirming] = useState(focus || null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = () => fetchSubscription().then(({ ok, data }) => setState(ok ? data : { error: true }))
  useEffect(() => { if (isServerConfigured) load() }, [])

  if (!isServerConfigured || state.loading) return null
  const sub = state.subscription
  // Rien à gérer pour un compte gratuit, sauf si l'on est venu exprès résilier.
  if (!state.error && !sub && !state.billing && !focus) return null

  const date = iso => formatDateShort(iso, lang)
  const money = cents => new Intl.NumberFormat(fr ? 'fr-FR' : 'en-GB', { style: 'currency', currency: 'EUR' }).format(cents / 100)
  const emailNote = sent => sent
    ? (fr ? ' Un email de confirmation vous a été envoyé.' : ' A confirmation email has been sent.')
    : (fr ? ' L\'email de confirmation n\'a pas pu partir : conservez cette page (capture) comme preuve.' : ' The confirmation email could not be sent: keep a screenshot of this page as proof.')

  const act = async (request, success) => {
    setBusy(true)
    setMessage(null)
    const { ok, data } = await request()
    setBusy(false)
    setConfirming(null)
    if (!ok) {
      setMessage(fr ? 'L\'opération a échoué. Réessayez, ou écrivez-nous : contact@digitalblueskye.com' : 'The operation failed. Try again, or email us: contact@digitalblueskye.com')
      return
    }
    setMessage(success(data))
    await load()
    onChanged?.()
  }

  const manage = async () => {
    const { ok, data } = await openBillingPortal()
    if (ok && data.url) window.location.href = data.url
    else setMessage(fr ? 'L\'espace de facturation est indisponible pour le moment.' : 'The billing area is unavailable at the moment.')
  }

  return (
    <div className="account-section card" id="subscription">
      <h3>{fr ? 'Mon abonnement' : 'My subscription'}</h3>
      {state.error && <p className="account-security-note">{fr ? 'Impossible de lire votre abonnement pour le moment.' : 'Your subscription cannot be loaded at the moment.'}</p>}
      {!state.error && !sub && <p className="account-security-note">{fr ? 'Aucun abonnement en cours.' : 'No active subscription.'}</p>}
      {sub && (
        <p>
          <strong>Pro · {sub.interval === 'year' ? (fr ? 'annuel' : 'yearly') : (fr ? 'mensuel' : 'monthly')}</strong>
          {sub.amount != null && ` · ${money(sub.amount)}`}<br />
          {sub.currentPeriodEnd && (sub.cancelAtPeriodEnd
            ? (fr ? `Résilié : prend fin le ${date(sub.currentPeriodEnd)}.` : `Cancelled: ends on ${date(sub.currentPeriodEnd)}.`)
            : (fr ? `Prochain renouvellement le ${date(sub.currentPeriodEnd)}.` : `Renews on ${date(sub.currentPeriodEnd)}.`))}
        </p>
      )}
      {message && <p className="upgrade-note" role="status">{message}</p>}

      {sub && confirming === 'cancel' && !sub.cancelAtPeriodEnd && (
        <div className="subscription-confirm">
          <p>{fr
            ? `Résiliation de VelocityLaunch Pro. Vous gardez l'accès jusqu'au ${date(sub.currentPeriodEnd)} et ne serez plus prélevé·e.`
            : `Cancellation of VelocityLaunch Pro. You keep access until ${date(sub.currentPeriodEnd)} and will not be charged again.`}</p>
          <button className="btn-danger" disabled={busy} onClick={() => act(() => cancelSubscription(lang), data => (fr ? `Résiliation enregistrée, effective le ${date(data.endsAt)}.` : `Cancellation recorded, effective ${date(data.endsAt)}.`) + emailNote(data.emailSent))}>
            {fr ? 'Notification de la résiliation' : 'Confirm cancellation'}
          </button>
          <button className="btn-secondary" onClick={() => setConfirming(null)}>{fr ? 'Retour' : 'Back'}</button>
        </div>
      )}

      {sub && confirming === 'withdraw' && sub.canWithdraw && (
        <div className="subscription-confirm">
          <p>{fr
            ? 'Rétractation : l\'accès Pro s\'arrête immédiatement. Le prix payé vous est remboursé sous 14 jours, moins la part du service déjà fournie.'
            : 'Withdrawal: Pro access stops immediately. The price paid is refunded within 14 days, less the part of the service already provided.'}</p>
          <button className="btn-danger" disabled={busy} onClick={() => act(() => withdrawSubscription(lang), data => (fr ? `Rétractation enregistrée. Remboursement dû : ${money(data.refund)}.` : `Withdrawal recorded. Refund due: ${money(data.refund)}.`) + emailNote(data.emailSent))}>
            {fr ? 'Confirmer la rétractation' : 'Confirm withdrawal'}
          </button>
          <button className="btn-secondary" onClick={() => setConfirming(null)}>{fr ? 'Retour' : 'Back'}</button>
        </div>
      )}

      {!confirming && (
        <div className="subscription-actions">
          {sub && !sub.cancelAtPeriodEnd && <button className="btn-secondary" onClick={() => setConfirming('cancel')}>{fr ? 'Résilier votre abonnement' : 'Cancel your subscription'}</button>}
          {sub?.cancelAtPeriodEnd && <button className="btn-primary" disabled={busy} onClick={() => act(resumeSubscription, () => (fr ? 'Votre abonnement continue.' : 'Your subscription continues.'))}>{fr ? 'Annuler la résiliation' : 'Keep my subscription'}</button>}
          {sub?.canWithdraw && <button className="btn-secondary" onClick={() => setConfirming('withdraw')}>{fr ? 'Renoncer à votre abonnement' : 'Withdraw from your subscription'}</button>}
          {state.billing && <button className="btn-secondary" onClick={manage}>{fr ? 'Factures et moyen de paiement' : 'Invoices and payment method'}</button>}
        </div>
      )}
    </div>
  )
}
