// Einstellungen und Position des Audio-Lernmodus, nur lokal (localStorage).
//
// Gespeichert werden ausschliesslich Steuerungswerte (Tempo, Pausen, Anzeige), die zuletzt gewaehlte Rubrik (ID) und die zuletzt
// bearbeitete Aufgabe als ID. Niemals Frage-, Antwort- oder Uebersetzungstexte aus privaten Bibliotheken.

export const LEARN_STORAGE_KEY = 'businessEnglishAudioLearn:v2'
export const LEARN_RATES = Object.freeze([0.8, 0.85, 0.9, 1, 1.1])
// Nicht (mehr) unterstuetzte gespeicherte Werte (z. B. 0,75 oder 1,25 aus frueheren Staenden) fallen auf 0,90x zurueck; gueltige bleiben erhalten.
export const FALLBACK_LEARN_RATE = 0.9
export const LEARN_THINK_SECONDS = Object.freeze([0, 3, 5, 8, 12])
export const LEARN_TRANSITION_SECONDS = Object.freeze([1, 2, 3, 5])
export const DEFAULT_LEARN_SETTINGS = Object.freeze({ rate: 1, thinkSeconds: 5, transitionSeconds: 2, showText: true, keepScreenOn: true })

export const formatLearnRate = (rate) => `${rate.toFixed(2).replace('.', ',')}×`

export function loadAudioLearnState() {
  const state = { ...DEFAULT_LEARN_SETTINGS, rubricId: null, position: null }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LEARN_STORAGE_KEY))
    if (parsed?.schemaVersion !== 2) return state
    if (parsed.rate !== undefined) state.rate = LEARN_RATES.includes(parsed.rate) ? parsed.rate : FALLBACK_LEARN_RATE
    if (LEARN_THINK_SECONDS.includes(parsed.thinkSeconds)) state.thinkSeconds = parsed.thinkSeconds
    if (LEARN_TRANSITION_SECONDS.includes(parsed.transitionSeconds)) state.transitionSeconds = parsed.transitionSeconds
    if (typeof parsed.showText === 'boolean') state.showText = parsed.showText
    if (typeof parsed.keepScreenOn === 'boolean') state.keepScreenOn = parsed.keepScreenOn
    if (typeof parsed.rubricId === 'string') state.rubricId = parsed.rubricId
    if (typeof parsed.position?.rubricId === 'string' && typeof parsed.position?.key === 'string') state.position = { rubricId: parsed.position.rubricId, key: parsed.position.key }
  } catch {
    // Fehlender oder beschaedigter Speicher: Standardwerte.
  }
  return state
}

// Rueckgabe: ob gespeichert wurde (Speicher voll/gesperrt: die Sitzung laeuft trotzdem weiter).
export function saveAudioLearnState({ rate, thinkSeconds, transitionSeconds, showText, keepScreenOn, rubricId, position }) {
  try {
    window.localStorage.setItem(LEARN_STORAGE_KEY, JSON.stringify({
      schemaVersion: 2,
      rate: LEARN_RATES.includes(rate) ? rate : FALLBACK_LEARN_RATE,
      thinkSeconds: LEARN_THINK_SECONDS.includes(thinkSeconds) ? thinkSeconds : DEFAULT_LEARN_SETTINGS.thinkSeconds,
      transitionSeconds: LEARN_TRANSITION_SECONDS.includes(transitionSeconds) ? transitionSeconds : DEFAULT_LEARN_SETTINGS.transitionSeconds,
      showText: Boolean(showText),
      keepScreenOn: Boolean(keepScreenOn),
      rubricId: typeof rubricId === 'string' ? rubricId : null,
      position: position ? { rubricId: position.rubricId, key: position.key } : null,
    }))
    return true
  } catch {
    return false
  }
}
