// Audio-Controller: ein Objekt pro App (per provide/inject an die Renderer).
//
// Haelt das geladene Audio-Pack (nur im Speicher), die zwei Einstellungen,
// einen kleinen Object-URL-Cache und den einzigen Player. Audio ist reine
// Zusatzfunktion: jeder Fehler (fehlende/defekte Datei, blockiertes Autoplay)
// fuehrt nur dazu, dass fuer die betroffene Datei kein Audio angeboten wird -
// niemals zu einer Exception, die den Lernfluss stoert.

import { computed, ref, shallowRef } from 'vue'
import { getAudioFileNames } from './audioKeys.js'
import { combineAudioPacks } from './audioPack.js'
import { createAudioPlayer } from './audioPlayer.js'
import { defaultAudioPolicy } from './audioPolicy.js'
import { loadAudioSettings, parsePlaybackRate, saveAudioSettings } from './audioSettings.js'

export const AUDIO_CONTROLLER_KEY = 'audioController'

// Aktuelle Frage + Loesung + naechste Frage; mehr wird nicht vorgehalten.
const MAX_CACHED_URLS = 6

const NO_FILES = Object.freeze({ q: null, s: null })

export function createAudioController({ createAudio, policy = defaultAudioPolicy } = {}) {
  const initialSettings = loadAudioSettings()
  const audioEnabled = ref(initialSettings.audioEnabled)
  const autoPlay = ref(initialSettings.autoPlay)
  const playbackRate = ref(initialSettings.playbackRate)
  const pack = shallowRef(null)
  const hasPack = computed(() => pack.value !== null)
  const packRevision = ref(0)
  const brokenRevision = ref(0)
  const autoplayBlocked = ref(false)

  const broken = new Set()
  const urlCache = new Map() // Dateiname -> Object-URL (Blob liegt nur im Speicher)
  // Object-URL-Besitz: JEDE erzeugte URL steht in createdUrls, bis sie genau einmal freigegeben wird.
  // retiredUrls: aus dem Cache entfernt, aber noch Quelle des Players - Freigabe, sobald der Player
  // eine andere Quelle hat oder stoppt (nie unter einer laufenden Wiedergabe wegziehen).
  const createdUrls = new Set()
  const retiredUrls = new Set()
  const pendingLoads = new Map()
  let disposed = false
  const fileNamesByItem = new WeakMap() // item -> Map(profil -> Promise<{q,s}>)
  const partsOf = (candidate) => candidate.parts ?? [candidate]
  // Namen des zweiten W3-Profils gelten nur, solange ein dafuer verifiziertes Paket geladen ist.
  // Das umfasst heute den Pilot und spaeter das vollstaendige 410er-Paket; ein bloss passender
  // Dateiname in einem anderen ZIP aktiviert das Profil weiterhin nicht.
  const stagedPackLoaded = (profile) => (pack.value ? partsOf(pack.value).some((part) => part.w3?.profile === profile && part.w3?.verified === true) : false)
  let currentOwner = null
  let playSeq = 0

  const player = createAudioPlayer({
    createAudio,
    onError: (url) => {
      for (const [name, cachedUrl] of urlCache) if (cachedUrl === url) markBroken(name)
    },
  })

  player.setPlaybackRate(playbackRate.value)

  function revokeUrl(url) {
    retiredUrls.delete(url)
    if (!createdUrls.delete(url)) return // schon freigegeben: nie doppelt revoken
    if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
  }

  function releaseRetired({ force = false } = {}) {
    for (const url of [...retiredUrls]) if (force || url !== player.currentUrl) revokeUrl(url)
  }

  function revoke(name) {
    const url = urlCache.get(name)
    if (!url) return
    urlCache.delete(name)
    if (url === player.currentUrl) retiredUrls.add(url)
    else revokeUrl(url)
  }

  function markBroken(name) {
    if (broken.has(name)) return
    broken.add(name)
    revoke(name)
    brokenRevision.value++
  }

  function trimCache() {
    while (urlCache.size > MAX_CACHED_URLS) revoke(urlCache.keys().next().value)
  }

  // Alles freigeben (Packwechsel, dispose): erst die Quelle des Players loesen, dann jede URL einmal revoken.
  function releaseAllUrls() {
    player.release()
    urlCache.clear()
    pendingLoads.clear()
    for (const url of [...createdUrls]) revokeUrl(url)
    retiredUrls.clear()
  }

  // Liest EINE Datei aus dem Pack (bei Bedarf) und macht daraus eine Object-URL.
  function loadUrl(name) {
    if (urlCache.has(name)) return Promise.resolve(urlCache.get(name))
    if (pendingLoads.has(name)) return pendingLoads.get(name)

    const promise = (async () => {
      const currentPack = pack.value
      if (!currentPack || broken.has(name) || typeof URL.createObjectURL !== 'function') return null
      try {
        const blob = await currentPack.getBlob(name)
        if (disposed || !blob || pack.value !== currentPack) return null // veraltete Anfrage: keine URL erzeugen
        const url = URL.createObjectURL(blob)
        createdUrls.add(url)
        urlCache.set(name, url)
        trimCache()
        return url
      } catch {
        markBroken(name)
        return null
      }
    })()
    pendingLoads.set(name, promise)
    // nur den eigenen Eintrag entfernen: ein Packwechsel kann fuer denselben Namen schon eine neuere Anfrage angelegt haben
    promise.finally(() => { if (pendingLoads.get(name) === promise) pendingLoads.delete(name) })
    return promise
  }

  // { q, s }: Dateinamen, die im Pack WIRKLICH vorhanden (und nicht als defekt
  // markiert) sind, sonst null. Der Dateiname haengt vom Text-Hash ab - ein
  // geaenderter Text findet daher kein altes Audio.
  async function resolveFiles(item) {
    const currentPack = pack.value
    if (!currentPack || !item) return NO_FILES
    if (!policy.isAreaAudioAllowed(item.areaId)) return NO_FILES
    let byProfile = fileNamesByItem.get(item)
    if (!byProfile) {
      byProfile = new Map()
      fileNamesByItem.set(item, byProfile)
    }
    const namesFor = (profile) => {
      if (!byProfile.has(profile)) byProfile.set(profile, getAudioFileNames(item.areaId, item, profile).catch(() => NO_FILES))
      return byProfile.get(profile)
    }
    const profiles = [policy.profileForArea(item.areaId)]
    const pilotProfile = policy.pilotProfileForArea?.(item.areaId) ?? null
    if (pilotProfile && stagedPackLoaded(pilotProfile)) profiles.unshift(pilotProfile) // verifiziertes V4-Audio hat Vorrang, sonst bleibt das Hauptprofil
    const usable = (name) => (name && currentPack.has(name) && !broken.has(name) ? name : null)
    const result = { q: null, s: null }
    for (const profile of profiles) {
      const { q, s } = await namesFor(profile)
      result.q ??= usable(q)
      result.s ??= usable(s)
    }
    return result
  }

  // Bereitet Object-URLs vor (nicht abspielen!). Die Loesung darf technisch
  // vorbereitet werden; abgespielt wird sie nur nach der Abgabe.
  async function prepare(files) {
    await Promise.all([files?.q, files?.s].filter(Boolean).map((name) => loadUrl(name)))
  }

  async function prefetchQuestion(item) {
    if (!pack.value || !audioEnabled.value) return
    const files = await resolveFiles(item)
    if (files.q) await loadUrl(files.q)
  }

  function stop(owner) {
    if (owner !== undefined && owner !== currentOwner) return
    playSeq++
    currentOwner = null
    player.stop()
    releaseRetired({ force: true }) // gestoppt: zurueckgestellte URLs werden nicht mehr gebraucht
  }

  // { started, ended } - started: Wiedergabe gestartet; ended: Promise<'ended' | 'interrupted' | 'error'> (nur bei started).
  // Wirft nie. rate: optionales Einmal-Tempo nur fuer diese Wiedergabe (null = globales Tempo).
  async function startFile(name, { owner = null, auto = false, rate = null, wantEnd = false } = {}) {
    const failed = { started: false, ended: null }
    if (!audioEnabled.value || !name || !pack.value) return failed
    const seq = ++playSeq
    currentOwner = owner

    let url = urlCache.get(name)
    if (!url) {
      player.stop()
      url = await loadUrl(name)
      if (seq !== playSeq || !url) return failed
    }

    const playing = player.play(url, { rate, wantEnd })
    releaseRetired() // der Player hat jetzt eine neue Quelle: zurueckgestellte URLs freigeben
    const result = await playing
    if (seq !== playSeq || result.stale) return failed
    if (result.ok) {
      autoplayBlocked.value = false
      return { started: true, ended: result.ended }
    }
    if (result.error?.name === 'NotAllowedError') {
      // iOS/Safari hat das automatische Starten blockiert: kein Fehler, nur Hinweis.
      if (auto) autoplayBlocked.value = true
      return failed
    }
    markBroken(name)
    return failed
  }

  // AUDIO-182 (Audio-Lernmodus): stille Audiostrecke ueber dasselbe wiederverwendete Audio-Element. Sie haelt die Audio-Sitzung waehrend
  // Denk- und Uebergangspausen offen (wichtig fuer iOS bei gesperrtem Bildschirm) und ist reiner Zusatz: Ergebnis wird nicht abgewartet.
  const silenceUrls = new Map() // ganze Sekunden -> Object-URL
  function silenceUrl(ms) {
    const seconds = Math.max(1, Math.min(60, Math.ceil(ms / 1000)))
    if (!silenceUrls.has(seconds)) {
      const rate = 8000
      const bytes = rate * 2 * seconds
      const buffer = new ArrayBuffer(44 + bytes)
      const view = new DataView(buffer)
      const text = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
      text(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); text(8, 'WAVE'); text(12, 'fmt ')
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
      view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
      text(36, 'data'); view.setUint32(40, bytes, true)
      silenceUrls.set(seconds, URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' })))
    }
    return silenceUrls.get(seconds)
  }

  function playSilence(ms, { owner = null } = {}) {
    if (!audioEnabled.value || !pack.value || typeof URL.createObjectURL !== 'function') return false
    try {
      playSeq++
      currentOwner = owner
      Promise.resolve(player.play(silenceUrl(ms), { rate: 1 })).catch(() => {})
      return true
    } catch {
      return false
    }
  }

  // true = Wiedergabe gestartet. Wirft nie.
  async function playFile(name, options) {
    return (await startFile(name, options)).started
  }

  function setPack(newPack) {
    const previous = pack.value
    stop()
    releaseAllUrls()
    disposed = false
    broken.clear()
    pack.value = newPack
    packRevision.value++
    autoplayBlocked.value = false
    previous?.close?.()
  }

  // Ergaenzt das aktive Pack, statt es zu ersetzen (z. B. W2-Audio plus Lerncoach-Audio).
  // Jedes ZIP (Teil) des neuen Packs wird einzeln geprueft:
  //   - derselbe Dateiname wie ein geladenes ZIP ersetzt dieses (erneutes Laden), sofern das neue ZIP
  //     nicht mit anderen geladenen ZIPs kollidiert;
  //   - ueberschneiden sich Audio-Dateinamen mit einem anderen geladenen ZIP, wird NUR dieses ZIP abgelehnt
  //     (nichts wird still ueberschrieben); unabhaengige ZIPs desselben Imports werden trotzdem ergaenzt.
  // Rueckgabe: { ok, accepted: [Dateinamen], rejected: [{ fileName, names }] }; ok = mindestens ein ZIP aktiv uebernommen.
  // Wird nichts uebernommen, bleibt der bisherige Zustand voellig unveraendert.
  function addPack(newPack) {
    const partsOf = (candidate) => candidate.parts ?? [candidate]
    const incoming = partsOf(newPack)
    const current = pack.value
    if (!current) {
      setPack(newPack)
      return { ok: true, accepted: incoming.map((part) => part.fileName), rejected: [] }
    }

    const existing = partsOf(current)
    const accepted = []
    const rejected = []
    for (const part of incoming) {
      const taken = new Set(existing.filter((other) => other.fileName !== part.fileName).flatMap((other) => other.names()))
      const names = part.names().filter((name) => taken.has(name))
      if (names.length > 0) rejected.push({ part, names })
      else accepted.push(part)
    }

    let combined = null
    if (accepted.length > 0) {
      const replacedNames = new Set(accepted.map((part) => part.fileName))
      try {
        combined = combineAudioPacks([...existing.filter((part) => !replacedNames.has(part.fileName)), ...accepted])
      } catch {
        // Unerwartete Ueberschneidung der neuen ZIPs untereinander: nichts uebernehmen, Zustand bleibt.
        rejected.push(...accepted.map((part) => ({ part, names: [] })))
        accepted.length = 0
      }
    }
    for (const entry of rejected) entry.part.close?.()
    const result = { ok: accepted.length > 0, accepted: accepted.map((part) => part.fileName), rejected: rejected.map((entry) => ({ fileName: entry.part.fileName, names: entry.names })) }
    if (!combined) return result

    // Behaltene Teile leben im neuen kombinierten Pack weiter: nur ersetzte Teile werden geschlossen.
    const replaced = existing.filter((part) => accepted.some((candidate) => candidate.fileName === part.fileName))
    stop()
    releaseAllUrls()
    disposed = false
    broken.clear()
    pack.value = combined
    packRevision.value++
    autoplayBlocked.value = false
    for (const part of replaced) part.close?.()
    return result
  }

  function persist() {
    saveAudioSettings({ audioEnabled: audioEnabled.value, autoPlay: autoPlay.value, playbackRate: playbackRate.value })
  }

  function setAudioEnabled(value) {
    audioEnabled.value = Boolean(value)
    if (!audioEnabled.value) stop()
    persist()
  }

  function setAutoPlay(value) {
    autoPlay.value = Boolean(value)
    persist()
  }

  // value darf eine Zahl oder der String eines Range-Inputs sein; nur die zehn
  // Rasterwerte 0.75-1.20 werden akzeptiert, alles andere wird ignoriert.
  function setPlaybackRate(value) {
    const rate = parsePlaybackRate(typeof value === 'string' ? Number(value) : value)
    if (rate === null) return false
    playbackRate.value = rate
    player.setPlaybackRate(rate)
    persist()
    return true
  }

  function unlock() {
    if (pack.value) player.unlock()
  }

  function dispose() {
    stop()
    disposed = true
    releaseAllUrls()
    for (const url of silenceUrls.values()) if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
    silenceUrls.clear()
  }

  return {
    audioEnabled,
    autoPlay,
    playbackRate,
    hasPack,
    packRevision,
    brokenRevision,
    autoplayBlocked,
    setPack,
    addPack,
    setAudioEnabled,
    setAutoPlay,
    setPlaybackRate,
    resolveFiles,
    prepare,
    prefetchQuestion,
    playFile,
    playSilence,
    playFileUntilEnd: (name, options) => startFile(name, { ...options, wantEnd: true }),
    stop,
    unlock,
    dispose,
  }
}
