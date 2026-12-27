// Jeton de session joint aux appels au Worker (voir backend/src/lib/auth.js), qui ne croit
// plus aucun userId envoyé sans lui. En mode démo (sans Clerk), il n'y en a pas : seul un
// Worker local avec AUTH_DEV_INSECURE accepte ces appels.
let tokenGetter = null

// Branché par AuthProvider (lib/auth.jsx) sur useAuth().getToken de Clerk.
export function setTokenGetter(getter) {
  tokenGetter = getter
}

export async function getAuthToken() {
  try {
    return (await tokenGetter?.()) || null
  } catch {
    return null
  }
}

export async function authHeaders(headers = {}) {
  const token = await getAuthToken()
  return token ? { ...headers, Authorization: `Bearer ${token}` } : headers
}
