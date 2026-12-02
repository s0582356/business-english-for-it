// @vitest-environment node
// APP-LIVE-004: echter ZIP-Import des lokalen 20-Dateien-Pilots (mixed-phonon-pocket-v2), Vertrauensanker, Negativtests, Resolver, Persistenz.
import 'fake-indexeddb/auto'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { loadAudioPacks, openAudioPack } from '../audioPack.js'
import { createAudioController } from '../audioController.js'
import { createAudioPackStorage } from '../audioPackStore.js'
import { AUDIO_PROFILE, W3_AUDIO_PROFILE } from '../audioKeys.js'
import { createAudioPolicy, defaultAudioPolicy, W3_SPEAKING_AREA_ID } from '../audioPolicy.js'
import { speakingAudioItem } from '../speakingLibrary.js'
import { PILOT_SCHEMA, STAGED_MIXED_PHONON_POCKET_V2, STAGED_W3_AUDIO_PROFILE, W3_PILOT_PACK_REFERENCE, W3_TRUSTED_PACK_REFERENCES, isW3ProfileActive, trustedReferenceForEntries } from '../w3PackReference.js'
import { parseManifest } from '../w3PackValidation.js'
import { craftStoredZip } from './pilotZipHelpers004.js'

const APP = new URL('../../../', import.meta.url)
const ZIP_NAME = 'business-english-audio-w3-pilot20-mixed-phonon-pocket-v2.zip'
const REAL_ZIP = readFileSync(new URL(`private/READY_TO_IMPORT/${ZIP_NAME}`, APP))
const MANIFEST_BYTES = readFileSync(new URL('pilot-audio-004/pilot-manifest-app.json', APP))
const V4 = JSON.parse(readFileSync(new URL('private/READY_TO_IMPORT/w3-easy-speaking-discussion.json', APP)))
const OLD_PACK = new URL('private/READY_TO_IMPORT/business-english-audio-w3-v2-anna-stuart.zip', APP)
const A177 = '/home/altan/Dokumente/Projekte/business-english-177-audio-compat/pilot-paket-177/'
const MANIFEST_NAME = W3_PILOT_PACK_REFERENCE.manifestName
const manifest = JSON.parse(MANIFEST_BYTES)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const mp3s = manifest.entries.map((entry) => ({ name: entry.file, data: new Uint8Array(readFileSync(A177 + entry.file)) }))
const manifestEntry = { name: MANIFEST_NAME, data: new Uint8Array(MANIFEST_BYTES) }
const fileOf = (bytes, name = ZIP_NAME) => new File([bytes], name, { type: 'application/zip' })
const zipOf = (entries) => craftStoredZip(entries)
const policy = createAudioPolicy()
const controllerWith = (pack) => {
  const controller = createAudioController({ createAudio: () => ({ addEventListener() {}, pause() {}, play: () => Promise.resolve() }), policy: defaultAudioPolicy })
  if (pack) controller.addPack(pack)
  return controller
}
const itemOf = (id) => speakingAudioItem(V4.exercises.find((exercise) => exercise.id === id), V4.areaId)
const rejects = async (bytes, code) => {
  const result = await loadAudioPacks([fileOf(bytes)])
  expect(result.pack).toBeNull()
  expect(result.report.errors).toHaveLength(1)
  expect(result.report.errors[0].code).toMatch(code)
  return result
}
const withEntry = (name, mutate) => mp3s.map((entry) => (entry.name === name ? { ...entry, data: mutate(entry.data) } : entry))

describe('Pilot-ZIP: Referenz und Bauweise', () => {
  it('die fest hinterlegte Referenz entspricht dem Manifest im echten ZIP; Pilot ist von den vollstaendigen Profilen getrennt', () => {
    expect(sha(MANIFEST_BYTES)).toBe(W3_PILOT_PACK_REFERENCE.manifestSha256)
    expect(manifest).toMatchObject({ schema: PILOT_SCHEMA, pilot: true, complete: false, profile: STAGED_W3_AUDIO_PROFILE, expectedTotalFullProfile: 410 })
    expect(manifest.entries).toHaveLength(20)
    expect(new Set(manifest.entries.map((entry) => entry.unitId)).size).toBe(20)
    expect(new Set(manifest.entries.map((entry) => entry.file)).size).toBe(20)
    expect(manifest.entries.filter((entry) => entry.kind === 'q')).toHaveLength(W3_PILOT_PACK_REFERENCE.questions)
    expect(manifest.entries.filter((entry) => entry.kind === 's')).toHaveLength(W3_PILOT_PACK_REFERENCE.answers)
    expect(W3_TRUSTED_PACK_REFERENCES.map(({ profile }) => profile)).toEqual([W3_AUDIO_PROFILE, STAGED_W3_AUDIO_PROFILE])
    expect(W3_TRUSTED_PACK_REFERENCES).not.toContain(W3_PILOT_PACK_REFERENCE)
    expect(STAGED_MIXED_PHONON_POCKET_V2.trustedManifestAvailable).toBe(true)
    expect(isW3ProfileActive(STAGED_W3_AUDIO_PROFILE)).toBe(false)
    expect(W3_AUDIO_PROFILE).toBe('pocket-anna-stuart-v1')
    expect(trustedReferenceForEntries([MANIFEST_NAME])).toBe(W3_PILOT_PACK_REFERENCE)
  })
})

describe('Pilot-ZIP: echter Import (reales, reproduzierbar gebautes ZIP)', () => {
  it('importiert, prueft alle 20 SHA-256 und meldet eindeutig PILOT/unvollstaendig', async () => {
    const result = await loadAudioPacks([fileOf(REAL_ZIP)])
    expect(result.report.errors).toEqual([])
    expect(result.report.loaded).toEqual([{ fileName: ZIP_NAME, fileCount: 20, verified: true, profile: STAGED_W3_AUDIO_PROFILE, files: 20, pilot: true, complete: false, expectedTotal: 410 }])
    expect(result.pack.w3).toMatchObject({ verified: true, pilot: true, complete: false, files: 20, questions: 11, answers: 9, expectedTotal: 410 })
    expect(result.pack.names().sort()).toEqual(manifest.entries.map((entry) => entry.file).sort())
    for (const entry of manifest.entries) expect(sha(new Uint8Array(await (await result.pack.getBlob(entry.file)).arrayBuffer()))).toBe(entry.sha256)
    await result.pack.close()
  })

  it('das aus den AUDIO-177-Dateien selbst gepackte ZIP wird ebenfalls akzeptiert (Helfer ist gueltig)', async () => {
    const result = await loadAudioPacks([fileOf(zipOf([...mp3s, manifestEntry]), 'self-crafted.zip')])
    expect(result.report.errors).toEqual([])
    expect(result.pack.w3).toMatchObject({ pilot: true, files: 20 })
    await result.pack.close()
  })
})

describe('Pilot-ZIP: Negativtests (nichts wird aktiviert)', () => {
  const [first, second] = mp3s
  it('veraenderte Audiodatei (ein Bit, gleiche Groesse) -> hash-mismatch', async () => {
    await rejects(zipOf([...withEntry(first.name, (data) => { const copy = data.slice(); copy[copy.length - 1] ^= 1; return copy }), manifestEntry]), /w3-hash-mismatch/)
  })
  it('geaenderte Dateigroesse -> size-mismatch', async () => {
    await rejects(zipOf([...withEntry(first.name, (data) => data.slice(0, data.length - 1)), manifestEntry]), /w3-size-mismatch/)
  })
  it('vertauschte Inhalte zweier Dateien -> hash-mismatch oder size-mismatch', async () => {
    const swapped = mp3s.map((entry) => (entry.name === first.name ? { ...entry, data: second.data } : entry.name === second.name ? { ...entry, data: first.data } : entry))
    await rejects(zipOf([...swapped, manifestEntry]), /w3-(hash|size)-mismatch/)
  })
  it('veraendertes Manifest (eine SHA ausgetauscht) -> Vertrauensanker lehnt ab', async () => {
    const tampered = JSON.parse(MANIFEST_BYTES)
    tampered.entries[0].sha256 = '0'.repeat(64)
    await rejects(zipOf([...mp3s, { name: MANIFEST_NAME, data: new TextEncoder().encode(JSON.stringify(tampered, null, 2) + '\n') }]), /w3-manifest-untrusted/)
  })
  it('Manifest mit anderem Zeilenende/Leerzeichen (anderes Byte) -> abgelehnt', async () => {
    await rejects(zipOf([...mp3s, { name: MANIFEST_NAME, data: new Uint8Array([...MANIFEST_BYTES, 10]) }]), /w3-manifest-untrusted/)
  })
  it('fehlendes Manifest -> W3-Dateien ohne Vertrauensanker werden abgelehnt', async () => {
    await rejects(zipOf(mp3s), /w3-untrusted-profile/)
  })
  it('fehlende Audiodatei (19 + Manifest) -> incomplete, keine Teilaktivierung', async () => {
    await rejects(zipOf([...mp3s.slice(1), manifestEntry]), /w3-incomplete/)
  })
  it('unerwartete Zusatzdateien (weiteres mp3 im Namensschema, Textdatei, versteckte Datei) -> unexpected-files', async () => {
    const extraMp3 = { name: 'w3-speaking__w3-es-001__s__0d39c5cb.mp3', data: first.data }
    await rejects(zipOf([...mp3s, extraMp3, manifestEntry]), /w3-unexpected-files/)
    await rejects(zipOf([...mp3s, { name: 'notes.txt', data: new TextEncoder().encode('x') }, manifestEntry]), /w3-unexpected-files/)
  })
  it('doppelter Dateieintrag -> abgelehnt', async () => {
    await rejects(zipOf([...mp3s, first, manifestEntry]), /duplicate|w3-/)
  })
  it('doppelter Manifest-Eintrag -> abgelehnt', async () => {
    await rejects(zipOf([...mp3s, manifestEntry, manifestEntry]), /duplicate|w3-/)
  })
  it('Pfadmanipulation (../, absoluter Pfad, Laufwerk, Unterordner) -> abgelehnt', async () => {
    await rejects(zipOf([...mp3s, { name: '../evil.mp3', data: first.data }, manifestEntry]), /unsafe-archive|w3-/)
    await rejects(zipOf([...mp3s, { name: '/abs.mp3', data: first.data }, manifestEntry]), /unsafe-archive|w3-/)
    await rejects(zipOf([...mp3s, { name: 'C:evil.mp3', data: first.data }, manifestEntry]), /unsafe-archive|w3-/)
    await rejects(zipOf([...mp3s.slice(1), { name: `ordner/${first.name}`, data: first.data }, manifestEntry]), /w3-/)
  })
  it('vollstaendiges 410er-Manifestname plus Pilotdateien (Verwechslung) -> abgelehnt', async () => {
    await rejects(zipOf([...mp3s, { name: 'w3-audio-manifest-150.json', data: new TextEncoder().encode('{}') }]), /w3-/)
    await rejects(zipOf([...mp3s, manifestEntry, { name: 'w3-audio-manifest-150.json', data: new TextEncoder().encode('{}') }]), /w3-/)
  })
  it('abgeschnittenes ZIP und leere Datei -> kontrolliert abgelehnt, kein Absturz', async () => {
    const result = await loadAudioPacks([fileOf(REAL_ZIP.slice(0, REAL_ZIP.length - 100)), fileOf(new Uint8Array(0), 'leer.zip')])
    expect(result.pack).toBeNull()
    expect(result.report.errors).toHaveLength(2)
  })
  it('parseManifest: Pilot-Manifest als vollstaendiges Profil und vollstaendiges Manifest als Pilot werden abgelehnt', () => {
    const full = { ...W3_TRUSTED_PACK_REFERENCES[0] }
    expect(() => parseManifest(MANIFEST_BYTES, full)).toThrow(/Schema|Audioprofil/)
    const noPilotFlag = JSON.parse(MANIFEST_BYTES); noPilotFlag.pilot = false
    expect(() => parseManifest(new TextEncoder().encode(JSON.stringify(noPilotFlag)), W3_PILOT_PACK_REFERENCE)).toThrow(/Pilotkennzeichnung/)
    const claimsComplete = JSON.parse(MANIFEST_BYTES); claimsComplete.complete = true
    expect(() => parseManifest(new TextEncoder().encode(JSON.stringify(claimsComplete)), W3_PILOT_PACK_REFERENCE)).toThrow(/Pilotkennzeichnung/)
    const otherFreeze = JSON.parse(MANIFEST_BYTES); otherFreeze.freezeSha256 = 'a'.repeat(64)
    expect(() => parseManifest(new TextEncoder().encode(JSON.stringify(otherFreeze)), W3_PILOT_PACK_REFERENCE)).toThrow(/Bibliotheksversion/)
    const tooMany = JSON.parse(MANIFEST_BYTES); tooMany.entries.push(tooMany.entries[0])
    expect(() => parseManifest(new TextEncoder().encode(JSON.stringify(tooMany)), W3_PILOT_PACK_REFERENCE)).toThrow(/genau 20/)
    expect(parseManifest(MANIFEST_BYTES, W3_PILOT_PACK_REFERENCE).entries).toHaveLength(20)
  })
})

describe('Pilot-ZIP: Resolver der App (default-Policy wie in App.vue)', () => {
  it('Policy: Hauptprofil unveraendert, Pilotprofil nur als Zusatz fuer W3; nie fuer andere Bereiche; kokoro bleibt verboten', () => {
    expect(defaultAudioPolicy.profileForArea(W3_SPEAKING_AREA_ID)).toBe('pocket-anna-stuart-v1')
    expect(defaultAudioPolicy.profileForArea('telephoning')).toBe(AUDIO_PROFILE)
    expect(defaultAudioPolicy.pilotProfileForArea(W3_SPEAKING_AREA_ID)).toBe(STAGED_W3_AUDIO_PROFILE)
    expect(defaultAudioPolicy.pilotProfileForArea('telephoning')).toBeNull()
    expect(createAudioPolicy({ w3PilotProfile: 'kokoro-bf_emma-v1' }).pilotProfileForArea(W3_SPEAKING_AREA_ID)).toBeNull()
    expect(createAudioPolicy({ w3PilotProfile: 'pocket-anna-stuart-v1' }).pilotProfileForArea(W3_SPEAKING_AREA_ID)).toBeNull()
  })

  it('mit verifiziertem Pilot-Pack findet die App exakt die 20 Aufnahmen ihrer Aufgaben; alle anderen Aufgaben bleiben stumm', async () => {
    const { pack } = await loadAudioPacks([fileOf(REAL_ZIP)])
    const controller = controllerWith(pack)
    const used = new Map()
    let silent = 0
    for (const exercise of V4.exercises) {
      const { q, s } = await controller.resolveFiles(speakingAudioItem(exercise, V4.areaId))
      for (const [kind, name] of [['q', q], ['s', s]]) if (name) { expect(used.has(name)).toBe(false); used.set(name, `${exercise.id}__${kind}`) }
      if (!q && !s) silent++
    }
    expect([...used.keys()].sort()).toEqual(manifest.entries.map((entry) => entry.file).sort())
    for (const entry of manifest.entries) expect(used.get(entry.file)).toBe(entry.unitId)
    expect(silent).toBeGreaterThan(200)
    await pack.close()
  })

  it('ohne verifizierten Pilot-Pack (nur Dateinamen im alten Schema geladen) werden Pilotnamen NICHT aufgeloest', async () => {
    const fake = { fileName: 'fake.zip', fileCount: 20, names: () => manifest.entries.map((entry) => entry.file), has: (name) => manifest.entries.some((entry) => entry.file === name), getBlob: async () => new Blob(['x']), close: async () => {} }
    const controller = controllerWith(fake)
    for (const id of ['w3-rp-026', 'w3-rp-039', 'w3-rp-036', 'w3-es-027']) expect(await controller.resolveFiles(itemOf(id))).toEqual({ q: null, s: null })
  })

  it('zusammen mit dem vollstaendigen 410er-Pack: beide aktiv, kein Namenskonflikt, Pilot hat Vorrang nur fuer seine 20, der Rest bleibt Anna/Stuart', async () => {
    const [old, pilot] = [fileOf(readFileSync(OLD_PACK), 'business-english-audio-w3-v2-anna-stuart.zip'), fileOf(REAL_ZIP)]
    const result = await loadAudioPacks([old, pilot])
    expect(result.report.errors).toEqual([])
    expect(result.report.loaded.map((entry) => [entry.pilot === true, entry.files])).toEqual([[false, 410], [true, 20]].map(([p, f]) => [p, f]))
    expect(result.pack.fileCount).toBe(430)
    const controller = controllerWith(result.pack)
    const oldOnly = controllerWith((await loadAudioPacks([fileOf(readFileSync(OLD_PACK), 'business-english-audio-w3-v2-anna-stuart.zip')])).pack)
    const rp026 = await controller.resolveFiles(itemOf('w3-rp-026'))
    expect(rp026.s).toBe(manifest.entries.find((entry) => entry.unitId === 'w3-rp-026__s').file)
    expect((await oldOnly.resolveFiles(itemOf('w3-rp-026'))).s).not.toBe(rp026.s)
    const es001 = await controller.resolveFiles(itemOf('w3-es-001'))
    expect(es001).toEqual(await oldOnly.resolveFiles(itemOf('w3-es-001')))
    expect(es001.s).toMatch(/^w3-speaking__w3-es-001__s__/)
    let pilotHits = 0
    const pilotNames = new Set(manifest.entries.map((entry) => entry.file))
    for (const exercise of V4.exercises) {
      const files = await controller.resolveFiles(speakingAudioItem(exercise, V4.areaId))
      const base = await oldOnly.resolveFiles(speakingAudioItem(exercise, V4.areaId))
      for (const kind of ['q', 's']) {
        if (files[kind] && pilotNames.has(files[kind])) pilotHits++
        else expect(files[kind]).toBe(base[kind]) // ausserhalb der 20 ist die Aufloesung identisch zum bisherigen Verhalten
      }
    }
    expect(pilotHits).toBe(20)
    await result.pack.close()
  }, 60_000)

  it('Bestandsschutz: ein fehlerhafter Pilot-Import ersetzt den bereits aktiven, verifizierten Bestand nicht', async () => {
    const good = await loadAudioPacks([fileOf(readFileSync(OLD_PACK), 'business-english-audio-w3-v2-anna-stuart.zip')])
    const controller = controllerWith(good.pack)
    const before = await controller.resolveFiles(itemOf('w3-es-001'))
    expect(before.s).toBeTruthy()
    const bad = await loadAudioPacks([fileOf(zipOf([...withEntry(mp3s[0].name, (data) => data.slice(0, 100)), manifestEntry]))])
    expect(bad.pack).toBeNull() // die App ruft addPack nur bei einem gueltigen Pack auf
    expect(controller.hasPack.value).toBe(true)
    expect(await controller.resolveFiles(itemOf('w3-es-001'))).toEqual(before)
    await good.pack.close()
  }, 60_000)
})

describe('Pilot-ZIP: lokale Speicherung und Wiederherstellung nach Reload', () => {
  beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
  it('gespeichertes Pilot-ZIP wird beim Start ueber denselben Importpfad erneut vollstaendig geprueft und aktiviert', async () => {
    const first = createAudioPackStorage()
    const file = fileOf(REAL_ZIP)
    const result = await loadAudioPacks([file])
    await first.save([file])
    const after = createAudioPackStorage() // "neuer Seitenaufruf"
    const controller = controllerWith(null)
    let restoredReport = null
    await after.restore(async (stored) => {
      const loaded = await loadAudioPacks([stored])
      restoredReport = loaded.report
      return loaded.pack ? controller.addPack(loaded.pack).accepted.includes(stored.name) : false
    })
    expect(after.state.restored).toEqual([ZIP_NAME])
    expect(restoredReport.loaded[0]).toMatchObject({ pilot: true, complete: false, files: 20, verified: true })
    expect((await controller.resolveFiles(itemOf('w3-rp-039'))).s).toBe(manifest.entries.find((entry) => entry.unitId === 'w3-rp-039__s').file)
    await result.pack.close()
  })

  it('ein im Speicher veraendertes Pilot-ZIP wird beim Wiederherstellen NICHT aktiviert und nicht geloescht', async () => {
    const bad = fileOf(zipOf([...withEntry(mp3s[3].name, (data) => { const c = data.slice(); c[c.length - 2] ^= 255; return c }), manifestEntry]))
    const storage = createAudioPackStorage()
    await storage.save([bad])
    const after = createAudioPackStorage()
    const controller = controllerWith(null)
    await after.restore(async (stored) => { const loaded = await loadAudioPacks([stored]); return loaded.pack ? controller.addPack(loaded.pack).accepted.includes(stored.name) : false })
    expect(after.state.restored).toEqual([])
    expect(after.state.stored).toHaveLength(1)
    expect(controller.hasPack.value).toBe(false)
    expect(after.state.problem).toMatch(/nicht wiederhergestellt/)
  })
})

describe('openAudioPack direkt', () => {
  it('nutzt dieselbe Vorpruefung wie bisher (Aufbau/Limits): ein vorangestellter Stub wird abgelehnt', async () => {
    const stub = new Uint8Array(64); stub[0] = 0x4d; stub[1] = 0x5a
    await expect(openAudioPack(fileOf(new Uint8Array([...stub, ...REAL_ZIP])))).rejects.toMatchObject({ code: 'invalid-archive' })
  })
})
