import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEARN_STATUS, createAudioLearnPlayer } from '../audioLearnPlayer.js'

const S = LEARN_STATUS
const makeItems = (count) => Array.from({ length: count }, (_, i) => ({
  id: `t-${i + 1}`,
  questionSegment: { kind: 'question', text: `Q${i + 1}`, parts: [`Q${i + 1}`], audioItem: null },
  answerSegment: { kind: 'answer', text: `A${i + 1}`, parts: [`A${i + 1}`], audioItem: null },
}))

// Steuerbare Quelle: jedes speak() bleibt offen, bis der Test es beendet. Zaehlt gleichzeitige Wiedergaben (Ueberlappung).
function fakeSource() {
  const source = {
    spoken: [],
    rates: [],
    open: [],
    maxConcurrent: 0,
    stops: 0,
    unlocks: 0,
    speak(segment, { rate }) {
      source.spoken.push(segment.text)
      source.rates.push(rate)
      return new Promise((resolve) => {
        const entry = { segment, resolve }
        source.open.push(entry)
        source.maxConcurrent = Math.max(source.maxConcurrent, source.open.length)
      })
    },
    stop() {
      source.stops++
      for (const entry of source.open.splice(0)) entry.resolve({ ok: false, stopped: true })
    },
    unlock() { source.unlocks++ },
    // beendet das aktuell offene Segment erfolgreich
    async finish(result = { ok: true }) {
      const entry = source.open.shift()
      entry.resolve(result)
      await flush()
    },
  }
  return source
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
const track = () => { const seen = []; return { seen, onChange: (snapshot) => seen.push(snapshot.status) } }
const dedupe = (list) => list.filter((status, i) => status !== list[i - 1])

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('Audio-Lernmodus: Zustandsfolge', () => {
  it('Frage -> Denkpause -> Antwort -> naechste Aufgabe -> ... -> Ende, ohne weiteres Tippen', async () => {
    const source = fakeSource()
    const { seen, onChange } = track()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source, thinkSeconds: 3, onChange })
    expect(player.state.status).toBe(S.READY)
    player.play()
    await flush()
    expect(source.spoken).toEqual(['Q1'])
    await source.finish()
    expect(player.state.status).toBe(S.THINKING)
    expect(source.spoken).toEqual(['Q1']) // in der Denkpause wird nichts gesprochen
    await vi.advanceTimersByTimeAsync(3000)
    expect(source.spoken).toEqual(['Q1', 'A1'])
    await source.finish()
    expect(source.spoken).toEqual(['Q1', 'A1', 'Q2']) // automatisch zur naechsten Aufgabe
    expect(player.state.index).toBe(1)
    await source.finish()
    await vi.advanceTimersByTimeAsync(3000)
    await source.finish()
    expect(source.spoken).toEqual(['Q1', 'A1', 'Q2', 'A2'])
    expect(player.state.status).toBe(S.FINISHED)
    expect(dedupe(seen)).toEqual([S.QUESTION, S.THINKING, S.ANSWER, S.ADVANCING, S.QUESTION, S.THINKING, S.ANSWER, S.FINISHED])
    expect(source.maxConcurrent).toBe(1)
  })

  it('Denkpause 0 ueberspringt den Zustand thinking', async () => {
    const source = fakeSource()
    const { seen, onChange } = track()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, thinkSeconds: 0, onChange })
    player.play()
    await flush()
    await source.finish()
    expect(source.spoken).toEqual(['Q1', 'A1'])
    await source.finish()
    expect(dedupe(seen)).toEqual([S.QUESTION, S.ANSWER, S.FINISHED])
  })

  it.each([0, 3, 5, 8])('Denkpause %i s dauert genau so lange', async (seconds) => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, thinkSeconds: seconds })
    player.play()
    await flush()
    await source.finish()
    if (seconds === 0) {
      expect(source.spoken).toEqual(['Q1', 'A1'])
      return
    }
    await vi.advanceTimersByTimeAsync(seconds * 1000 - 1)
    expect(player.state.status).toBe(S.THINKING)
    expect(source.spoken).toEqual(['Q1'])
    await vi.advanceTimersByTimeAsync(1)
    expect(player.state.status).toBe(S.ANSWER)
    expect(source.spoken).toEqual(['Q1', 'A1'])
  })

  it.each([0.75, 0.9, 1, 1.25])('Tempo %s wird an jedes Segment uebergeben; Aenderung gilt ab dem naechsten Segment', async (rate) => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, rate, thinkSeconds: 0 })
    player.play()
    await flush()
    player.setRate(rate === 1 ? 0.75 : 1)
    await source.finish()
    expect(source.rates).toEqual([rate, rate === 1 ? 0.75 : 1])
  })

  it('Play im Zustand finished beginnt wieder bei der ersten Aufgabe', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, thinkSeconds: 0 })
    player.play(); await flush(); await source.finish(); await source.finish()
    expect(player.state.status).toBe(S.FINISHED)
    player.play(); await flush()
    expect(source.spoken.at(-1)).toBe('Q1')
    expect(player.state.status).toBe(S.QUESTION)
  })
})

describe('Audio-Lernmodus: Pause und Fortsetzen', () => {
  it('Pause waehrend der Frage stoppt den Ton; Fortsetzen spricht die Frage genau einmal neu', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, thinkSeconds: 3 })
    player.play(); await flush()
    player.pause(); await flush()
    expect(player.state.status).toBe(S.PAUSED)
    expect(source.open).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(60000)
    expect(source.spoken).toEqual(['Q1']) // nichts laeuft im Hintergrund weiter
    player.play(); await flush()
    expect(source.spoken).toEqual(['Q1', 'Q1'])
    expect(player.state.status).toBe(S.QUESTION)
  })

  it('Pause in der Denkpause friert die Restzeit ein; Fortsetzen wartet nur den Rest', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, thinkSeconds: 8 })
    player.play(); await flush(); await source.finish()
    await vi.advanceTimersByTimeAsync(3000)
    player.pause()
    expect(player.state.thinkRemainingMs).toBe(5000)
    await vi.advanceTimersByTimeAsync(60000)
    expect(source.spoken).toEqual(['Q1']) // keine Antwort waehrend der Pause
    expect(player.state.status).toBe(S.PAUSED)
    player.play(); await flush()
    expect(player.state.status).toBe(S.THINKING)
    await vi.advanceTimersByTimeAsync(4999)
    expect(source.spoken).toEqual(['Q1'])
    await vi.advanceTimersByTimeAsync(1)
    expect(source.spoken).toEqual(['Q1', 'A1'])
  })

  it('Pause waehrend der Antwort: Fortsetzen spricht die Antwort neu, ohne die Aufgabe zu wechseln', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source, thinkSeconds: 0 })
    player.play(); await flush(); await source.finish()
    expect(player.state.status).toBe(S.ANSWER)
    player.pause(); await flush()
    expect(player.state.index).toBe(0)
    player.play(); await flush()
    expect(source.spoken).toEqual(['Q1', 'A1', 'A1'])
    expect(player.state.index).toBe(0)
  })

  it('toggle wechselt zwischen Play und Pause', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source })
    player.toggle(); await flush()
    expect(player.state.status).toBe(S.QUESTION)
    player.toggle()
    expect(player.state.status).toBe(S.PAUSED)
  })

  it('Play ruft source.unlock synchron auf (Nutzergeste)', () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source })
    player.play()
    expect(source.unlocks).toBe(1)
  })
})

describe('Audio-Lernmodus: Vorherige/Naechste Aufgabe', () => {
  it('waehrend der Wiedergabe: stoppt den Ton und beginnt die andere Aufgabe mit ihrer Frage', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(3), source, thinkSeconds: 3 })
    player.play(); await flush()
    player.next(); await flush()
    expect(player.state.index).toBe(1)
    expect(source.spoken).toEqual(['Q1', 'Q2'])
    expect(source.open).toHaveLength(1)
    player.previous(); await flush()
    expect(player.state.index).toBe(0)
    expect(source.spoken).toEqual(['Q1', 'Q2', 'Q1'])
    expect(source.maxConcurrent).toBe(1)
  })

  it('ohne Wiedergabe: nur Wechsel, kein Ton; Play startet dann die neue Aufgabe', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(3), source })
    player.next(); await flush()
    expect(player.state.index).toBe(1)
    expect(player.state.status).toBe(S.READY)
    expect(source.spoken).toEqual([])
    player.play(); await flush()
    expect(source.spoken).toEqual(['Q2'])
  })

  it('in der Pause: Wechsel bleibt pausiert und verwirft die Denk-Restzeit', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(3), source, thinkSeconds: 8 })
    player.play(); await flush(); await source.finish()
    await vi.advanceTimersByTimeAsync(2000)
    player.pause()
    player.next(); await flush()
    expect(player.state.status).toBe(S.PAUSED)
    expect(player.state.thinkRemainingMs).toBeNull()
    player.play(); await flush()
    expect(source.spoken.at(-1)).toBe('Q2')
  })

  it('am Listenanfang/-ende passiert nichts (laufende Wiedergabe wird nicht neu gestartet)', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source })
    player.play(); await flush()
    player.previous(); await flush()
    expect(source.spoken).toEqual(['Q1'])
    player.next(); await flush()
    player.next(); await flush()
    expect(player.state.index).toBe(1)
    expect(source.spoken).toEqual(['Q1', 'Q2'])
  })

  it('startIndex setzt die Wiederaufnahme-Position (und wird begrenzt)', () => {
    expect(createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(5), source: fakeSource(), startIndex: 3 }).state.index).toBe(3)
    expect(createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(5), source: fakeSource(), startIndex: 99 }).state.index).toBe(4)
    expect(createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(5), source: fakeSource(), startIndex: -2 }).state.index).toBe(0)
  })
})

describe('Audio-Lernmodus: schnelle Bedienung, Ueberlappung, Ende', () => {
  it('wiederholtes Play startet nur eine Wiedergabe', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source })
    for (let i = 0; i < 6; i++) player.play()
    await flush()
    expect(source.spoken).toEqual(['Q1'])
    expect(source.maxConcurrent).toBe(1)
  })

  it('schnelles Weiter x5 und Pause/Play-Wechsel: nie zwei Audios gleichzeitig, kein verspaetetes Weiterschalten', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(8), source, thinkSeconds: 3 })
    player.play(); await flush()
    for (let i = 0; i < 5; i++) player.next()
    await flush()
    expect(player.state.index).toBe(5)
    expect(source.open).toHaveLength(1)
    for (let i = 0; i < 4; i++) { player.pause(); player.play() }
    await flush()
    expect(source.open).toHaveLength(1)
    expect(source.maxConcurrent).toBe(1)
    expect(player.state.index).toBe(5)
    await source.finish()
    expect(player.state.status).toBe(S.THINKING) // nur die letzte Frage schaltet weiter
  })

  it('ein spaet fertiges, abgebrochenes Segment schaltet nichts mehr weiter', async () => {
    const entries = []
    const source = {
      speak: (segment) => new Promise((resolve) => entries.push({ segment, resolve })),
      stop() {},
    }
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source, thinkSeconds: 0 })
    player.play(); await flush()
    player.pause()
    entries[0].resolve({ ok: true }) // Quelle meldet "fertig", obwohl pausiert wurde
    await flush()
    expect(player.state.status).toBe(S.PAUSED)
    expect(entries).toHaveLength(1)
  })

  it('dispose stoppt den Ton und verhindert jede Fortsetzung', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source, thinkSeconds: 3 })
    player.play(); await flush(); await source.finish()
    player.dispose()
    expect(source.stops).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(10000)
    expect(source.spoken).toEqual(['Q1'])
    player.play(); await flush()
    expect(source.spoken).toEqual(['Q1'])
  })

  it('leere Liste: Play tut nichts', () => {
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: [], source: fakeSource() })
    player.play()
    expect(player.state.status).toBe(S.READY)
    expect(player.state.total).toBe(0)
  })
})

describe('Audio-Lernmodus: Fehlerbehandlung', () => {
  it('nicht verfuegbares Audio: Zustand error mit verstaendlicher Meldung; erneutes Play versucht dieselbe Stelle', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source, thinkSeconds: 0 })
    player.play(); await flush()
    await source.finish({ ok: false, message: 'Dieser Browser hat keine Sprachausgabe.' })
    expect(player.state.status).toBe(S.ERROR)
    expect(player.state.error).toBe('Dieser Browser hat keine Sprachausgabe.')
    expect(player.state.index).toBe(0)
    player.play(); await flush()
    expect(player.state.status).toBe(S.QUESTION)
    expect(player.state.error).toBeNull()
    expect(source.spoken).toEqual(['Q1', 'Q1'])
  })

  it('Fehler ohne Text bekommt die Standardmeldung; eine werfende Quelle blockiert die Steuerung nicht', async () => {
    const source = fakeSource()
    source.stop = () => { throw new Error('kaputt') }
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(1), source, thinkSeconds: 0 })
    player.play(); await flush()
    await source.finish({ ok: false })
    expect(player.state.error).toBe('Audio nicht verfügbar.')
    expect(() => player.pause()).not.toThrow()
  })

  it('Fehler in der Antwort: bleibt bei der Antwort, keine Aufgabe uebersprungen', async () => {
    const source = fakeSource()
    const player = createAudioLearnPlayer({ transitionSeconds: 0, items: makeItems(2), source, thinkSeconds: 0 })
    player.play(); await flush(); await source.finish()
    await source.finish({ ok: false })
    expect(player.state.status).toBe(S.ERROR)
    expect(player.state.index).toBe(0)
    expect(player.state.phase).toBe('answer')
    player.play(); await flush()
    expect(source.spoken).toEqual(['Q1', 'A1', 'A1'])
  })
})
