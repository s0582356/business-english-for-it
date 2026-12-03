// Erweiterung fuer den Audio-Lernmodus: das Ende einer Wiedergabe ist abwartbar (nur mit wantEnd); bestehendes Verhalten bleibt.
import { describe, expect, it } from 'vitest'
import { createAudioPlayer } from '../audioPlayer.js'
import { FakeAudio } from './audioTestHelpers.js'

const setup = () => {
  const element = new FakeAudio()
  return { element, player: createAudioPlayer({ createAudio: () => element }) }
}
const fire = (element, type) => (element.listeners[type] ?? []).forEach((handler) => handler())

describe('createAudioPlayer: Ende der Wiedergabe', () => {
  it('ohne wantEnd bleibt das Ergebnis { ok: true } (kein Verhaltensunterschied fuer bestehende Aufrufer)', async () => {
    const { player } = setup()
    expect(await player.play('blob:a')).toEqual({ ok: true })
  })

  it('mit wantEnd: "ended" beim Ereignis ended der aktuellen Quelle', async () => {
    const { element, player } = setup()
    const result = await player.play('blob:a', { wantEnd: true })
    expect(result.ok).toBe(true)
    fire(element, 'ended')
    expect(await result.ended).toBe('ended')
  })

  it('"interrupted" bei stop(), bei neuer Wiedergabe und bei release()', async () => {
    const { player } = setup()
    const first = await player.play('blob:a', { wantEnd: true })
    player.stop()
    expect(await first.ended).toBe('interrupted')
    const second = await player.play('blob:b', { wantEnd: true })
    const third = await player.play('blob:c', { wantEnd: true })
    expect(await second.ended).toBe('interrupted')
    player.release()
    expect(await third.ended).toBe('interrupted')
  })

  it('"error" bei einem Fehler der aktuellen Quelle; ein spaetes ended einer alten Quelle zaehlt nicht', async () => {
    const { element, player } = setup()
    const first = await player.play('blob:a', { wantEnd: true })
    fire(element, 'error')
    expect(await first.ended).toBe('error')
    const second = await player.play('blob:b', { wantEnd: true })
    element.src = 'blob:anderes' // Quelle nicht mehr die aktuelle
    fire(element, 'ended')
    player.stop()
    expect(await second.ended).toBe('interrupted')
  })
})
