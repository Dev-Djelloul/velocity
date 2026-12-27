import { useState } from 'react'
import { t } from '../lib/i18n'
import { sendContractRequest, isServerConfigured } from '../lib/serverStorage'
import SubscriptionSection from './SubscriptionSection'
import { IconArrowLeft } from './Icons'
import '../styles/InfoModal.css'
import '../styles/LegalPage.css'

// Pages publiques /resilier et /retractation : connecté, on agit directement sur son
// abonnement ; sinon on peut se connecter ou envoyer la demande avec un formulaire.
export default function ContractPage({ lang, type, isSignedIn, onSignIn, onBack, onChanged }) {
  const fr = lang !== 'en'
  const withdraw = type === 'withdraw'
  const [form, setForm] = useState({ name: '', email: '', reference: '', website: '' })
  const [status, setStatus] = useState(null)
  const set = key => e => setForm(f => ({ ...f, [key]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setStatus('sending')
    const { ok, data } = await sendContractRequest({ ...form, type, lang })
    setStatus(ok ? (data.emailSent ? 'sent' : 'sent_no_email') : 'error')
  }

  return (
    <div className="legal-page">
      <button className="legal-page-back" onClick={onBack}>
        <IconArrowLeft width={16} height={16} /> {t(lang, 'auth.backToHome')}
      </button>
      <div className="legal-page-card card">
        <div className="legal-page-title">
          <h1>{withdraw ? (fr ? 'Renoncer à votre abonnement' : 'Withdraw from your subscription') : (fr ? 'Résilier votre abonnement' : 'Cancel your subscription')}</h1>
        </div>
        <div className="info-modal-content">
          <p>{withdraw
            ? (fr ? 'Consommateurs : vous avez 14 jours après la souscription pour renoncer à votre abonnement, sans motif.' : 'Consumers: you have 14 days after subscribing to withdraw, without giving a reason.')
            : (fr ? 'La résiliation est gratuite et prend effet à la fin de la période payée.' : 'Cancellation is free and takes effect at the end of the paid period.')}</p>

          {isSignedIn && isServerConfigured
            ? <SubscriptionSection lang={lang} focus={type} onChanged={onChanged} />
            : <p><button className="btn-secondary" onClick={onSignIn}>{fr ? 'Me connecter pour le faire en ligne' : 'Sign in to do it online'}</button></p>}

          <h2>{isSignedIn ? (fr ? 'Ou envoyez votre demande' : 'Or send your request') : (fr ? 'Sans vous connecter' : 'Without signing in')}</h2>
          {status === 'sent' || status === 'sent_no_email' ? (
            <p role="status">{status === 'sent'
              ? (fr ? 'Demande envoyée. Un accusé de réception vous a été adressé par email.' : 'Request sent. An acknowledgment has been emailed to you.')
              : (fr ? 'Demande envoyée, mais l\'accusé de réception n\'a pas pu partir. Conservez une capture de cette page.' : 'Request sent, but the acknowledgment could not be emailed. Keep a screenshot of this page.')}</p>
          ) : (
            <form className="contract-form" onSubmit={submit}>
              <label>{fr ? 'Nom et prénom' : 'Full name'}<input required maxLength={100} value={form.name} onChange={set('name')} autoComplete="name" /></label>
              <label>{fr ? 'Email du compte' : 'Account email'}<input required type="email" maxLength={200} value={form.email} onChange={set('email')} autoComplete="email" /></label>
              <label>{fr ? 'Référence ou date de commande (facultatif)' : 'Order reference or date (optional)'}<input maxLength={200} value={form.reference} onChange={set('reference')} /></label>
              <input className="contract-trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set('website')} name="website" />
              {status === 'error' && <p className="upgrade-note" role="alert">{fr ? 'L\'envoi a échoué. Écrivez à contact@digitalblueskye.com.' : 'Sending failed. Please email contact@digitalblueskye.com.'}</p>}
              <button className="btn-primary" type="submit" disabled={status === 'sending'}>
                {withdraw ? (fr ? 'Confirmer la rétractation' : 'Confirm withdrawal') : (fr ? 'Notification de la résiliation' : 'Confirm cancellation')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
