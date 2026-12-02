// @vitest-environment node
// M2: echter lokaler Import des separat geprueften 410er-Pakets. Keine Aktivierung.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { loadAudioPacks } from '../audioPack.js'
import { createAudioController } from '../audioController.js'
import { createAudioPackStorage, createAudioPackStore } from '../audioPackStore.js'
import { NEXT_W3_AUDIO_PROFILE, W3_AUDIO_PROFILE } from '../audioKeys.js'
import { speakingAudioItem } from '../speakingLibrary.js'
import { loadSpeakingProgress, saveSpeakingProgress } from '../speakingProgress.js'
import {
  ACTIVE_W3_AUDIO_PROFILE,
  STAGED_MIXED_PHONON_POCKET_V2,
  STAGED_W3_AUDIO_PROFILE,
  W3_TRUSTED_PACK_REFERENCES,
  isW3ProfileActive,
} from '../w3PackReference.js'

const ZIP_NAME = 'business-english-audio-w3-v4-mixed-phonon-pocket-v2-r2.zip'
const ZIP_URL = new URL(`../../../private/READY_TO_IMPORT/${ZIP_NAME}`, import.meta.url)
const V4_URL = new URL('../../../private/READY_TO_IMPORT/w3-easy-speaking-discussion.json', import.meta.url)
const ZIP_SHA256 = '0f8f22dfd9be1695f3835795b57739a6e3e3bdfc3d768f7fb046dacf7b70df45'

const memoryStorage = () => {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

const player = () => ({
  addEventListener() {},
  pause() {},
  play: () => Promise.resolve(),
  removeAttribute() {},
  load() {},
  currentTime: 0,
  playbackRate: 1,
  src: '',
})

const fileOf = (bytes) => new File([bytes], ZIP_NAME, { type: 'application/zip' })

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  globalThis.window = { localStorage: memoryStorage() }
})

describe('M2: echtes 410er-Paket in der isolierten App-Kopie', () => {
  it('importiert 410 eindeutige MP3, erhaelt Fortschritt/Altprofil und loest Playback auf', async () => {
    const [zipBytes, libraryBytes] = await Promise.all([readFile(ZIP_URL), readFile(V4_URL)])
    expect(createHash('sha256').update(zipBytes).digest('hex')).toBe(ZIP_SHA256)
    const library = JSON.parse(libraryBytes)
    const progress = { 'w3-es-001': 'mastered', 'w3-rp-043': 'practice' }
    expect(saveSpeakingProgress(library.libraryId, progress)).toBe(true)

    const imported = await loadAudioPacks([fileOf(zipBytes)])
    expect(imported.report.errors).toEqual([])
    expect(imported.report.loaded).toEqual([{
      fileName: ZIP_NAME,
      fileCount: 410,
      verified: true,
      profile: STAGED_W3_AUDIO_PROFILE,
      files: 410,
    }])
    expect(imported.pack.w3).toMatchObject({ verified: true, profile: NEXT_W3_AUDIO_PROFILE, files: 410, questions: 160, answers: 250 })
    expect(new Set(imported.pack.names()).size).toBe(410)

    const controller = createAudioController({ createAudio: player })
    expect(controller.addPack(imported.pack)).toMatchObject({ ok: true, accepted: [ZIP_NAME], rejected: [] })
    const resolved = []
    for (const exercise of library.exercises) {
      const files = await controller.resolveFiles(speakingAudioItem(exercise, library.areaId))
      if (files.q) resolved.push(files.q)
      if (files.s) resolved.push(files.s)
    }
    expect(resolved).toHaveLength(410)
    expect(new Set(resolved).size).toBe(410)
    expect(resolved.every((name) => imported.pack.has(name))).toBe(true)
    expect(await controller.playFile(resolved[0])).toBe(true)

    expect(loadSpeakingProgress(library.libraryId)).toEqual(progress)
    expect(ACTIVE_W3_AUDIO_PROFILE).toBe('pocket-anna-stuart-v1')
    expect(W3_AUDIO_PROFILE).toBe(ACTIVE_W3_AUDIO_PROFILE)
    expect(isW3ProfileActive(STAGED_W3_AUDIO_PROFILE)).toBe(false)
    expect(W3_TRUSTED_PACK_REFERENCES.map(({ profile }) => profile)).toEqual([ACTIVE_W3_AUDIO_PROFILE, STAGED_W3_AUDIO_PROFILE])
    expect(STAGED_MIXED_PHONON_POCKET_V2).toMatchObject({ state: 'import-approved', trustedManifestAvailable: true })
    controller.dispose()
  }, 60_000)

  it('persistiert das echte ZIP und stellt es durch denselben verifizierten Importpfad wieder her', async () => {
    const zipBytes = await readFile(ZIP_URL)
    const file = fileOf(zipBytes)
    const storage = createAudioPackStorage()
    await storage.save([file])
    const [record] = await createAudioPackStore().list()
    expect(record).toMatchObject({ fileName: ZIP_NAME, size: zipBytes.length, sha256: ZIP_SHA256 })

    const controller = createAudioController({ createAudio: player })
    const restored = createAudioPackStorage()
    await restored.restore(async (storedFile) => {
      const result = await loadAudioPacks([storedFile])
      return Boolean(result.pack && controller.addPack(result.pack).accepted.includes(ZIP_NAME))
    })
    expect(restored.state.status).toBe('ready')
    expect(restored.state.restored).toEqual([ZIP_NAME])
    expect(restored.state.problem).toBe('')
    expect(controller.hasPack.value).toBe(true)
    controller.dispose()
  }, 60_000)
})
