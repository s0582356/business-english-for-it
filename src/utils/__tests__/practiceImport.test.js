import { describe, expect, it, vi } from 'vitest'
import { importPracticeFiles, partitionPracticeFiles } from '../practiceImport.js'
import { PRACTICE_LIMITS } from '../practiceLibrary.js'
import { MAX_TRACK_BYTES, isTrackFile, registerTracks, releaseTracks, splitTrackFiles } from '../practiceAudio.js'
import { jsonFile } from './coachTestHelpers.js'
import { fakeMp3, practiceData, withUnit } from './practiceTestHelpers.js'

describe('Uebungs-Import (JSON)', () => {
  it('trennt Uebungs-Dateien von anderen JSON-Dateien und defektem JSON', async () => {
    const broken = new File(['{kaputt'], 'kaputt.json', { type: 'application/json' })
    const { practiceFiles, otherFiles } = await partitionPracticeFiles([jsonFile(practiceData(), 'u.json'), jsonFile({ type: 'businessEnglishLibrary' }, 'q.json'), broken])
    expect(practiceFiles.map((file) => file.name)).toEqual(['u.json'])
    expect(otherFiles.map((file) => file.name)).toEqual(['q.json', 'kaputt.json'])
  })

  it('laedt nur in die Registry (kein Speicher) und meldet Schemafehler lesbar', async () => {
    window.localStorage.clear()
    const ok = await importPracticeFiles([jsonFile(practiceData(), 'u.json')])
    expect(ok.entry.library.libraryId).toBe('test-practice-v1')
    expect(ok.entry.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(window.localStorage.length).toBe(0)
    const bad = await importPracticeFiles([jsonFile(withUnit(practiceData(), 0, { questions: [] }), 'schlecht.json')])
    expect(bad.entry).toBeNull()
    expect(bad.report.errors[0]).toMatchObject({ fileName: 'schlecht.json' })
    expect(bad.report.errors[0].reason).toContain('questions')
  })

  it('Duplikat, Upgrade, aeltere Version und Konflikt; fehlerhafte Datei laesst Geladenes unveraendert', async () => {
    const v1 = await importPracticeFiles([jsonFile(practiceData(), 'v1.json')])
    expect((await importPracticeFiles([jsonFile(practiceData(), 'kopie.json')], v1)).report.duplicates).toHaveLength(1)
    const v2 = await importPracticeFiles([jsonFile({ ...practiceData(), libraryVersion: 2 }, 'v2.json')], v1)
    expect(v2.report.upgrades).toHaveLength(1)
    expect((await importPracticeFiles([jsonFile(practiceData(), 'alt.json')], v2)).report.ignored).toHaveLength(1)
    const conflict = await importPracticeFiles([jsonFile(withUnit(practiceData(), 0, { title: 'Anders' }), 'k.json')], v1)
    expect(conflict.entry).toBeNull()
    expect(conflict.report.conflicts).toHaveLength(1)
    const broken = await importPracticeFiles([new File(['{kaputt'], 'kaputt.json', { type: 'application/json' })], v2)
    expect(broken.entry).toBe(v2.entry)
  })

  it('ist unabhaengig von der Dateireihenfolge im Batch', async () => {
    const a = jsonFile(practiceData(), 'A.json')
    const b = jsonFile(withUnit(practiceData(), 0, { title: 'Variante B' }), 'B.json')
    expect((await importPracticeFiles([a, b])).entry).toBeNull()
    expect((await importPracticeFiles([b, a])).entry).toBeNull()
  })

  it('weist zu grosse Dateien vor dem Lesen ab', async () => {
    const huge = new File(['x'.repeat(PRACTICE_LIMITS.fileBytes + 1)], 'riesig.json', { type: 'application/json' })
    const spy = vi.spyOn(huge, 'text')
    const result = await importPracticeFiles([huge])
    expect(result.report.errors[0].reason).toContain('zu groß')
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('Aufnahmen (einzelne MP3-Dateien)', () => {
  it('erkennt MP3-Dateien am Namen oder Typ und trennt sie von anderen Dateien', () => {
    expect(isTrackFile(new File([''], 'a.MP3'))).toBe(true)
    expect(isTrackFile(new File([''], 'a.bin', { type: 'audio/mpeg' }))).toBe(true)
    expect(isTrackFile(new File([''], 'a.json', { type: 'application/json' }))).toBe(false)
    expect(isTrackFile(new File([''], 'pack.zip', { type: 'application/zip' }))).toBe(false)
    const { trackFiles, otherFiles } = splitTrackFiles([fakeMp3('t.mp3'), jsonFile(practiceData(), 'u.json')])
    expect(trackFiles.map((file) => file.name)).toEqual(['t.mp3'])
    expect(otherFiles.map((file) => file.name)).toEqual(['u.json'])
  })

  it('registriert gueltige MP3 als lokale URL, ohne Persistenz', async () => {
    window.localStorage.clear()
    const createUrl = vi.fn(() => 'blob:demo/1')
    const { tracks, report } = await registerTracks([fakeMp3('t.mp3')], {}, createUrl, vi.fn())
    expect(tracks['t.mp3']).toMatchObject({ fileName: 't.mp3', url: 'blob:demo/1' })
    expect(report.loaded).toEqual([{ fileName: 't.mp3', size: fakeMp3('t.mp3').size }])
    expect(window.localStorage.length).toBe(0)
  })

  it('meldet leere, falsche und zu grosse Dateien; bisherige Eintraege bleiben', async () => {
    const existing = { 'alt.mp3': { fileName: 'alt.mp3', size: 1, url: 'blob:alt' } }
    const notMp3 = new File([new Uint8Array(100)], 'x.mp3', { type: 'audio/mpeg' })
    const empty = new File([], 'leer.mp3', { type: 'audio/mpeg' })
    const huge = fakeMp3('gross.mp3', 16)
    Object.defineProperty(huge, 'size', { value: MAX_TRACK_BYTES + 1 })
    const { tracks, report } = await registerTracks([notMp3, empty, huge], existing, vi.fn(), vi.fn())
    expect(tracks).toEqual(existing)
    expect(Object.fromEntries(report.errors.map((entry) => [entry.fileName, entry.reason]))).toEqual({
      'x.mp3': 'Datei ist keine gültige MP3-Datei (keine MPEG-Audiodaten gefunden).',
      'leer.mp3': 'Die Audiodatei ist leer.',
      'gross.mp3': 'Audiodatei ist zu groß (höchstens 30 MB).',
    })
  })

  it('akzeptiert auch einen MP3-Frame ohne ID3-Kopf; ersetzt gleichnamige Dateien und gibt die alte URL frei', async () => {
    const frame = fakeMp3('f.mp3', { id3: false })
    const revoke = vi.fn()
    const first = await registerTracks([frame], {}, () => 'blob:1', revoke)
    const second = await registerTracks([fakeMp3('f.mp3')], first.tracks, () => 'blob:2', revoke)
    expect(second.tracks['f.mp3'].url).toBe('blob:2')
    expect(revoke).toHaveBeenCalledWith('blob:1')
    releaseTracks(second.tracks, revoke)
    expect(revoke).toHaveBeenCalledWith('blob:2')
  })
})
