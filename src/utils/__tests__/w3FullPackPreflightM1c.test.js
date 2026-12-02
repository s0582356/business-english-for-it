// @vitest-environment node
// M1c Phase A: ausschliesslich kuenstliche MP3-Fixtures, kein finales Paket und keine Aktivierung.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, it } from 'vitest'
import { NEXT_W3_AUDIO_PROFILE, W3_AUDIO_PROFILE } from '../audioKeys.js'
import { loadSpeakingProgress, saveSpeakingProgress } from '../speakingProgress.js'
import {
  createW3FullPackPreflightReference,
  deriveW3FullPackExpectedEntries,
  preflightW3FullPack,
} from '../w3FullPackPreflight.js'
import {
  STAGED_W3_AUDIO_PROFILE,
  W3_PILOT_PACK_REFERENCE,
  W3_TRUSTED_PACK_REFERENCES,
  isW3ProfileActive,
} from '../w3PackReference.js'
import { concatBytes, id3Tag, mp3Frames } from './practiceTestHelpers.js'

const V4_URL = new URL('../../../private/READY_TO_IMPORT/w3-easy-speaking-discussion.json', import.meta.url)
const MANIFEST_NAME = 'w3-audio-manifest-m1c-mock-full.json'
const encoder = new TextEncoder()
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const memoryStorage = () => {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) }
}

let libraryBytes
let expected
let audioEntries
let manifest
let manifestBytes
let reference

const encodeManifest = (value) => encoder.encode(`${JSON.stringify(value, null, 2)}\n`)
const adaptedEntries = (audios = audioEntries, manifestData = manifestBytes) => [
  ...audios.map(({ name, data }) => ({ name, size: data.length, read: async () => data })),
  { name: MANIFEST_NAME, size: manifestData.length, read: async () => manifestData },
]
const referenceFor = (bytes, patch = {}) => ({ ...reference, manifestSha256: sha(bytes), ...patch })

beforeAll(async () => {
  libraryBytes = new Uint8Array(await readFile(V4_URL))
  expected = await deriveW3FullPackExpectedEntries(libraryBytes)
  audioEntries = expected.map((entry, index) => {
    const tag = id3Tag(32)
    tag[10] = index & 0xff
    tag[11] = index >> 8
    return { name: entry.file, data: concatBytes(tag, mp3Frames(8)) }
  })
  manifest = {
    schema: 'businessEnglishW3AudioManifest',
    schemaVersion: 1,
    profile: NEXT_W3_AUDIO_PROFILE,
    freezeSha256: '28fc81e47148f3a345984b0280ea4c8f9438be38505511859477ef7f962cb7a0',
    entries: expected.map((entry, index) => ({ ...entry, bytes: audioEntries[index].data.length, sha256: sha(audioEntries[index].data) })),
  }
  manifestBytes = encodeManifest(manifest)
  reference = await createW3FullPackPreflightReference({ libraryBytes, manifestName: MANIFEST_NAME, manifestSha256: sha(manifestBytes) })
})

describe('M1c: reproduzierbarer 410er-Vollpaket-Preflight mit MOCKS', () => {
  it('leitet 410 eindeutige Soll-IDs und App-Hash-Dateinamen aus den eingefrorenen V4-Bytes ab', () => {
    expect(expected).toHaveLength(410)
    expect(expected.filter(({ kind }) => kind === 'q')).toHaveLength(160)
    expect(expected.filter(({ kind }) => kind === 's')).toHaveLength(250)
    expect(new Set(expected.map(({ unitId }) => unitId)).size).toBe(410)
    expect(new Set(expected.map(({ file }) => file)).size).toBe(410)
    expect(expected.every(({ unitId, file }) => file.startsWith(`w3-speaking__${unitId}__`))).toBe(true)
  })

  it('akzeptiert das vollständige Mock-Paket erst mit getrenntem Manifest-Vertrauensanker und prüft alle 410 MP3', async () => {
    const progress = []
    await expect(preflightW3FullPack({ entries: adaptedEntries(), reference, onProgress: (done, total) => progress.push([done, total]) })).resolves.toMatchObject({
      verified: true,
      profile: STAGED_W3_AUDIO_PROFILE,
      files: 410,
      questions: 160,
      answers: 250,
    })
    expect(progress).toHaveLength(410)
    expect(progress.at(-1)).toEqual([410, 410])
  })

  it('lehnt fehlende, doppelte, zusätzliche und inhaltlich veränderte Einträge strikt ab', async () => {
    await expect(preflightW3FullPack({ entries: adaptedEntries(audioEntries.slice(1)), reference })).rejects.toMatchObject({ code: 'incomplete' })
    await expect(preflightW3FullPack({ entries: adaptedEntries([...audioEntries, audioEntries[0]]), reference })).rejects.toMatchObject({ code: 'duplicate' })
    await expect(preflightW3FullPack({ entries: adaptedEntries([...audioEntries, { name: 'notes.txt', data: encoder.encode('x') }]), reference })).rejects.toMatchObject({ code: 'unexpected-files' })
    const changed = audioEntries.map((entry, index) => index === 0 ? { ...entry, data: Uint8Array.from(entry.data, (byte, offset) => offset === entry.data.length - 1 ? byte ^ 1 : byte) } : entry)
    await expect(preflightW3FullPack({ entries: adaptedEntries(changed), reference })).rejects.toMatchObject({ code: 'hash-mismatch' })
  })

  it('lehnt unbekannten Manifest-Hash, falschen Freeze und falsche App-Hash-Dateinamen ab', async () => {
    await expect(preflightW3FullPack({ entries: adaptedEntries(), reference: { ...reference, manifestSha256: '0'.repeat(64) } })).rejects.toMatchObject({ code: 'manifest-untrusted' })

    const wrongFreezeBytes = encodeManifest({ ...manifest, freezeSha256: 'a'.repeat(64) })
    await expect(preflightW3FullPack({ entries: adaptedEntries(audioEntries, wrongFreezeBytes), reference: referenceFor(wrongFreezeBytes) })).rejects.toMatchObject({ code: 'manifest-schema' })

    const first = manifest.entries[0]
    const wrongFile = first.file.replace(/([0-9a-f]{8})\.mp3$/, (hash8) => `${hash8 === '00000000' ? '11111111' : '00000000'}.mp3`)
    const wrongNameManifest = { ...manifest, entries: manifest.entries.map((entry, index) => index === 0 ? { ...entry, file: wrongFile } : entry) }
    const wrongNameBytes = encodeManifest(wrongNameManifest)
    const renamedAudio = audioEntries.map((entry, index) => index === 0 ? { ...entry, name: wrongFile } : entry)
    await expect(preflightW3FullPack({ entries: adaptedEntries(renamedAudio, wrongNameBytes), reference: referenceFor(wrongNameBytes) })).rejects.toMatchObject({ code: 'manifest-schema' })
  })

  it('trennt Pilot und Vollpaket hart; ohne vollständige Referenz gibt es keinen Preflight', async () => {
    await expect(createW3FullPackPreflightReference({ libraryBytes, manifestName: W3_PILOT_PACK_REFERENCE.manifestName, manifestSha256: sha(manifestBytes) })).rejects.toMatchObject({ code: 'reference-untrusted' })
    await expect(preflightW3FullPack({ entries: adaptedEntries(), reference: W3_PILOT_PACK_REFERENCE })).rejects.toMatchObject({ code: 'reference-untrusted' })
    await expect(createW3FullPackPreflightReference({ libraryBytes, manifestName: MANIFEST_NAME })).rejects.toMatchObject({ code: 'reference-untrusted' })
  })

  it('hält Altprofil, Trust-Liste und Lernfortschritt auch bei fehlgeschlagenem Preflight unverändert', async () => {
    globalThis.window = { localStorage: memoryStorage() }
    const progress = { 'w3-es-001': 'mastered', 'w3-rp-043': 'practice' }
    expect(saveSpeakingProgress('w3-easy-speaking-discussion', progress)).toBe(true)
    await expect(preflightW3FullPack({ entries: adaptedEntries(audioEntries.slice(1)), reference })).rejects.toMatchObject({ code: 'incomplete' })
    expect(loadSpeakingProgress('w3-easy-speaking-discussion')).toEqual(progress)
    expect(W3_AUDIO_PROFILE).toBe('pocket-anna-stuart-v1')
    expect(isW3ProfileActive(STAGED_W3_AUDIO_PROFILE)).toBe(false)
    expect(W3_TRUSTED_PACK_REFERENCES.map(({ profile }) => profile)).toContain(STAGED_W3_AUDIO_PROFILE)
    delete globalThis.window
  })
})
