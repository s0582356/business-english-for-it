// Deutsche Verstaendnishilfen (DE-184): ein zentraler, dauerhaft gespeicherter Schalter "Deutsch: An/Aus".
//
// Gespeichert wird ausschliesslich der Wahrheitswert (nie Texte). Der Zustand ist ein einziges, gemeinsam genutztes
// Ref: Lernansichten, Audio-Lernmodus und Kopfzeile lesen und schreiben denselben Wert.
// Deutsche Texte werden nur ANGEZEIGT; es gibt keine deutsche Sprachausgabe.

import { ref } from 'vue'

export const GERMAN_STORAGE_KEY = 'businessEnglishTranslations:v1'
export const MAX_GERMAN_HINT_LENGTH = 1500

function readStored() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(GERMAN_STORAGE_KEY))
    if (parsed?.schemaVersion === 1 && typeof parsed.showGerman === 'boolean') return parsed.showGerman
  } catch {
    // fehlender oder beschaedigter Speicher: Standard
  }
  return true
}

const showGerman = ref(readStored())

// Rueckgabe: ob gespeichert wurde (Speicher gesperrt: Einstellung gilt trotzdem fuer diese Sitzung).
export function saveGermanVisible(value) {
  try {
    window.localStorage.setItem(GERMAN_STORAGE_KEY, JSON.stringify({ schemaVersion: 1, showGerman: Boolean(value) }))
    return true
  } catch {
    return false
  }
}

function setShowGerman(value) {
  showGerman.value = Boolean(value)
  return saveGermanVisible(showGerman.value)
}

const api = Object.freeze({ showGerman, setShowGerman, toggleGerman: () => setShowGerman(!showGerman.value) })

export function useGermanHints() {
  return api
}

// Nur fuer Tests: Zustand neu aus dem Speicher laden.
export function reloadGermanVisible() {
  showGerman.value = readStored()
  return showGerman.value
}

const BLANK = /_{2,}/
const QUOTED_SENTENCE = /["“„][^"”“„]{15,}["”“]/

// Aufgabentexte mit Luecke oder zitiertem Satz duerfen erst NACH der Antwort uebersetzt erscheinen
// (die Uebersetzung wuerde sonst die Loesung andeuten).
export function isPromptSolutionRelevant(prompt) {
  return typeof prompt === 'string' && (BLANK.test(prompt) || QUOTED_SENTENCE.test(prompt))
}

// Welche deutschen Texte duerfen bei einer Quiz-Aufgabe schon VOR der Antwort stehen?
export function earlyPromptGerman(item) {
  const text = item?.de?.prompt
  if (!text || item.type === 'gap' || isPromptSolutionRelevant(item.prompt)) return null
  return text
}

// Deutscher Text der Aufgabe in der Antwortphase (nach Antwort bzw. Pruefen).
export function lateGermanParts(item) {
  const de = item?.de
  if (!de) return { prompt: null, answer: null, steps: null }
  const prompt = item.type !== 'gap' && isPromptSolutionRelevant(item.prompt) ? (de.prompt ?? null) : null
  return { prompt, answer: de.answer ?? null, steps: de.steps ?? null }
}
