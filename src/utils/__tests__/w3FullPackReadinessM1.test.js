// @vitest-environment node
// M1 prueft den vollstaendigen W3-V4-Zielvertrag, ohne ein Audio-Paket oder eine Freigabe vorzutäuschen.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { NEXT_W3_AUDIO_PROFILE, W3_AUDIO_PROFILE, getAudioFileNames } from '../audioKeys.js'
import { speakingAudioItem } from '../speakingLibrary.js'
import {
  STAGED_MIXED_PHONON_POCKET_V2,
  STAGED_W3_V4_PACK_CONTRACT,
  W3_FULL_MANIFEST_SCHEMA,
  W3_TRUSTED_PACK_REFERENCES,
  W3_V4_FREEZE_SHA256,
  isW3ProfileActive,
} from '../w3PackReference.js'

const V4_URL = new URL('../../../private/READY_TO_IMPORT/w3-easy-speaking-discussion.json', import.meta.url)

describe('M1/M2: vollstaendiger W3-V4-Paketvertrag ist importfreigegeben, aber nicht aktiviert', () => {
  it('bindet Profil, Freeze, 410er-Zaehler und den realen Manifestanker ohne Profilwechsel', async () => {
    const bytes = await readFile(V4_URL)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(W3_V4_FREEZE_SHA256)
    expect(STAGED_W3_V4_PACK_CONTRACT).toEqual({
      schema: W3_FULL_MANIFEST_SCHEMA,
      schemaVersion: 1,
      profile: NEXT_W3_AUDIO_PROFILE,
      freezeSha256: W3_V4_FREEZE_SHA256,
      total: 410,
      questions: 160,
      answers: 250,
      questionCategories: ['easy_speaking', 'role_play', 'business_discussion'],
    })
    expect(STAGED_MIXED_PHONON_POCKET_V2).toMatchObject({
      ...STAGED_W3_V4_PACK_CONTRACT,
      state: 'import-approved',
      trustedManifestAvailable: true,
    })
    expect(STAGED_MIXED_PHONON_POCKET_V2.manifestName).toBe('w3-audio-manifest-v2.json')
    expect(STAGED_MIXED_PHONON_POCKET_V2.manifestSha256).toBe('85e4b97016dd8729f96d42db16a4734d8daa02a9bea96cb42b950a7fbf4a98f1')
    expect(W3_TRUSTED_PACK_REFERENCES.map(({ profile }) => profile)).toContain(NEXT_W3_AUDIO_PROFILE)
    expect(isW3ProfileActive(NEXT_W3_AUDIO_PROFILE)).toBe(false)
    expect(W3_AUDIO_PROFILE).not.toBe(NEXT_W3_AUDIO_PROFILE)
  })

  it('leitet aus der echten V4-Bibliothek exakt 410 eindeutige, manifestfaehige Zielnamen ab', async () => {
    const library = JSON.parse(await readFile(V4_URL, 'utf8'))
    const mappings = await Promise.all(library.exercises.map(async (exercise) => ({
      id: exercise.id,
      files: await getAudioFileNames(library.areaId, speakingAudioItem(exercise, library.areaId), NEXT_W3_AUDIO_PROFILE),
    })))
    const categoryById = new Map(library.exercises.map(({ id, category }) => [id, category]))
    const entries = mappings.flatMap(({ id, files }) => ['q', 's']
      // Der verbindliche 410er-Vertrag enthaelt Fragen nur fuer diese drei Kategorien;
      // Antworten gibt es fuer alle 250 Uebungen. Das entspricht dem bestehenden Manifest.
      .filter((kind) => files[kind] && (kind === 's' || STAGED_W3_V4_PACK_CONTRACT.questionCategories.includes(categoryById.get(id))))
      .map((kind) => ({ unitId: `${id}__${kind}`, kind, file: files[kind] })))

    expect(entries.filter(({ kind }) => kind === 'q')).toHaveLength(STAGED_W3_V4_PACK_CONTRACT.questions)
    expect(entries.filter(({ kind }) => kind === 's')).toHaveLength(STAGED_W3_V4_PACK_CONTRACT.answers)
    expect(entries).toHaveLength(STAGED_W3_V4_PACK_CONTRACT.total)
    expect(new Set(entries.map(({ unitId }) => unitId)).size).toBe(entries.length)
    expect(new Set(entries.map(({ file }) => file)).size).toBe(entries.length)
    for (const entry of entries) {
      expect(entry.file).toMatch(new RegExp(`^w3-speaking__${entry.unitId}__[0-9a-f]{8}\\.mp3$`))
    }
  })
})
