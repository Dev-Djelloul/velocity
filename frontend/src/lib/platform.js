// L'application Android (Google Play) est le site affiché dans une « Trusted Web Activity ».
// Google Play interdit d'y vendre un abonnement numérique avec un autre moyen de paiement que
// le sien : on n'y propose donc aucun achat.
export function isAndroidApp() {
  try {
    if (document.referrer.startsWith('android-app://')) sessionStorage.setItem('plp_android_app', '1')
    return sessionStorage.getItem('plp_android_app') === '1'
  } catch {
    return false
  }
}
