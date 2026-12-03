// Audio-Lernmodus: Audio-Quelle. Eine Quelle spricht genau EIN Segment und meldet das Ende:
//   speak(segment, { rate }) -> Promise<{ ok: true } | { ok: false, stopped?: true, reason?, message? }>
//   stop(), unlock() (synchron aus dem Tippen), hold(ms) (stille Audiostrecke fuer Denk-/Uebergangspausen), available()
// Segment: { kind: 'question' | 'answer', audioItem: Item fuer die Aufnahme-Zuordnung }
//
// AUDIO-182: Es gibt ausschliesslich vorproduzierte Aufnahmen aus dem lokal geladenen Audio-Pack (Zuordnung ueber den Text-Hash, audioKeys.js).
// Keine Browser-Sprachausgabe, keine Ersatzstimme: fehlt eine Aufnahme, wird die Aufgabe vorab uebersprungen (audioLearnItems.js).
//
// Abbruch: Jede Quelle fuehrt eine "Generation". speak() beginnt eine neue, stop() beendet die aktuelle. Jede asynchrone Fortsetzung prueft
// SYNCHRON, ob ihre Generation noch gilt, bevor sie Ton startet oder ein Ergebnis meldet; sonst liefert sie STOPPED und tut nichts.

const STOPPED = Object.freeze({ ok: false, stopped: true })

// Zeitgrenzen fuer MP3 (Auftrag 135): Laden/Starten hoechstens loadTimeoutMs; die Wiedergabe selbst ueberwacht der Audio-Player
// (audioPlayer.js, Ende-Watchdog nach Restdauer und Tempo) und meldet bei Stillstand 'timeout'. Beide Faelle sind ENDGUELTIGE
// Fehler (final: true): kein stilles Ausweichen auf die Ersatzstimme, der Player geht in den Fehlerzustand ("Erneut" wiederholt).
const LOAD_TIMEOUT = Object.freeze({ ok: false, reason: 'load-timeout', final: true, message: 'Die Aufnahme konnte nicht geladen werden.' })
const PLAY_TIMEOUT = Object.freeze({ ok: false, reason: 'timeout', final: true, message: 'Die Aufnahme hat nicht geantwortet.' })

export function createRecordingSource(controller, {
  loadTimeoutMs = 10000,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (handle) => clearTimeout(handle),
} = {}) {
  const owner = Symbol('audio-learn')
  let generation = 0
  let cancelLoading = null // beendet das Warten auf Namensaufloesung/Laden/Start des aktuellen speak() sofort

  function stopLoading() {
    const cancel = cancelLoading
    cancelLoading = null
    cancel?.()
  }

  // Wartet hoechstens loadTimeoutMs auf `work`. stop() und ein neues speak() beenden das Warten sofort und loeschen den Timer.
  // Ergebnis: { value } | { stopped: true } | { timeout: true }
  function waitLoading(work) {
    return new Promise((resolve, reject) => {
      let done = false
      const release = () => {
        done = true
        clearTimer(timer)
        if (cancelLoading === cancel) cancelLoading = null
      }
      const finish = (result) => { if (!done) { release(); resolve(result) } }
      const cancel = () => finish({ stopped: true })
      const timer = setTimer(() => finish({ timeout: true }), loadTimeoutMs)
      cancelLoading = cancel
      work.then((value) => finish({ value }), (error) => { if (!done) { release(); reject(error) } })
    })
  }

  return {
    available: () => Boolean(controller),
    unlock: () => controller?.unlock(),
    hold: (ms) => { controller?.playSilence?.(ms, { owner }) },
    stop: () => {
      generation++ // entwertet auch ein speak(), das noch Dateiname/MP3 laedt (der Controller kennt den Besitzer erst ab startFile)
      stopLoading()
      controller?.stop(owner)
    },
    async speak(segment, { rate = 1 } = {}) {
      const mine = ++generation
      stopLoading() // ein noch wartendes aelteres speak() ist damit erledigt
      if (!controller || !segment.audioItem) return { ok: false, reason: 'no-recording' }
      const prepare = (async () => {
        const files = await controller.resolveFiles(segment.audioItem)
        if (mine !== generation) return { stopped: true } // inzwischen pausiert/gewechselt: nichts mehr starten
        const name = segment.kind === 'answer' ? files.s : files.q
        if (!name) return { noRecording: true }
        return { run: await controller.playFileUntilEnd(name, { owner, rate }) }
      })()
      const loaded = await waitLoading(prepare)
      if (loaded.timeout) {
        generation++ // ein spaet fertig werdendes Laden darf nichts mehr starten
        controller.stop(owner)
        return LOAD_TIMEOUT
      }
      if (mine !== generation || loaded.stopped || loaded.value.stopped) return STOPPED // MP3 evtl. schon geladen: Stopp hielt sie ueber den Controller an
      if (loaded.value.noRecording) return { ok: false, reason: 'no-recording' }
      const run = loaded.value.run
      if (!run.started) return { ok: false, reason: 'play-failed' }
      const end = await run.ended
      if (mine !== generation) return STOPPED
      if (end === 'ended') return { ok: true }
      if (end === 'interrupted') return STOPPED
      if (end === 'timeout') return PLAY_TIMEOUT
      return { ok: false, reason: 'broken-recording' }
    },
  }
}
