// Auftrag 139: Ein verspaetetes error-Ereignis einer frueheren MP3-Wiedergabe darf nach Pause, Stopp oder Watchdog-Timeout (und auch
// ohne wantEnd) weder einen Fehlerzustand erzeugen noch die intakte Datei dauerhaft als defekt markieren. Regel (aus dem HTML-Standard):
// ein echtes error-Ereignis hat IMMER einen gesetzten MediaError (audio.error !== null); bei audio.error === null ist es veraltet.
// Ein DOM-Ereignis traegt keine Sitzungs-ID, der Elementzustand ist das einzige verlaessliche Plattformsignal.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAudioLearnPlayer, LEARN_STATUS as S } from '../audioLearnPlayer.js'
import { createRecordingSource } from '../audioLearnSources.js'
import { createAudioPlayer } from '../audioPlayer.js'
import { FakeAudio, createFakePack, createTestController, installObjectUrlStub, packFor } from './audioTestHelpers.js'

const tick = (ms) => vi.advanceTimersByTimeAsync(ms)
const fire = (audio, type) => (audio.listeners[type] ?? []).forEach((handler) => handler())
const mediaError = { code: 4, message: 'MEDIA_ELEMENT_ERROR: Format error' }
// Wie ein Browser: neue Quelle -> ended false, error null (die Attrappe tut das nicht von selbst)
function stateful(audio, duration = 4) {
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(audio), 'src')
  Object.defineProperty(audio, 'src', { configurable: true, get() { return descriptor.get.call(this) }, set(value) { descriptor.set.call(this, value); this.ended = false; this.error = null } })
  audio.duration = duration; audio.ended = false; audio.error = null
  // Wie ein Browser: ein erneutes play() ab Position 0 setzt ended zurueck (auch bei gleicher Quelle)
  const play = audio.play.bind(audio)
  audio.play = () => { if (audio.currentTime < audio.duration) audio.ended = false; return play() }
  return audio
}
const staleNull = (audio) => { audio.error = null; fire(audio, 'error') } // spaetes Ereignis: Zustand sagt "kein Fehler"
const realFailure = (audio) => { audio.error = mediaError; fire(audio, 'error') }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('Veraltetes error (Player): nach Pause, Stopp, Timeout, ohne wantEnd', () => {
  const rig = (extra = {}) => {
    const audio = stateful(new FakeAudio()); const onError = vi.fn()
    return { audio, onError, player: createAudioPlayer({ createAudio: () => audio, onError, ...extra }) }
  }

  it('nach Stopp/Pause: spaetes error (null) ruft onError nicht auf, erzeugt keinen Wartenden-Fehler, keine Timer', async () => {
    const { audio, onError, player } = rig()
    const run = await player.play('blob:a', { wantEnd: true })
    player.stop(); expect(await run.ended).toBe('interrupted')
    staleNull(audio); staleNull(audio); await tick(60000)
    expect(onError).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('nach Watchdog-Timeout: spaetes error (null) loest keine zusaetzliche Fehlerbehandlung aus', async () => {
    const { audio, onError, player } = rig()
    const run = await player.play('blob:t', { wantEnd: true })
    await tick(5000 + 2 * 4000); expect(await run.ended).toBe('timeout')
    staleNull(audio); await tick(60000)
    expect(onError).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waehrend einer MP3 OHNE wantEnd: spaetes error (null) markiert die neue Datei nicht', async () => {
    const { audio, onError, player } = rig()
    const first = await player.play('blob:old', { wantEnd: true }); player.stop(); await first.ended
    expect(await player.play('blob:new')).toEqual({ ok: true })
    staleNull(audio)
    expect(onError).not.toHaveBeenCalled()
  })

  it('zwischen Ende und Wiederholung (gleiche URL): spaetes error (null) wird ignoriert, echtes error (MediaError) der aktiven Sitzung zaehlt', async () => {
    const { audio, onError, player } = rig()
    const first = await player.play('blob:same', { wantEnd: true })
    audio.ended = true; fire(audio, 'ended'); expect(await first.ended).toBe('ended')
    staleNull(audio)
    const second = await player.play('blob:same', { wantEnd: true }); const box = { done: false }; second.ended.then(() => { box.done = true })
    staleNull(audio); await tick(0)
    expect(box.done).toBe(false); expect(onError).not.toHaveBeenCalled()
    realFailure(audio); expect(await second.ended).toBe('error')
    expect(onError).toHaveBeenCalledTimes(1); expect(onError).toHaveBeenCalledWith('blob:same')
  })

  it('echtes error (MediaError) ohne wantEnd und mit wantEnd wird weiter gemeldet; ohne Sitzung auch nach einem Stopp (echter Fehler der aktuellen Quelle)', async () => {
    const a = rig(); await a.player.play('blob:plain'); realFailure(a.audio)
    expect(a.onError).toHaveBeenCalledWith('blob:plain')
    const b = rig(); const run = await b.player.play('blob:w', { wantEnd: true }); realFailure(b.audio)
    expect(await run.ended).toBe('error'); expect(b.onError).toHaveBeenCalledWith('blob:w')
    const c = rig(); const stopped = await c.player.play('blob:s', { wantEnd: true }); c.player.stop(); await stopped.ended
    realFailure(c.audio) // MediaError gesetzt: die aktuelle Quelle ist wirklich defekt
    expect(c.onError).toHaveBeenCalledWith('blob:s')
  })

  it('ohne Zustandsangabe (Attrappe, kein error-Attribut) bleibt das bisherige Verhalten', async () => {
    const audio = new FakeAudio(); const onError = vi.fn()
    const player = createAudioPlayer({ createAudio: () => audio, onError })
    await player.play('blob:plain'); fire(audio, 'error')
    expect(onError).toHaveBeenCalledWith('blob:plain')
  })

  it('spaetes ended nach Stopp/Timeout und ohne Sitzung bleibt wirkungslos', async () => {
    const { audio, player } = rig()
    const run = await player.play('blob:e', { wantEnd: true }); player.stop(); await run.ended
    audio.ended = false; fire(audio, 'ended'); fire(audio, 'ended'); await tick(1000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('Listener und Timer wachsen nicht: viele Sitzungen mit spaeten error-Ereignissen', async () => {
    const { audio, onError, player } = rig()
    await player.play('blob:0', { wantEnd: true }); player.stop()
    const counts = () => Object.fromEntries(Object.entries(audio.listeners).map(([type, list]) => [type, list.length]))
    const before = counts()
    for (let i = 1; i <= 40; i++) { const run = await player.play(`blob:${i}`, { wantEnd: true }); staleNull(audio); if (i % 2) player.stop(); else await tick(5000 + 2 * 4000); await run.ended; staleNull(audio) }
    expect(counts()).toEqual(before); expect(onError).not.toHaveBeenCalled()
    player.release(); await tick(60000); expect(vi.getTimerCount()).toBe(0)
  })
})
