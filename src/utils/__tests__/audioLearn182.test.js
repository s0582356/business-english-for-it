import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildRubrics, resolveRubricItems } from '../audioLearnItems.js'
import { DEFAULT_LEARN_SETTINGS, LEARN_RATES, LEARN_STORAGE_KEY, formatLearnRate, loadAudioLearnState, saveAudioLearnState } from '../audioLearnSettings.js'
import { LEARN_STATUS as S, createAudioLearnPlayer } from '../audioLearnPlayer.js'
import { createRecordingSource } from '../audioLearnSources.js'
import { validateSpeakingLibrary } from '../speakingLibrary.js'
import { FakeAudio, createFakePack, createTestController, installObjectUrlStub, packFor } from './audioTestHelpers.js'
import { speakingData } from './speakingTestHelpers.js'

const quizItem = (areaId, id, extra = {}) => ({ areaId, id, itemId: id, type: 'choice', prompt: `Question ${id}?`, correctAnswer: `Answer ${id}.`, options: [], explanation: '', ...extra })
const area = (areaId, ids) => ({ library: { areaId, areaTitle: areaId, lessons: [{ lessonId: 'l', lessonTitle: 'L', scenarios: [{ scenarioId: 's', scenarioTitle: 'S', items: ids.map((id) => quizItem(areaId, id)) }] }] } })

describe('Rubriken aus dem App-Zustand', () => {
  it('Lernreihenfolge: Bereiche in fester Reihenfolge, je Bereich Lektion/Szenario/Aufgabe; unbekannte Bereiche folgen; Konflikte fehlen', () => {
    const rubrics = buildRubrics({
      libraryByAreaId: { vocabulary: area('vocabulary', ['v1']), telephoning: area('telephoning', ['t1', 't2']), 'w3-unterricht': area('w3-unterricht', ['u1']), 'zz-extra': area('zz-extra', ['x1']) },
      conflictsByAreaId: { vocabulary: { reason: 'x' } },
    })
    expect(rubrics.map((rubric) => rubric.id)).toEqual(['telephoning', 'w3-unterricht', 'zz-extra'])
    expect(rubrics[0].candidates.map((candidate) => candidate.key)).toEqual(['telephoning:t1', 'telephoning:t2'])
  })

  it('Rubrik "Lerncoach": nur Beispielsaetze, Auswahl- und Lueckenschritte; Easy Speaking: eine Rubrik je Kategorie', () => {
    const coachEntry = { library: { units: [{ unitTitle: 'U1', steps: [
      { type: 'explain', stepId: 'x' },
      { type: 'examples', examples: [{ areaId: 'w3-lerncoach', id: 'ex1', itemId: 'ex1', type: 'example', en: 'We will test it.' }] },
      { type: 'choice', areaId: 'w3-lerncoach', id: 'c1', itemId: 'c1', prompt: 'Pick one?', correctAnswer: 'This one.', options: [] },
    ] }] } }
    const speakingEntry = { library: validateSpeakingLibrary(speakingData()) }
    const rubrics = buildRubrics({ coachEntry, speakingEntry })
    expect(rubrics.map((rubric) => rubric.id)).toEqual(['w3-lerncoach', 'speaking:easy_speaking', 'speaking:role_play', 'speaking:business_discussion', 'speaking:graph_description', 'speaking:sentence_builder'])
    expect(rubrics[0].candidates.map((candidate) => candidate.key)).toEqual(['w3-lerncoach:ex1', 'w3-lerncoach:c1'])
    const roleplay = rubrics.find((rubric) => rubric.id === 'speaking:role_play').candidates[0]
    expect(roleplay.answerLines.map((line) => line.text)).toEqual(['Demo line from A.', 'Demo line from B.'])
    expect(roleplay.audioItem.correctAnswer).toBe('Demo line from A.\nDemo line from B.') // gleicher Text (vor dem Hash)  wie in der Sprechansicht
  })
})

describe('Abspielbare Aufgaben: nur mit Frage- UND Antwort-Aufnahme zum aktuellen Text', () => {
  it('zaehlt uebersprungene Aufgaben nach Grund; Nummerierung nur ueber abspielbare Aufgaben', async () => {
    const rubric = { id: 'r', candidates: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ key: `r:${id}`, question: `Q ${id}`, answer: `A ${id}`, audioItem: { itemId: id } })) }
    rubric.candidates[4].answer = null
    const audio = { resolveFiles: async (item) => ({ q: item.itemId === 'b' ? null : 'q.mp3', s: item.itemId === 'c' ? null : 's.mp3' }) }
    const { items, skipped } = await resolveRubricItems(rubric, audio)
    expect(items.map((item) => [item.key, item.number, item.count])).toEqual([['r:a', 1, 2], ['r:d', 2, 2]])
    expect(skipped).toEqual({ total: 3, noQuestion: 1, noAnswer: 1, noText: 1 })
  })

  it('echter Controller + Hash-Zuordnung: veralteter Text oder fehlende Datei -> uebersprungen (keine falsche Zuordnung)', async () => {
    installObjectUrlStub()
    const { controller } = createTestController()
    const current = [quizItem('telephoning', 'a'), quizItem('telephoning', 'b'), quizItem('telephoning', 'c')]
    const old = { ...current[1], correctAnswer: 'An OLD answer.' } // Pack enthaelt Audio zum alten Text von b
    const { files } = await packFor([current[0], old, current[2]])
    delete files[Object.keys(files).find((name) => name.includes('__c__q__'))] // c ohne Frage-Audio
    controller.setPack(createFakePack(files))
    const rubric = buildRubrics({ libraryByAreaId: { telephoning: { library: { areaId: 'telephoning', lessons: [{ lessonId: 'l', lessonTitle: 'L', scenarios: [{ scenarioId: 's', scenarioTitle: 'S', items: current }] }] } } } })[0]
    const { items, skipped } = await resolveRubricItems(rubric, controller)
    expect(items.map((item) => item.key)).toEqual(['telephoning:a'])
    expect(skipped.total).toBe(2)
  })
})

describe('Einstellungen (v2)', () => {
  beforeEach(() => window.localStorage.clear())
  it('Standardwerte, Speichern/Laden, ungueltige Werte fallen auf Standard, nie Texte', () => {
    expect(loadAudioLearnState()).toMatchObject({ ...DEFAULT_LEARN_SETTINGS, rubricId: null, position: null })
    saveAudioLearnState({ rate: 0.85, thinkSeconds: 12, transitionSeconds: 5, showText: false, keepScreenOn: false, rubricId: 'telephoning', position: { rubricId: 'telephoning', key: 'telephoning:t2', text: 'GEHEIM' } })
    expect(window.localStorage.getItem(LEARN_STORAGE_KEY)).not.toContain('GEHEIM')
    expect(loadAudioLearnState()).toMatchObject({ rate: 0.85, thinkSeconds: 12, transitionSeconds: 5, showText: false, keepScreenOn: false, rubricId: 'telephoning', position: { rubricId: 'telephoning', key: 'telephoning:t2' } })
    window.localStorage.setItem(LEARN_STORAGE_KEY, JSON.stringify({ schemaVersion: 2, rate: 3, thinkSeconds: -1, transitionSeconds: 'x', position: { rubricId: 1 } }))
    expect(loadAudioLearnState()).toMatchObject({ rate: 0.9, thinkSeconds: 5, transitionSeconds: 2, position: null })
    window.localStorage.setItem(LEARN_STORAGE_KEY, '{kaputt')
    expect(loadAudioLearnState().rate).toBe(1)
  })
})

describe('Geschwindigkeitsstufen (APP-183)', () => {
  beforeEach(() => window.localStorage.clear())
  const stored = (rate) => window.localStorage.setItem(LEARN_STORAGE_KEY, JSON.stringify({ schemaVersion: 2, rate, thinkSeconds: 8, transitionSeconds: 3, rubricId: 'telephoning', position: { rubricId: 'telephoning', key: 'telephoning:t2' } }))
  it('genau fuenf Stufen 0,80 / 0,85 / 0,90 / 1,00 / 1,10; 0,75 und 1,25 sind entfernt; Anzeige mit zwei Nachkommastellen', () => {
    expect([...LEARN_RATES]).toEqual([0.8, 0.85, 0.9, 1, 1.1])
    expect(LEARN_RATES.map(formatLearnRate)).toEqual(['0,80×', '0,85×', '0,90×', '1,00×', '1,10×'])
  })
  it('gueltige gespeicherte Werte bleiben erhalten (auch die neuen 0,80 und 0,85), alle uebrigen Einstellungen unveraendert', () => {
    for (const rate of [0.8, 0.85, 0.9, 1, 1.1]) {
      stored(rate)
      expect(loadAudioLearnState()).toMatchObject({ rate, thinkSeconds: 8, transitionSeconds: 3, rubricId: 'telephoning', position: { key: 'telephoning:t2' } })
    }
  })
  it('nicht mehr unterstuetzte Werte (0,75, 1,25, 1,2, Text, null) werden beim Laden auf 0,90 gesetzt, der Rest bleibt', () => {
    for (const rate of [0.75, 1.25, 1.2, '1.1', null, -1]) {
      stored(rate)
      expect(loadAudioLearnState()).toMatchObject({ rate: 0.9, thinkSeconds: 8, transitionSeconds: 3, rubricId: 'telephoning' })
    }
    expect(saveAudioLearnState({ rate: 1.25 }) && loadAudioLearnState().rate).toBe(0.9)
  })
  it('ohne gespeicherten Wert bleibt der Standard 1,00 (unveraendert)', () => {
    expect(loadAudioLearnState().rate).toBe(1)
  })
})

describe('Player: Uebergangspause und Rubrikende', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const mk = () => {
    const source = { spoken: [], holds: [], open: [], speak(segment) { source.spoken.push(segment.kind); return new Promise((resolve) => source.open.push(resolve)) }, stop() { for (const resolve of source.open.splice(0)) resolve({ ok: false, stopped: true }) }, hold(ms) { source.holds.push(ms) } }
    const items = [0, 1].map((id) => ({ id, questionSegment: { kind: 'question' }, answerSegment: { kind: 'answer' } }))
    return { source, items }
  }
  const end = async (source) => { source.open.shift()({ ok: true }); await vi.advanceTimersByTimeAsync(0) }
  it('wartet nach der Antwort die Uebergangspause ab (Haltestrecke fuer die Pause), dann naechste Frage; Pause waehrend der Uebergangspause haelt an', async () => {
    const { source, items } = mk()
    const player = createAudioLearnPlayer({ items, source, thinkSeconds: 0, transitionSeconds: 3 })
    player.play(); await end(source); await end(source)
    expect(player.state.status).toBe(S.ADVANCING)
    expect(source.holds).toEqual([3000])
    await vi.advanceTimersByTimeAsync(2999)
    expect(source.spoken).toEqual(['question', 'answer'])
    player.pause()
    await vi.advanceTimersByTimeAsync(10000)
    expect(source.spoken).toEqual(['question', 'answer'])
    player.play(); await vi.advanceTimersByTimeAsync(0)
    expect(source.spoken.at(-1)).toBe('question')
    expect(player.state.index).toBe(1)
  })
  it('nach der letzten Antwort: finished, keine Uebergangspause, keine weitere Wiedergabe, Timer leer', async () => {
    const { source, items } = mk()
    const player = createAudioLearnPlayer({ items, source, thinkSeconds: 0, transitionSeconds: 2 })
    player.play(); await end(source); await end(source); await vi.advanceTimersByTimeAsync(2000); await end(source); await end(source)
    expect(player.state.status).toBe(S.FINISHED)
    expect(source.holds).toEqual([2000])
    await vi.advanceTimersByTimeAsync(120000)
    expect(source.spoken).toHaveLength(4)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('Controller: stille Haltestrecke und Aufnahme-Quelle', () => {
  it('playSilence spielt eine stille WAV ueber das gleiche Audio-Element (kein Pack-Name) und wird von stop() beendet; ohne Pack/Audio aus: false', async () => {
    installObjectUrlStub()
    const { controller, audioElement } = createTestController()
    expect(controller.playSilence(3000)).toBe(false) // kein Pack
    controller.setPack(createFakePack({}))
    expect(controller.playSilence(3000, { owner: 'x' })).toBe(true)
    await Promise.resolve()
    expect(audioElement.realPlays).toHaveLength(1)
    const blob = URL.createObjectURL.mock.calls.at(-1)[0]
    expect(blob.type).toBe('audio/wav')
    expect(blob.size).toBe(44 + 8000 * 2 * 3)
    controller.stop('x')
    expect(audioElement.paused).toBe(true)
    controller.setAudioEnabled(false)
    expect(controller.playSilence(1000)).toBe(false)
  })

  it('Aufnahme-Quelle spielt Frage/Antwort der richtigen Datei und nie eine Ersatzstimme: ohne Datei { ok:false, no-recording }', async () => {
    installObjectUrlStub()
    const { controller, audioElement } = createTestController()
    const item = quizItem('telephoning', 'a')
    const { files } = await packFor([item])
    controller.setPack(createFakePack(files))
    const source = createRecordingSource(controller)
    const speaking = source.speak({ kind: 'question', audioItem: item }, { rate: 1 })
    await vi.waitFor(() => expect(audioElement.realPlays).toHaveLength(1))
    for (const handler of audioElement.listeners.ended ?? []) handler()
    expect(await speaking).toEqual({ ok: true })
    expect(await source.speak({ kind: 'question', audioItem: quizItem('telephoning', 'zzz') })).toMatchObject({ ok: false, reason: 'no-recording' })
    expect(source.hold).toBeTypeOf('function')
  })
})
