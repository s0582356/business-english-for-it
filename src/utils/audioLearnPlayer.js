// Audio-Lernmodus: Zustandssteuerung der Wiedergabe (ohne Vue, ohne Browser-Abhaengigkeit, deshalb gut testbar).
//
// Ablauf je Aufgabe nach einmaligem Play:
//   Frage sprechen -> Denkpause -> Musterantwort sprechen -> Uebergangspause -> naechste Aufgabe -> ... bis Pause oder Listenende.
// Die Liste enthaelt NUR die Aufgaben EINER gewaehlten Rubrik (AUDIO-182); nach der letzten Antwort stoppt der Player (finished), es gibt
// keinen automatischen Wechsel in eine andere Rubrik.
// Denk- und Uebergangspausen: Der Timer ist massgeblich; zusaetzlich bittet der Player die Quelle (source.hold), die Pause als stille Audiostrecke
// ueber dasselbe Audio-Element zu fuellen, damit die Audio-Sitzung (iOS, gesperrter Bildschirm) nicht abreisst.
//
// Zustaende: ready, question, thinking, answer, advancing, paused, error, finished.
//   ready      noch nichts gestartet (z. B. direkt nach dem Oeffnen oder nach Vor/Zurueck ohne Wiedergabe)
//   advancing  kurzer Uebergang zur naechsten Aufgabe
//   finished   letzte Antwort ist gesprochen (zusaetzlich zu den sieben geforderten Zustaenden: das Listenende)
//
// Pause/Fortsetzen: Pause bricht das laufende Sprechsegment ab; Fortsetzen spricht dieses Segment von vorn (Browser-Sprachausgabe
// laesst sich nicht verlaesslich anhalten). In der Denkpause bleibt die Restzeit erhalten.
//
// Schutz vor Doppelstarts/Ueberlappung: jede Bedienung erhoeht `epoch`; jede asynchrone Fortsetzung prueft, ob sie noch gilt.
// Die Quelle (source) spricht genau ein Segment und liefert { ok: true } oder { ok: false, stopped?, message? }.

export const LEARN_STATUS = Object.freeze({
  READY: 'ready',
  QUESTION: 'question',
  THINKING: 'thinking',
  ANSWER: 'answer',
  ADVANCING: 'advancing',
  PAUSED: 'paused',
  ERROR: 'error',
  FINISHED: 'finished',
})

const ACTIVE = new Set([LEARN_STATUS.QUESTION, LEARN_STATUS.THINKING, LEARN_STATUS.ANSWER, LEARN_STATUS.ADVANCING])
export const NO_AUDIO_MESSAGE = 'Audio nicht verfügbar.'
const SOURCE_FAILED = Object.freeze({ ok: false, message: NO_AUDIO_MESSAGE })

export function createAudioLearnPlayer({
  items,
  source,
  startIndex = 0,
  rate = 1,
  thinkSeconds = 3,
  transitionSeconds = 2,
  onChange = () => {},
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (handle) => clearTimeout(handle),
  now = () => Date.now(),
}) {
  const last = items.length - 1
  let epoch = 0
  let disposed = false
  let timer = null
  let sleeping = null // { resolve, endsAt }
  let thinkRemainingMs = null
  const state = {
    status: LEARN_STATUS.READY,
    index: Math.min(Math.max(startIndex, 0), Math.max(last, 0)),
    phase: null, // 'question' | 'think' | 'answer' | null - wo innerhalb der Aufgabe wir stehen
    error: null,
    total: items.length,
  }

  const snapshot = () => ({ ...state, thinkRemainingMs, rate, thinkSeconds, transitionSeconds })
  function set(patch) {
    Object.assign(state, patch)
    onChange(snapshot())
  }

  const isActive = () => ACTIVE.has(state.status)

  function clearSleep(result) {
    if (timer !== null) clearTimer(timer)
    timer = null
    const current = sleeping
    sleeping = null
    current?.resolve(result)
  }

  // Wartet die Restzeit der Denkpause ab; true = abgelaufen, false = unterbrochen (Pause, Wechsel, Ende).
  function sleep(ms) {
    try {
      source.hold?.(ms)
    } catch {
      // eine defekte Quelle darf die Steuerung nie blockieren
    }
    return new Promise((resolve) => {
      sleeping = { resolve, endsAt: now() + ms }
      timer = setTimer(() => { timer = null; sleeping = null; resolve(true) }, ms)
    })
  }

  function stopSound() {
    try {
      source.stop?.()
    } catch {
      // eine defekte Quelle darf die Steuerung nie blockieren
    }
  }

  function fail(result) {
    stopSound()
    set({ status: LEARN_STATUS.ERROR, error: result?.message ?? NO_AUDIO_MESSAGE })
  }

  // Die Quelle meldet "gestoppt", obwohl der Player nichts angefordert hat (z. B. anderes Audio hat uebernommen): sicherer Zustand
  // ist Pause an dieser Stelle - kein Fehlertext, kein Weiterschalten, Fortsetzen nur durch den Nutzer.
  function interrupted() {
    clearSleep(false)
    set({ status: LEARN_STATUS.PAUSED })
  }

  async function run(startPhase) {
    const mine = ++epoch
    let phase = startPhase
    for (;;) {
      const item = items[state.index]
      if (phase === 'question') {
        set({ status: LEARN_STATUS.QUESTION, phase: 'question', error: null })
        let result
        try { result = await source.speak(item.questionSegment, { rate }) } catch { result = SOURCE_FAILED } // eine werfende Quelle darf nie haengen lassen
        if (mine !== epoch) return
        if (!result.ok) return result.stopped ? interrupted() : fail(result)
        phase = 'think'
      }
      if (phase === 'think') {
        if (thinkRemainingMs === null) thinkRemainingMs = thinkSeconds * 1000
        if (thinkRemainingMs > 0) {
          set({ status: LEARN_STATUS.THINKING, phase: 'think', error: null })
          const finished = await sleep(thinkRemainingMs)
          if (mine !== epoch || !finished) return
        }
        thinkRemainingMs = null
        phase = 'answer'
      }
      if (phase === 'answer') {
        set({ status: LEARN_STATUS.ANSWER, phase: 'answer', error: null })
        let result
        try { result = await source.speak(item.answerSegment, { rate }) } catch { result = SOURCE_FAILED }
        if (mine !== epoch) return
        if (!result.ok) return result.stopped ? interrupted() : fail(result)
        if (state.index >= last) {
          set({ status: LEARN_STATUS.FINISHED, phase: null })
          return
        }
        set({ status: LEARN_STATUS.ADVANCING, index: state.index + 1, phase: null })
        if (transitionSeconds > 0) {
          const finished = await sleep(transitionSeconds * 1000)
          if (mine !== epoch || !finished) return
        }
        phase = 'question'
      }
    }
  }

  // Muss synchron aus dem Tippen kommen (iOS verlangt eine Nutzergeste fuer den ersten Start).
  function play() {
    if (disposed || items.length === 0 || isActive()) return
    try {
      source.unlock?.()
    } catch {
      // Entsperren ist nur eine Hilfe
    }
    if (state.status === LEARN_STATUS.FINISHED) {
      thinkRemainingMs = null
      set({ index: 0, phase: null })
    }
    run(state.phase ?? 'question')
  }

  function pause() {
    if (disposed || !isActive()) return
    epoch++
    if (state.status === LEARN_STATUS.THINKING && sleeping) thinkRemainingMs = Math.max(0, sleeping.endsAt - now())
    clearSleep(false)
    stopSound()
    set({ status: LEARN_STATUS.PAUSED })
  }

  function toggle() {
    if (isActive()) pause()
    else play()
  }

  function goTo(target) {
    if (disposed || items.length === 0) return
    const index = Math.min(Math.max(target, 0), last)
    if (index === state.index) return // Listenanfang/-ende: nichts zu tun, laufende Wiedergabe nicht neu starten
    const wasPlaying = isActive()
    epoch++
    clearSleep(false)
    stopSound()
    thinkRemainingMs = null
    set({ index, phase: null, error: null, status: wasPlaying ? state.status : state.status === LEARN_STATUS.READY ? LEARN_STATUS.READY : LEARN_STATUS.PAUSED })
    if (wasPlaying) run('question')
  }

  function setRate(value) {
    rate = value // gilt ab dem naechsten Segment
    onChange(snapshot())
  }

  function setThinkSeconds(value) {
    thinkSeconds = value // gilt ab der naechsten Denkpause; eine laufende/pausierte Restzeit bleibt bestehen
    onChange(snapshot())
  }

  function setTransitionSeconds(value) {
    transitionSeconds = value // gilt ab der naechsten Uebergangspause
    onChange(snapshot())
  }

  function dispose() {
    if (disposed) return
    disposed = true
    epoch++
    clearSleep(false)
    stopSound()
  }

  return {
    play,
    pause,
    toggle,
    next: () => goTo(state.index + 1),
    previous: () => goTo(state.index - 1),
    goTo,
    setRate,
    setThinkSeconds,
    setTransitionSeconds,
    dispose,
    get state() { return snapshot() },
  }
}
