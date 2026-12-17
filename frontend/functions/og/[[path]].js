// Proxy /og/* -> Worker backend (les _redirects de Pages ne savent pas proxifier vers
// une URL externe). Évite d'exposer l'URL *.workers.dev brute aux robots sociaux.
const BACKEND_URL = 'https://velocity-launch.djelloulabid75.workers.dev'

export async function onRequest({ request }) {
  const url = new URL(request.url)
  return fetch(`${BACKEND_URL}${url.pathname}${url.search}`, { method: request.method, headers: request.headers })
}
