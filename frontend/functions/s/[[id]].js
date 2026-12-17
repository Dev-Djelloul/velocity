import { servePlanMeta } from '../_shared/ogMeta.js'

export async function onRequest(context) {
  const { request } = context
  const id = new URL(request.url).pathname.split('/').filter(Boolean).pop()
  return servePlanMeta(request, context, { fetchPath: `/shares/${id}`, ogId: id })
}
