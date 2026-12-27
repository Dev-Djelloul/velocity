// Retour d'autorisation Notion/Jira/GitHub/Google Agenda : le Worker renvoie ici un ticket
// chiffré. Il est mis de côté dès le chargement (avant que le routeur ne réécrive l'adresse),
// puis confirmé avec la session de la personne connectée (voir App.jsx).
const KEY = 'plp_oauth_ticket'

const params = new URLSearchParams(window.location.search)
const incoming = params.get('oauth_ticket')
if (incoming) {
  sessionStorage.setItem(KEY, incoming)
  params.delete('oauth_ticket')
  const query = params.toString()
  window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : ''))
}

export function takeOAuthTicket() {
  const ticket = sessionStorage.getItem(KEY)
  if (ticket) sessionStorage.removeItem(KEY)
  return ticket
}
