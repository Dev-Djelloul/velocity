import { useEffect, useState } from 'react'
import { content } from './contentI18n'
import { requestTranslation } from './serverStorage'

// Bornes d'un appel au serveur (en deçà de celles de l'endpoint /translate).
const BATCH_ITEMS = 40
const BATCH_CHARS = 5000
const ITEM_CHARS = 3000

// Paires exactes FR/EN tirées du dictionnaire du moteur à règles : gratuites et instantanées.
function buildDictionary() {
  const toEn = new Map()
  const toFr = new Map()
  const walk = (fr, en) => {
    if (typeof fr === 'string' && typeof en === 'string') {
      if (!toEn.has(fr)) toEn.set(fr, en)
      if (!toFr.has(en)) toFr.set(en, fr)
    } else if (fr && en && typeof fr === 'object' && typeof en === 'object') {
      Object.keys(fr).forEach(key => walk(fr[key], en[key]))
    }
  }
  walk(content.fr, content.en)
  return { en: toEn, fr: toFr }
}

const dictionary = buildDictionary()
// Mémoire de la session et demandes en cours, par langue cible : un même texte affiché à
// deux endroits (cloche et tableau de bord) n'est traduit qu'une fois.
const memory = { fr: new Map(), en: new Map() }
const inFlight = { fr: new Map(), en: new Map() }

// Les chaînes sans mot (chiffres, "2–5 %", identifiants) n'ont rien à traduire.
const hasWords = (text) => /[A-Za-zÀ-ÿ]{2,}/.test(text)

function batches(texts) {
  const out = []
  let batch = []
  let size = 0
  texts.forEach(text => {
    if (batch.length && (batch.length >= BATCH_ITEMS || size + text.length > BATCH_CHARS)) {
      out.push(batch)
      batch = []
      size = 0
    }
    batch.push(text)
    size += text.length
  })
  if (batch.length) out.push(batch)
  return out
}

// Renvoie une Map texte d'origine → traduction. Échoue si un seul lot échoue : un plan à
// moitié traduit serait pire que le plan d'origine (les lots réussis restent en mémoire).
export async function translateTexts(texts, targetLang) {
  const result = new Map()
  const waiting = []
  const missing = []
  for (const text of new Set(texts)) {
    if (!text || !hasWords(text) || text.length > ITEM_CHARS) continue
    const known = memory[targetLang].get(text) ?? dictionary[targetLang].get(text)
    if (known != null) result.set(text, known)
    else if (inFlight[targetLang].has(text)) waiting.push([text, inFlight[targetLang].get(text)])
    else missing.push(text)
  }
  batches(missing).forEach(batch => {
    const request = requestTranslation(batch, targetLang)
    batch.forEach((text, i) => {
      const promise = request.then(translated => {
        if (!translated?.[i]) throw new Error('translation_failed')
        memory[targetLang].set(text, translated[i])
        return translated[i]
      })
      inFlight[targetLang].set(text, promise)
      promise.catch(() => {}).finally(() => inFlight[targetLang].delete(text))
      waiting.push([text, promise])
    })
  })
  const resolved = await Promise.all(waiting.map(([text, promise]) => promise.then(t => [text, t])))
  resolved.forEach(([text, translated]) => result.set(text, translated))
  return result
}

// Découpage en mots plutôt que \b (qui ne connaît pas les lettres accentuées) ou des
// assertions arrière (absentes des anciens Safari).
const FRENCH_WORDS = new Set('le la les des une du de pour avec sur est et vos votre tes ton ta au aux dans par plus sans'.split(' '))
const ENGLISH_WORDS = new Set('the and of to for with your you is are on in from by more without this that'.split(' '))

// Langue d'un texte libre dont on ne connaît pas l'origine — null si on ne peut pas trancher.
export function detectLang(text) {
  const words = text.toLowerCase().split(/[^a-zà-ÿ]+/)
  const fr = words.filter(w => FRENCH_WORDS.has(w)).length + (text.match(/[éèêàâùûîïôç]/gi)?.length || 0)
  const en = words.filter(w => ENGLISH_WORDS.has(w)).length
  if (fr === en) return null
  return fr > en ? 'fr' : 'en'
}

// Affichage de textes libres (détail d'une notification, résultat d'un agent) dans la
// langue de l'interface : le texte d'origine reste affiché tant que la traduction n'est pas
// arrivée, et le résultat est gardé sur l'appareil pour ne pas la redemander.
const CACHE_KEY = 'plp_translation_cache'
const CACHE_MAX = 300

function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {} } catch { return {} }
}

let displayCache = readCache()

const cacheKey = (text, lang) => `${lang}:${text}`

function remember(translations, lang) {
  translations.forEach((translated, text) => { displayCache[cacheKey(text, lang)] = translated })
  const keys = Object.keys(displayCache)
  keys.slice(0, Math.max(0, keys.length - CACHE_MAX)).forEach(key => delete displayCache[key])
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(displayCache)) } catch { /* stockage plein : on garde la mémoire de session */ }
}

// La mémoire de session complète le cache borné : sans elle, une longue liste dont les premières
// entrées sont aussitôt évincées relancerait sa traduction en boucle.
const known = (text, lang) => displayCache[cacheKey(text, lang)] ?? memory[lang].get(text) ?? dictionary[lang].get(text)

// `texts` : uniquement ceux écrits dans l'autre langue (c'est à l'appelant d'en juger).
export function useTranslatedTexts(texts, lang) {
  const [, setVersion] = useState(0)
  const pending = texts.filter(text => text && known(text, lang) == null)
  const pendingKey = pending.join('\n')

  useEffect(() => {
    if (!pending.length) return
    let cancelled = false
    translateTexts(pending, lang)
      .then(translations => {
        remember(translations, lang)
        if (!cancelled) setVersion(v => v + 1)
      })
      .catch(() => { /* le texte d'origine reste affiché */ })
    return () => { cancelled = true }
  }, [pendingKey, lang])

  return (text) => (text && known(text, lang)) || text
}
