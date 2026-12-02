import { readFileSync } from 'node:fs'
import { describe, expect, it, beforeEach } from 'vitest'
import { validateSpeakingLibrary, speakingAudioItem, speakingSpokenText } from '../speakingLibrary.js'
import { importSpeakingFiles } from '../speakingImport.js'
import { getAudioFileNames, W3_AUDIO_PROFILE } from '../audioKeys.js'
import { loadSpeakingProgress, saveSpeakingProgress, SPEAKING_STATUS } from '../speakingProgress.js'

const frozenPath = '/home/altan/Dokumente/Projekte/business-english-144-frozen/FROZEN_W3_TEXT_V2/FROZEN_W3_TEXT_V2.w3-easy-speaking-discussion.json'
// V3 bleibt als feste Referenz erhalten; die aktive Importdatei ist in APP-LIVE-003 bereits V4.
const mergedPath = `${process.cwd()}/private/w3/w3-easy-speaking-discussion-v3-reference.json`
const parse = (path) => JSON.parse(readFileSync(path, 'utf8'))
const asFile = (path, name) => new File([readFileSync(path)], name, { type: 'application/json' })

describe('APP-FIX-004R Frozen V2 migration', () => {
  beforeEach(() => window.localStorage.clear())

  it('changes only 45 prompts, w3-gd-015 learning fields, and the library version', () => {
    const frozen = parse(frozenPath)
    const merged = parse(mergedPath)
    expect(validateSpeakingLibrary(merged).libraryVersion).toBe(3)
    expect(merged.libraryId).toBe(frozen.libraryId)
    expect(merged.areaId).toBe(frozen.areaId)
    expect(merged.exercises.map((exercise) => exercise.id)).toEqual(frozen.exercises.map((exercise) => exercise.id))

    const expected = structuredClone(frozen)
    expected.libraryVersion = 3
    for (const exercise of expected.exercises.filter((item) => item.category === 'role_play')) {
      exercise.prompt = merged.exercises.find((item) => item.id === exercise.id).prompt
    }
    const expectedGraph = expected.exercises.find((item) => item.id === 'w3-gd-015')
    const mergedGraph = merged.exercises.find((item) => item.id === 'w3-gd-015')
    expectedGraph.modelAnswer = mergedGraph.modelAnswer
    expectedGraph.translationDe = mergedGraph.translationDe
    expectedGraph.keywords = mergedGraph.keywords
    expect(merged).toEqual(expected)
  })

  it('keeps 249 spoken answers and changes only the corrected graph answer', async () => {
    const frozen = validateSpeakingLibrary(parse(frozenPath))
    const merged = validateSpeakingLibrary(parse(mergedPath))
    const changed = []
    for (let index = 0; index < frozen.exercises.length; index += 1) {
      const before = frozen.exercises[index]
      const after = merged.exercises[index]
      if (speakingSpokenText(before) !== speakingSpokenText(after)) changed.push(after.id)
      const oldName = (await getAudioFileNames(frozen.areaId, speakingAudioItem(before, frozen.areaId), W3_AUDIO_PROFILE)).s
      const newName = (await getAudioFileNames(merged.areaId, speakingAudioItem(after, merged.areaId), W3_AUDIO_PROFILE)).s
      if (before.id !== 'w3-gd-015') expect(newName).toBe(oldName)
    }
    expect(changed).toEqual(['w3-gd-015'])
    const before = frozen.exercises.find((item) => item.id === 'w3-gd-015')
    const after = merged.exercises.find((item) => item.id === 'w3-gd-015')
    expect((await getAudioFileNames(frozen.areaId, speakingAudioItem(before, frozen.areaId), W3_AUDIO_PROFILE)).s)
      .toBe('w3-speaking__w3-gd-015__s__db31323e.mp3')
    expect((await getAudioFileNames(merged.areaId, speakingAudioItem(after, merged.areaId), W3_AUDIO_PROFILE)).s)
      .toBe('w3-speaking__w3-gd-015__s__34d65efe.mp3')
  })

  it('upgrades V2 to V3, preserves progress, and treats an exact reimport as a duplicate', async () => {
    const frozenFile = asFile(frozenPath, 'frozen-v2.json')
    const mergedFile = asFile(mergedPath, 'merged-v3.json')
    const loaded = await importSpeakingFiles([frozenFile])
    expect(saveSpeakingProgress(loaded.entry.library.libraryId, { 'w3-es-001': SPEAKING_STATUS.MASTERED, 'w3-gd-015': SPEAKING_STATUS.PRACTICE })).toBe(true)
    const upgraded = await importSpeakingFiles([mergedFile], loaded)
    expect(upgraded.report.upgrades).toHaveLength(1)
    expect(upgraded.report.conflicts).toEqual([])
    expect(upgraded.entry.library.libraryVersion).toBe(3)
    expect(loadSpeakingProgress(upgraded.entry.library.libraryId)).toEqual({ 'w3-es-001': 'mastered', 'w3-gd-015': 'practice' })

    const duplicate = await importSpeakingFiles([asFile(mergedPath, 'merged-v3-again.json')], upgraded)
    expect(duplicate.report.duplicates).toHaveLength(1)
    expect(duplicate.report.conflicts).toEqual([])
    expect(duplicate.entry.fingerprint).toBe(upgraded.entry.fingerprint)
  })
})
