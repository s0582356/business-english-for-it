import { describe, expect, it, vi } from 'vitest'
import { MIN_FRAMES, probeAudio, validateMp3 } from '../mp3Validate.js'
import { registerTracks } from '../practiceAudio.js'
import { FRAME_HEADER, FRAME_LENGTH, concatBytes, fakeMp3, id3Tag, id3v1Tag, mp3File, mp3Frames } from './practiceTestHelpers.js'

const named = (parts, name = 'x.mp3') => mp3File(parts, name)
const reasonOf = async (file) => { const result = await validateMp3(file); return result.ok ? null : result.reason }

describe('MP3-Strukturpruefung: gueltige Dateien', () => {
  it('akzeptiert eine MP3 mit ID3v2-Tag und eine ohne ID3-Tag', async () => {
    const withTag = await validateMp3(fakeMp3('a.mp3'))
    const withoutTag = await validateMp3(fakeMp3('b.mp3', { id3: false }))
    expect(withTag).toMatchObject({ ok: true, frames: 12 })
    expect(withoutTag).toMatchObject({ ok: true, frames: 12 })
    expect(withTag.durationSeconds).toBeCloseTo((12 * 1152) / 44100, 5)
  })

  it('akzeptiert ID3v1-Anhang, wenige Nullbytes am Ende, Fuellbytes nach dem Tag, mehrere ID3-Tags und ID3v2.4 mit Footer', async () => {
    expect((await validateMp3(fakeMp3('a.mp3', { tail: 'id3v1' }))).ok).toBe(true)
    expect((await validateMp3(named([id3Tag(), mp3Frames(), new Uint8Array(64)]))).ok).toBe(true)
    expect((await validateMp3(named([id3Tag(), new Uint8Array(100), mp3Frames()]))).ok).toBe(true)
    expect((await validateMp3(named([id3Tag(8), id3Tag(8), mp3Frames()]))).ok).toBe(true)
    expect((await validateMp3(named([id3Tag(20, { version: 4, flags: 0x10 }), new Uint8Array(10), mp3Frames()]))).ok).toBe(true)
  })

  it('rechnet Frames mit Padding-Bit richtig (Laenge 417/418 wechselt), VBR-Bitraten und Layer-II-Frames', async () => {
    const padded = []
    for (let index = 0; index < 20; index++) {
      const odd = index % 2 === 1
      const frame = new Uint8Array(odd ? FRAME_LENGTH + 1 : FRAME_LENGTH)
      frame.set([0xff, 0xfb, odd ? 0x92 : 0x90, 0x00])
      padded.push(frame)
    }
    expect((await validateMp3(named(padded))).ok).toBe(true)
    // Bitrate wechselt (128 -> 160 kbit/s = Index 0xA): Laenge 522
    const vbr = [mp3Frames(10), Object.assign(new Uint8Array(522), { 0: 0xff, 1: 0xfb, 2: 0xa0, 3: 0 }), mp3Frames(10)]
    expect((await validateMp3(named(vbr))).ok).toBe(true)
    // MPEG-1 Layer II, 128 kbit/s, 44,1 kHz: 144*128000/44100 = 417
    const layer2 = Array.from({ length: 10 }, () => Object.assign(new Uint8Array(417), { 0: 0xff, 1: 0xfd, 2: 0x80, 3: 0 }))
    expect((await validateMp3(named(layer2))).ok).toBe(true)
  })

  it('arbeitet ueber Lesebloecke hinweg (Datei groesser als 1 MB) und erkennt dort auch Abschneiden', async () => {
    const big = mp3Frames(3000) // ca. 1,25 MB
    expect(big.length).toBeGreaterThan(1024 * 1024)
    expect(await validateMp3(named([id3Tag(), big]))).toMatchObject({ ok: true, frames: 3000 })
    expect(await reasonOf(named([id3Tag(), big.subarray(0, big.length - 100)]))).toContain('abgeschnitten')
    const broken = big.slice()
    broken[2500 * FRAME_LENGTH] = 0x00 // Frame-Kopf weit hinter der ersten Blockgrenze zerstoert
    expect(await reasonOf(named([id3Tag(), broken]))).toContain('ungültige MPEG-Daten nach 2500 Frames')
  })
})

describe('MP3-Strukturpruefung: adversariale Dateien', () => {
  it('lehnt eine Datei aus nur den drei Bytes "ID3" ab (Codex-Befund)', async () => {
    expect(await reasonOf(new File([new Uint8Array([0x49, 0x44, 0x33])], 'malformed.mp3', { type: 'audio/mpeg' }))).toContain('zu klein')
  })

  it('lehnt abgeschnittene und kaputte ID3-Header ab', async () => {
    expect(await reasonOf(named([id3Tag(0).subarray(0, 6)]))).toContain('ID3-Kopf')
    expect(await reasonOf(named([id3Tag(0)]))).toContain('ID3-Tag')
    expect(await reasonOf(named([id3Tag(9999).subarray(0, 10), mp3Frames(1)]))).toContain('abgeschnitten') // Tag laut Kopf groesser als die Datei
    expect(await reasonOf(named([id3Tag(32, { version: 9 }), mp3Frames()]))).toContain('Version')
    expect(await reasonOf(named([id3Tag(32, { flags: 0x0f }), mp3Frames()]))).toContain('Flags')
    const badSize = id3Tag(32)
    badSize[7] = 0x90 // synchsafe: Bit 7 darf nicht gesetzt sein
    expect(await reasonOf(named([badSize, mp3Frames()]))).toContain('Größenangabe')
    expect(await reasonOf(named([id3Tag(4), id3Tag(4), id3Tag(4), id3Tag(4), mp3Frames()]))).toContain('zu viele ID3-Tags')
  })

  it('lehnt gueltigen ID3-Tag mit anschliessendem Datenmuell ab', async () => {
    const junk = new Uint8Array(5000).map((_, index) => (index * 37 + 11) % 251)
    expect(await reasonOf(named([id3Tag(), junk]))).toContain('keine gültigen MPEG-Audiodaten')
  })

  it('lehnt eine umbenannte Textdatei und andere Nicht-Audiodateien ab (auch mit audio/mpeg als Typ)', async () => {
    const text = new File(['Dies ist nur Text. '.repeat(500)], 'story.mp3', { type: 'audio/mpeg' })
    expect(await reasonOf(text)).toContain('keine gültigen MPEG-Audiodaten')
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Uint8Array(3000)])], 'bild.mp3', { type: 'audio/mpeg' })
    expect(await reasonOf(png)).toContain('keine gültigen MPEG-Audiodaten')
    const json = new File([JSON.stringify({ a: 1, b: 'x'.repeat(2000) })], 'daten.mp3', { type: 'audio/mpeg' })
    expect(await reasonOf(json)).toContain('keine gültigen MPEG-Audiodaten')
    expect(await reasonOf(named([new Uint8Array(3000)]))).toContain('keine MPEG-Audiodaten')
  })

  it('lehnt ungueltige Frame-Koepfe ab (reservierte Version/Layer, Bitrate- und Abtastraten-Index)', async () => {
    const headers = { 'Version reserviert': [0xff, 0xeb, 0x90, 0x00], 'Layer reserviert': [0xff, 0xf9, 0x90, 0x00], 'Bitrate-Index 15': [0xff, 0xfb, 0xf0, 0x00], 'freie Bitrate': [0xff, 0xfb, 0x00, 0x00], 'Abtastrate 3': [0xff, 0xfb, 0x9c, 0x00] }
    for (const [label, header] of Object.entries(headers)) {
      const frames = mp3Frames(12)
      frames.set(header, 0)
      expect(await reasonOf(named([frames])), label).toContain('keine gültigen MPEG-Audiodaten')
    }
  })

  it('lehnt Beschaedigung mitten in der Frame-Kette ab und nennt die Stelle', async () => {
    const frames = mp3Frames(20)
    frames[7 * FRAME_LENGTH + 1] = 0x00
    expect(await reasonOf(named([id3Tag(), frames]))).toBe('ungültige MPEG-Daten nach 7 Frames (Byte ' + (id3Tag().length + 7 * FRAME_LENGTH) + ')')
  })

  it('lehnt inkonsistente Frames ab (andere Abtastrate mitten in der Datei)', async () => {
    const other = Object.assign(new Uint8Array(384), { 0: 0xff, 1: 0xfb, 2: 0x94, 3: 0 }) // 48 kHz, 128 kbit/s: 144*128000/48000 = 384
    expect(await reasonOf(named([mp3Frames(10), other, mp3Frames(5)]))).toContain('inkonsistenter MPEG-Frame')
  })

  it('lehnt abgeschnittene Dateien ab: unvollstaendiger letzter Frame oder wenige Restbytes', async () => {
    expect(await reasonOf(named([id3Tag(), mp3Frames(12).subarray(0, 12 * FRAME_LENGTH - 5)]))).toContain('abgeschnitten')
    expect(await reasonOf(named([id3Tag(), mp3Frames(12), new Uint8Array([0xff, 0xfb])]))).toContain('abgeschnitten')
    expect(await reasonOf(named([id3Tag(), mp3Frames(12), new Uint8Array(40).fill(7)]))).toContain('ungültige MPEG-Daten')
  })

  it(`lehnt zu kurze Dateien ab (weniger als ${MIN_FRAMES} Frames)`, async () => {
    expect(await reasonOf(named([id3Tag(), mp3Frames(MIN_FRAMES - 1)]))).toContain('zu wenige Audio-Frames')
    expect((await validateMp3(named([id3Tag(), mp3Frames(MIN_FRAMES)]))).ok).toBe(true)
  })

  it('der Anfang allein (nur ein gueltiger Frame-Sync) genuegt nicht', async () => {
    expect(await reasonOf(named([new Uint8Array(FRAME_HEADER)]))).toContain('abgeschnitten')
    expect(await reasonOf(named([new Uint8Array([...FRAME_HEADER, ...new Uint8Array(100)])]))).toContain('abgeschnitten')
    expect(await reasonOf(named([mp3Frames(1)]))).toContain('zu wenige Audio-Frames')
  })
})

describe('Aufnahmen registrieren: Austausch und Aufraeumen', () => {
  const existing = () => ({ 'rec.mp3': { fileName: 'rec.mp3', size: 1, url: 'blob:old' } })

  it('eine ungueltige Datei ersetzt eine gueltig geladene Aufnahme nicht, erzeugt keine URL und gibt nichts frei', async () => {
    const createUrl = vi.fn(() => 'blob:new')
    const revoke = vi.fn()
    const bad = new File([new Uint8Array([0x49, 0x44, 0x33])], 'rec.mp3', { type: 'audio/mpeg' })
    const { tracks, report } = await registerTracks([bad], existing(), createUrl, revoke, async () => 'ok')
    expect(tracks).toEqual(existing())
    expect(tracks['rec.mp3'].url).toBe('blob:old')
    expect(createUrl).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
    expect(report.loaded).toEqual([])
    expect(report.errors).toEqual([{ fileName: 'rec.mp3', reason: 'Datei ist keine gültige MP3-Datei (Datei ist zu klein für eine MP3-Datei).' }])
  })

  it('eine gueltige Datei ersetzt die alte Aufnahme erst nach der Probe und gibt die alte URL genau einmal frei', async () => {
    const order = []
    const createUrl = vi.fn(() => { order.push('create'); return 'blob:new' })
    const revoke = vi.fn((url) => order.push(`revoke:${url}`))
    const probe = vi.fn(async () => { order.push('probe'); return 'ok' })
    const { tracks } = await registerTracks([fakeMp3('rec.mp3')], existing(), createUrl, revoke, probe)
    expect(tracks['rec.mp3'].url).toBe('blob:new')
    expect(order).toEqual(['create', 'probe', 'revoke:blob:old'])
  })

  it('meldet der Browser einen Medienfehler, wird die neue URL freigegeben, die alte Aufnahme bleibt und es gibt eine Meldung', async () => {
    const revoke = vi.fn()
    const { tracks, report } = await registerTracks([fakeMp3('rec.mp3')], existing(), () => 'blob:new', revoke, async () => 'error')
    expect(tracks['rec.mp3'].url).toBe('blob:old')
    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith('blob:new')
    expect(report.errors[0].reason).toBe('Der Browser kann diese Aufnahme nicht lesen (Datei möglicherweise beschädigt).')
  })

  it('"unknown" oder eine ausgeloeste Ausnahme der Probe lassen die strukturell gueltige Datei zu', async () => {
    for (const probe of [async () => 'unknown', async () => { throw new Error('boom') }]) {
      const { tracks, report } = await registerTracks([fakeMp3('rec.mp3')], {}, () => 'blob:ok', vi.fn(), probe)
      expect(tracks['rec.mp3'].url).toBe('blob:ok')
      expect(report.errors).toEqual([])
    }
  })

  it('im gemischten Batch werden gueltige Dateien geladen und ungueltige einzeln gemeldet; pro gueltiger Datei genau eine URL', async () => {
    const createUrl = vi.fn((file) => `blob:${file.name}`)
    const { tracks, report } = await registerTracks([fakeMp3('ok.mp3'), new File(['text'.repeat(100)], 'bad.mp3', { type: 'audio/mpeg' }), fakeMp3('ok2.mp3', { id3: false })], {}, createUrl, vi.fn(), async () => 'ok')
    expect(Object.keys(tracks)).toEqual(['ok.mp3', 'ok2.mp3'])
    expect(createUrl).toHaveBeenCalledTimes(2)
    expect(report.errors.map((entry) => entry.fileName)).toEqual(['bad.mp3'])
  })

  it('gleicher Dateiname im Batch: die zweite, ungueltige Datei verdraengt die erste gueltige nicht', async () => {
    const bad = new File([new Uint8Array(500)], 'same.mp3', { type: 'audio/mpeg' })
    const { tracks } = await registerTracks([fakeMp3('same.mp3'), bad], {}, () => 'blob:first', vi.fn(), async () => 'ok')
    expect(tracks['same.mp3'].url).toBe('blob:first')
  })
})

describe('Browser-Probe (probeAudio)', () => {
  function fakeAudio({ canPlay = 'probably', event = null, duration = 12 } = {}) {
    const listeners = {}
    const audio = {
      canPlayType: () => canPlay, preload: '', duration, removeAttribute: vi.fn(), load: vi.fn(),
      addEventListener: (name, handler) => { listeners[name] = handler },
      set src(value) { if (event) Promise.resolve().then(() => listeners[event]?.()) },
    }
    return audio
  }

  it('meldet "ok" bei gueltiger Dauer, "error" bei Medienfehler oder Dauer 0, "unknown" ohne MP3-Unterstuetzung', async () => {
    expect(await probeAudio('blob:x', { createAudio: () => fakeAudio({ event: 'loadedmetadata' }) })).toBe('ok')
    expect(await probeAudio('blob:x', { createAudio: () => fakeAudio({ event: 'loadedmetadata', duration: NaN }) })).toBe('error')
    expect(await probeAudio('blob:x', { createAudio: () => fakeAudio({ event: 'loadedmetadata', duration: 0 }) })).toBe('error')
    expect(await probeAudio('blob:x', { createAudio: () => fakeAudio({ event: 'error' }) })).toBe('error')
    expect(await probeAudio('blob:x', { createAudio: () => fakeAudio({ canPlay: '' }) })).toBe('unknown')
    expect(await probeAudio('blob:x', { createAudio: () => { throw new Error('kein Audio') } })).toBe('unknown')
  })

  it('meldet "unknown" nach Zeitueberschreitung (keine Aussage, die Abspielleiste meldet Fehler sichtbar)', async () => {
    vi.useFakeTimers()
    const pending = probeAudio('blob:x', { timeoutMs: 500, createAudio: () => fakeAudio() })
    await vi.advanceTimersByTimeAsync(600)
    expect(await pending).toBe('unknown')
    vi.useRealTimers()
  })

  it('in der Testumgebung ohne Medienunterstuetzung blockiert die Standard-Probe nicht', async () => {
    expect(await probeAudio('blob:x')).toBe('unknown')
  })
})

describe('APEv2-Anhang (B-03): bewusst nicht unterstuetzt und kontrolliert abgelehnt', () => {
  const APE = new Uint8Array([0x41, 0x50, 0x45, 0x54, 0x41, 0x47, 0x45, 0x58]) // "APETAGEX"
  const junk = (length) => new Uint8Array(length).map((_, index) => (index * 31 + 7) % 251)

  it('APETAGEX mit 1 MiB beliebiger Restdaten wird abgelehnt (vorher akzeptiert)', async () => {
    const result = await validateMp3(named([id3Tag(), mp3Frames(12), APE, junk(1024 * 1024)]))
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('APEv2')
  })

  it('auch ein formal plausibler, kleiner APE-Anhang und APE vor ID3v1 werden abgelehnt (Variante A: gar nicht unterstuetzt)', async () => {
    const small = concatBytes(APE, new Uint8Array([0xd0, 0x07, 0, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), new Uint8Array(8)) // 32 Byte
    expect((await reasonOf(named([id3Tag(), mp3Frames(12), small])))).toContain('APEv2')
    expect((await reasonOf(named([id3Tag(), mp3Frames(12), small, id3v1Tag()])))).toContain('APEv2')
  })

  it('APETAGEX mitten in der Frame-Kette oder als zu kurzer Marker wird ebenfalls nicht akzeptiert', async () => {
    const frames = mp3Frames(20)
    frames.set(APE, 10 * FRAME_LENGTH) // Marker statt Frame-Kopf
    expect(await reasonOf(named([frames]))).toContain('APEv2')
    expect(await reasonOf(named([mp3Frames(12), new Uint8Array([0x41, 0x50, 0x45, 0x54, 0x41, 0x47])]))).toContain('ungültige MPEG-Daten')
  })

  it('gueltige MP3-Dateien bleiben unveraendert gueltig (mit/ohne ID3v2, mit ID3v1, mit Nullbytes am Ende)', async () => {
    expect((await validateMp3(fakeMp3('a.mp3'))).ok).toBe(true)
    expect((await validateMp3(fakeMp3('b.mp3', { id3: false, tail: 'id3v1' }))).ok).toBe(true)
    expect((await validateMp3(named([id3Tag(), mp3Frames(12), new Uint8Array(64)]))).ok).toBe(true)
  })

  it('abgeschnittene und widerspruechliche Dateien werden weiterhin abgelehnt', async () => {
    expect(await reasonOf(named([id3Tag(), mp3Frames(12).subarray(0, 12 * FRAME_LENGTH - 9)]))).toContain('abgeschnitten')
    expect(await reasonOf(named([id3Tag(), mp3Frames(12), new Uint8Array(40).fill(9)]))).toContain('ungültige MPEG-Daten')
  })

  it('Import: eine Datei mit APE-Anhang ersetzt eine gueltige Aufnahme nicht und meldet den Grund', async () => {
    const existing = { 'rec.mp3': { fileName: 'rec.mp3', size: 1, url: 'blob:old' } }
    const createUrl = vi.fn(() => 'blob:new')
    const revoke = vi.fn()
    const file = mp3File([id3Tag(), mp3Frames(12), APE, junk(2048)], 'rec.mp3')
    const { tracks, report } = await registerTracks([file], existing, createUrl, revoke, async () => 'ok')
    expect(tracks['rec.mp3'].url).toBe('blob:old')
    expect(createUrl).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
    expect(report.errors[0].reason).toContain('APEv2-Anhang am Dateiende wird nicht unterstützt')
  })
})
