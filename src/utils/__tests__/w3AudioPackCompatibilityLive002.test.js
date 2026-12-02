// @vitest-environment node
// APP-LIVE-003: V3 -> V4, Lernstand und das produktive 410-Dateien-Pack gemeinsam pruefen.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { loadAudioPacks } from '../audioPack.js'
import { AUDIO_PROFILE, getAudioFileNames, NEXT_W3_AUDIO_PROFILE, W3_AUDIO_PROFILE } from '../audioKeys.js'
import { importSpeakingFiles } from '../speakingImport.js'
import { speakingAudioItem } from '../speakingLibrary.js'
import { loadSpeakingProgress, saveSpeakingProgress } from '../speakingProgress.js'
import { ACTIVE_W3_AUDIO_PROFILE, STAGED_W3_AUDIO_PROFILE } from '../w3PackReference.js'

const V3_URL = new URL('../../../private/w3/w3-easy-speaking-discussion-v3-reference.json', import.meta.url)
const V4_URL = new URL('../../../private/READY_TO_IMPORT/w3-easy-speaking-discussion.json', import.meta.url)
const PACK_URL = new URL('../../../private/READY_TO_IMPORT/business-english-audio-w3-v2-anna-stuart.zip', import.meta.url)
const V4_SHA256 = '28fc81e47148f3a345984b0280ea4c8f9438be38505511859477ef7f962cb7a0'
const CHANGED_PROMPTS = [
  'w3-rp-002', 'w3-rp-003', 'w3-rp-005', 'w3-rp-006', 'w3-rp-007', 'w3-rp-008', 'w3-rp-009',
  'w3-rp-014', 'w3-rp-018', 'w3-rp-022', 'w3-rp-024', 'w3-rp-025', 'w3-rp-030', 'w3-rp-039',
  'w3-rp-040', 'w3-rp-041', 'w3-rp-042', 'w3-rp-043', 'w3-rp-045',
]

const memoryStorage = () => {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

describe('APP-LIVE-003 W3 V4 integration', () => {
  it('uebernimmt V4 als regulaeres Upgrade und behaelt alle 250 IDs, Musterantworten und Lernstaende', async () => {
    const [v3Bytes, v4Bytes] = await Promise.all([readFile(V3_URL), readFile(V4_URL)])
    const [v3, v4] = [v3Bytes, v4Bytes].map((bytes) => JSON.parse(bytes))
    expect(createHash('sha256').update(v4Bytes).digest('hex')).toBe(V4_SHA256)
    expect([v3.libraryVersion, v4.libraryVersion]).toEqual([3, 4])
    expect(v4.libraryId).toBe(v3.libraryId)
    expect(v4.exercises.map(({ id }) => id)).toEqual(v3.exercises.map(({ id }) => id))
    expect(v4.exercises.map(({ modelAnswer }) => modelAnswer)).toEqual(v3.exercises.map(({ modelAnswer }) => modelAnswer))
    expect(v4.exercises.filter((exercise, index) => exercise.prompt !== v3.exercises[index].prompt).map(({ id }) => id)).toEqual(CHANGED_PROMPTS)

    const current = await importSpeakingFiles([new File([v3Bytes], 'w3-v3.json', { type: 'application/json' })])
    const upgraded = await importSpeakingFiles([new File([v4Bytes], 'w3-v4.json', { type: 'application/json' })], current)
    expect(upgraded.conflict).toBeNull()
    expect(upgraded.report.upgrades).toHaveLength(1)
    expect(upgraded.entry.library.libraryVersion).toBe(4)

    globalThis.window = { localStorage: memoryStorage() }
    const before = { 'w3-es-001': 'mastered', 'w3-rp-043': 'practice', 'w3-gd-015': 'mastered' }
    expect(saveSpeakingProgress(v3.libraryId, before)).toBe(true)
    expect(loadSpeakingProgress(upgraded.entry.library.libraryId)).toEqual(before)
    delete globalThis.window
  })

  it('verifiziert das Paket und bietet unter V4 nur exakt textkompatible Aufnahmen an', async () => {
    const [v4Bytes, zipBytes] = await Promise.all([readFile(V4_URL), readFile(PACK_URL)])
    const v4 = JSON.parse(v4Bytes)
    const file = new File([zipBytes], 'business-english-audio-w3-v2-anna-stuart.zip', { type: 'application/zip' })
    const result = await loadAudioPacks([file])
    expect(result.report.errors).toEqual([])
    expect(result.pack.w3).toMatchObject({ verified: true, profile: ACTIVE_W3_AUDIO_PROFILE, questions: 160, answers: 250 })

    const names = new Set(result.pack.names())
    const mappings = await Promise.all(v4.exercises.map(async (exercise) => {
      const files = await getAudioFileNames(v4.areaId, speakingAudioItem(exercise, v4.areaId), W3_AUDIO_PROFILE)
      return { id: exercise.id, category: exercise.category, q: names.has(files.q), s: names.has(files.s) }
    }))
    expect(mappings.filter(({ q }) => q)).toHaveLength(115)
    expect(mappings.filter(({ s }) => s)).toHaveLength(249)
    expect(mappings.filter(({ q, category }) => q && category === 'role_play')).toHaveLength(0)
    expect(mappings.filter(({ id, s }) => !s && id !== 'w3-gd-015')).toEqual([])
    expect(mappings.find(({ id }) => id === 'w3-gd-015')).toMatchObject({ q: false, s: false })
    expect(W3_AUDIO_PROFILE).toBe('pocket-anna-stuart-v1')
    expect(AUDIO_PROFILE).toBe('kokoro-bf_emma-v1')
    expect(NEXT_W3_AUDIO_PROFILE).toBe(STAGED_W3_AUDIO_PROFILE)
    expect(NEXT_W3_AUDIO_PROFILE).not.toBe(W3_AUDIO_PROFILE)
    await result.pack.close()
  }, 30_000)
})
