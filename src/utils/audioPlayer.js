// Ein einziges, wiederverwendetes HTMLAudioElement (kein Web Audio).
//
// - Immer nur ein Audio gleichzeitig: play() stoppt das vorherige.
// - Race-Schutz: jedes play()/stop() erhoeht requestId; verspaetete
//   play()-Promises (AbortError nach Wechsel, spaete Rejections) werden als
//   "stale" verworfen und nie als Fehler gewertet.
// - Auf iOS muss das Element einmal per Nutzergeste "entsperrt" werden;
//   danach duerfen programmatische play()-Aufrufe (Autoplay) klappen.
//   unlock() spielt dafuer ein winziges stilles Audio.

function silentWavUrl() {
  const sampleCount = 800
  const bytes = new Uint8Array(44 + sampleCount)
  const view = new DataView(bytes.buffer)
  const writeText = (offset, text) => [...text].forEach((char, index) => { bytes[offset + index] = char.charCodeAt(0) })
  writeText(0, 'RIFF')
  view.setUint32(4, 36 + sampleCount, true)
  writeText(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, 8000, true)
  view.setUint32(28, 8000, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true) // 8 bit
  writeText(36, 'data')
  view.setUint32(40, sampleCount, true)
  bytes.fill(128, 44) // 8-bit PCM: 128 = Stille
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `data:audio/wav;base64,${btoa(binary)}`
}

export function createAudioPlayer({
  createAudio = () => new Audio(),
  onError = () => {},
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (handle) => clearTimeout(handle),
  // Ende-Watchdog (nur bei wantEnd): Frist = Grundzeit + Faktor x Restdauer / Tempo; bei unbekannter/ungueltiger Dauer eine feste Obergrenze.
  endWatchdog = {},
} = {}) {
  const watchdog = { baseMs: 5000, factor: 2, unknownDurationMs: 180000, ...endWatchdog }
  let audio = null
  let requestId = 0
  let currentUrl = null
  let unlocked = false
  let playbackRate = 1
  // Einmalige Tempo-Vorgabe fuer genau eine Wiedergabe (z. B. "langsam" im Lerncoach);
  // die globale Einstellung bleibt unveraendert. null = globales Tempo.
  let rateOverride = null
  // Wartet jemand auf das Ende der aktuellen Wiedergabe (Audio-Lernmodus)? Genau ein Wartender; jede neue Wiedergabe,
  // jedes stop()/release()/unlock() beendet ihn mit 'interrupted', ein Fehler der Quelle mit 'error'.
  let endWaiter = null
  // Ende-Watchdog (Auftrag 135): Meldet der Browser weder ended noch error, wuerde das Ende-Versprechen ewig offen bleiben.
  // Der Timer gehoert zum Wartenden: jedes Beenden des Wartens (ended, error, stop, neue Wiedergabe, release, unlock, Timeout) loescht ihn.
  let watchdogTimer = null
  let watchdogId = 0
  // Sitzungs-Identitaet (Auftrag 137): Das Medienelement wird absichtlich wiederverwendet (iOS entsperrt nur ein Element per Nutzergeste),
  // und Medienereignisse tragen keine Kennung. Ein spaetes oder doppeltes ended/error einer frueheren Wiedergabe kaeme sonst bei der
  // Wartenden der neuen an. Deshalb gehoert jedem Warten eine Sitzung { id, progressed, afterEnded }; ein Ereignis gilt nur, wenn
  //   - die Sitzung noch die aktuelle Wiedergabe ist (id === requestId, Quelle passt) UND
  //   - der ZUSTAND des Elements es belegt: ended === true bzw. error gesetzt. Ist der Zustand falsch (ended false, error null), ist das
  //     Ereignis veraltet. Fehlt die Zustandsangabe (Test-Attrappen), gilt als Beleg: die vorherige Sitzung wurde nicht durch ein
  //     ended beendet, oder die neue hat eigenen Fortschritt gezeigt (afterEnded/progressed).
  let session = null
  let lastSettle = null // Grund, mit dem das letzte Warten beendet wurde

  function clearWatchdog() {
    if (watchdogTimer !== null) clearTimer(watchdogTimer)
    watchdogTimer = null
  }

  function settleWaiter(reason) {
    clearWatchdog()
    const waiter = endWaiter
    endWaiter = null
    if (waiter) {
      lastSettle = reason
      session = null
      waiter(reason)
    }
  }

  // Frist ab jetzt: Restdauer (aus Dauer und aktueller Position) geteilt durch das aktuelle Tempo; ohne gueltige Dauer die Obergrenze.
  function watchdogBudgetMs(target) {
    const duration = target.duration
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
      const position = Number.isFinite(target.currentTime) ? target.currentTime : 0
      const rate = target.playbackRate > 0 ? target.playbackRate : 1
      return watchdog.baseMs + (watchdog.factor * Math.max(0, duration - position) * 1000) / rate
    }
    return watchdog.unknownDurationMs
  }

  function armWatchdog(id) {
    clearWatchdog()
    const target = audio
    watchdogId = id
    watchdogTimer = setTimer(() => {
      watchdogTimer = null
      if (!endWaiter || id !== requestId) return
      try {
        target.pause()
        target.currentTime = 0
      } catch {
        // Element ohne geladene Quelle - harmlos.
      }
      settleWaiter('timeout')
    }, watchdogBudgetMs(target))
  }

  // Fortschritt, bekannte Dauer oder neues Tempo: Frist aus Restdauer und Tempo neu berechnen (nur solange jemand wartet).
  function rearmWatchdog() {
    if (endWaiter && watchdogId === requestId && currentUrl && audio.src === currentUrl) armWatchdog(watchdogId)
  }

  // Beim Laden einer neuen Quelle setzt der Browser playbackRate auf
  // defaultPlaybackRate zurueck - deshalb werden beide gesetzt, und zwar
  // NACH dem Setzen von src.
  function applyRate(target) {
    const rate = rateOverride ?? playbackRate
    target.defaultPlaybackRate = rate
    target.playbackRate = rate
  }

  function element() {
    if (!audio) {
      audio = createAudio()
      audio.preload = 'auto'
      audio.addEventListener?.('error', () => {
        // Nur Fehler der aktuell gewaehlten Quelle melden (nicht die stille Unlock-Datei).
        if (!(currentUrl && audio.src === currentUrl)) return
        // Ein echtes error-Ereignis hat IMMER einen gesetzten MediaError (audio.error !== null; der Medien-Ladealgorithmus setzt ihn bei
        // jeder neuen Quelle auf null zurueck). Ist er null, ist das Ereignis veraltet - egal ob gerade eine Sitzung wartet, nach Stopp,
        // Pause oder Timeout, waehrend einer Wiedergabe ohne wantEnd oder bei gleicher URL: Es darf weder einen Fehlerzustand erzeugen
        // noch die intakte Datei dauerhaft als defekt markieren (onError -> Controller). Ein spaetes error mit gesetztem MediaError
        // betrifft die aktuelle Quelle selbst und bleibt ein echter Fehler.
        const real = audio.error
        if (real === null) return
        // Ohne Zustandsangabe (nur Test-Attrappen, echte Browser liefern null oder MediaError): Historie wie beim ended (siehe oben).
        if (real === undefined && session && session.id === requestId && session.afterEnded && !session.progressed) return
        settleWaiter('error')
        onError(currentUrl)
      })
      audio.addEventListener?.('ended', () => {
        if (!(currentUrl && audio.src === currentUrl) || !session || session.id !== requestId) return
        const state = audio.ended
        // Beleg fuer ein echtes Ende der AKTUELLEN Quelle: ended === true; ohne Zustandsangabe zaehlt die Sitzungshistorie (siehe oben).
        const genuine = state === true || (typeof state !== 'boolean' && (!session.afterEnded || session.progressed))
        if (genuine) settleWaiter('ended')
      })
      audio.addEventListener?.('timeupdate', () => { if (session && session.id === requestId && audio.currentTime > 0) session.progressed = true })
      // Safari setzt die Rate teils erst beim Laden der Metadaten zurueck.
      audio.addEventListener?.('loadedmetadata', () => { if (currentUrl && audio.src === currentUrl) applyRate(audio) })
      for (const type of ['timeupdate', 'durationchange', 'ratechange', 'loadedmetadata']) audio.addEventListener?.(type, rearmWatchdog)
    }
    return audio
  }

  function stop() {
    requestId++
    settleWaiter('interrupted')
    if (!audio) return
    try {
      audio.pause()
      audio.currentTime = 0
    } catch {
      // z. B. Element ohne geladene Quelle - harmlos.
    }
  }

  // Liefert { ok: true, ended } | { ok: false, stale: true } | { ok: false, error }.
  // ended (nur mit wantEnd: true): Promise<'ended' | 'interrupted' | 'error' | 'timeout'>; ohne wantEnd bleibt das Ergebnis { ok: true }.
  async function play(url, { rate = null, wantEnd = false } = {}) {
    const id = ++requestId
    settleWaiter('interrupted')
    rateOverride = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null
    const target = element()
    try {
      target.pause()
      target.muted = false // ein noch laufender unlock() darf echte Wiedergabe nicht stummschalten
      if (currentUrl !== url || target.src !== url) {
        currentUrl = url
        target.src = url
      }
      target.currentTime = 0
      applyRate(target) // gilt fuer Frage, Loesung, Wiederholen und Autoplay gleich
      await target.play()
      if (id !== requestId) return { ok: false, stale: true }
      unlocked = true
      if (!wantEnd) return { ok: true }
      const ended = new Promise((resolve) => { endWaiter = resolve })
      session = { id, progressed: false, afterEnded: lastSettle === 'ended' }
      if (target.ended === true) settleWaiter('ended')
      else armWatchdog(id)
      return { ok: true, ended }
    } catch (error) {
      if (id !== requestId) return { ok: false, stale: true }
      return { ok: false, error }
    }
  }

  // Muss synchron aus einem Nutzer-Klick/Tap aufgerufen werden.
  function unlock() {
    if (unlocked) return
    const target = element()
    const id = ++requestId
    settleWaiter('interrupted')
    try {
      currentUrl = null
      target.src = silentWavUrl()
      target.muted = true
      const attempt = target.play()
      Promise.resolve(attempt).then(() => {
        if (id === requestId) target.pause()
        unlocked = true
      }).catch(() => {}).finally(() => { target.muted = false })
    } catch {
      target.muted = false
    }
  }

  // Gibt die Quelle des Elements frei (z. B. vor dem Revoken der Object-URLs bei Packwechsel/dispose).
  function release() {
    requestId++
    settleWaiter('interrupted')
    currentUrl = null
    if (!audio) return
    try {
      audio.pause()
      if (typeof audio.removeAttribute === 'function') audio.removeAttribute('src')
      else audio.src = ''
    } catch {
      // Element ohne Quelle - harmlos.
    }
  }

  // Wirkt sofort auch auf laufende Wiedergabe und auf jede folgende.
  function setPlaybackRate(rate) {
    playbackRate = rate
    if (audio && currentUrl) applyRate(audio) // ein aktives Einmal-Tempo (rateOverride) bleibt davon unberuehrt
  }

  return {
    play,
    stop,
    unlock,
    release,
    setPlaybackRate,
    get isUnlocked() { return unlocked },
    get currentUrl() { return currentUrl },
  }
}
