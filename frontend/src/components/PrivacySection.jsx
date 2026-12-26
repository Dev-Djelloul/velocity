import { useState } from 'react'
import { t } from '../lib/i18n'
import { getAllPlans } from '../lib/planStorage'
import { getAllDrafts } from '../lib/draftStorage'
import { downloadBlob } from '../lib/pdfExport'
import { useUser, useAuth } from '../lib/auth'
import { fetchAccountExport, deleteAccount, isServerConfigured } from '../lib/serverStorage'

// Export RGPD (toutes les données locales à ce compte : plans, brouillons, préférences).
// La suppression de compte n'est proposée ici qu'en mode démo (pas de backend Clerk) —
// en mode réel, elle vit uniquement dans la carte "Sécurité & connexion" juste au-dessus
// (même panneau Clerk), pour éviter deux boutons qui mènent au même endroit.
export default function PrivacySection({ lang, userId }) {
  const { user } = useUser()
  const { signOut } = useAuth()
  const [confirmDelete, setConfirmDelete] = useState(false)

  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(null)
  const fr = lang !== 'en'

  const exportAllData = async () => {
    setFailed(null)
    let server = null
    if (isServerConfigured) {
      const { ok, data: serverData } = await fetchAccountExport()
      if (!ok) setFailed(fr ? 'Les données du serveur n\'ont pas pu être jointes : le fichier ne contient que celles de ce navigateur.' : 'Server data could not be included: the file only holds what is stored in this browser.')
      else server = serverData
    }
    const data = {
      server,
      exportedAt: new Date().toISOString(),
      account: {
        id: userId,
        email: user?.primaryEmailAddress?.emailAddress || null,
        name: user?.fullName || null
      },
      plans: getAllPlans(),
      drafts: getAllDrafts(),
      preferences: {
        lang: localStorage.getItem('plp_lang'),
        theme: localStorage.getItem('plp_theme'),
        timezone: localStorage.getItem('plp_timezone'),
        dateFormat: localStorage.getItem('plp_date_format'),
        currency: localStorage.getItem('plp_currency'),
        fontSize: localStorage.getItem('plp_font_size'),
        highContrast: localStorage.getItem('plp_high_contrast'),
        reduceMotion: localStorage.getItem('plp_reduce_motion')
      }
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    downloadBlob(blob, `velocitylaunch-mes-donnees-${Date.now()}.json`)
  }

  const removeAccount = async () => {
    setFailed(null)
    if (isServerConfigured) {
      setBusy(true)
      const { ok } = await deleteAccount()
      setBusy(false)
      if (!ok) {
        setFailed(fr ? 'La suppression a échoué, rien n\'a été perdu. Réessayez ou écrivez à contact@digitalblueskye.com.' : 'Deletion failed, nothing was lost. Try again or email contact@digitalblueskye.com.')
        return
      }
    }
    localStorage.clear()
    signOut?.()
    setConfirmDelete(false)
    window.location.assign('/')
  }

  return (
    <div className="account-section card">
      <h3>{t(lang, 'settings.privacyTitle')}</h3>

      <div className="settings-row">
        <div>
          <p className="settings-row-label">{t(lang, 'settings.exportDataLabel')}</p>
          <p className="account-security-note">{t(lang, 'settings.exportDataBody')}</p>
        </div>
        <button className="btn-secondary" onClick={exportAllData}>{t(lang, 'settings.exportDataCta')}</button>
      </div>

      <div className="settings-row">
        <div>
          <p className="settings-row-label">{t(lang, 'settings.deleteAccountLabel')}</p>
          <p className="account-security-note">{fr
            ? 'Supprime définitivement votre compte, vos plans personnels, brouillons et connexions, et met fin à votre abonnement. Les plans d\'équipe restent à l\'équipe.'
            : 'Permanently deletes your account, personal plans, drafts and connections, and ends your subscription. Team plans stay with the team.'}</p>
        </div>
        {confirmDelete ? (
          <div className="settings-toggle-group">
            <button className="btn-danger" disabled={busy} onClick={removeAccount}>{t(lang, 'settings.deleteAccountConfirm')}</button>
            <button className="btn-secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>{t(lang, 'settings.deleteAccountCancel')}</button>
          </div>
        ) : (
          <button className="btn-danger" onClick={() => setConfirmDelete(true)}>{t(lang, 'settings.deleteAccountCta')}</button>
        )}
      </div>
      {failed && <p className="upgrade-note" role="alert">{failed}</p>}
    </div>
  )
}
