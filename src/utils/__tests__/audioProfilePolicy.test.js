import { describe, expect, it } from 'vitest'
import { createAudioController } from '../audioController.js'
import { AUDIO_PROFILE, NEXT_W3_AUDIO_PROFILE, W3_AUDIO_PROFILE, getAudioFileNames } from '../audioKeys.js'
import { W3_SPEAKING_AREA_ID, createAudioPolicy, defaultAudioPolicy } from '../audioPolicy.js'
import { STAGED_MIXED_PHONON_POCKET_V2, W3_TRUSTED_PACK_REFERENCES } from '../w3PackReference.js'

const item = (areaId) => ({ areaId, itemId: 'item-1', type: 'choice', prompt: 'Question?', correctAnswer: 'Answer.' })

describe('area-specific audio profiles', () => {
  it('keeps the legacy profile globally and assigns Pocket only to W3 Speaking', () => {
    expect(AUDIO_PROFILE).toBe('kokoro-bf_emma-v1')
    expect(W3_AUDIO_PROFILE).toBe('pocket-anna-stuart-v1')
    expect(NEXT_W3_AUDIO_PROFILE).toBe('mixed-phonon-pocket-v2')
    expect(STAGED_MIXED_PHONON_POCKET_V2).toMatchObject({ state: 'import-approved', trustedManifestAvailable: true, expectedQuestions: 160, expectedAnswers: 250 })
    expect(W3_TRUSTED_PACK_REFERENCES.map(({ profile }) => profile)).toContain(NEXT_W3_AUDIO_PROFILE)
    expect(defaultAudioPolicy.profileForArea(W3_SPEAKING_AREA_ID)).toBe(W3_AUDIO_PROFILE)
    for (const areaId of ['telephoning', 'email-writing', 'vocabulary', 'socialising-opinions', 'w3-lerncoach', 'w3-unterricht']) {
      expect(defaultAudioPolicy.profileForArea(areaId)).toBe(AUDIO_PROFILE)
    }
  })

  it('rejects an unapproved or forbidden W3 profile without affecting other areas', () => {
    const policy = createAudioPolicy({ w3Profile: AUDIO_PROFILE, approvedW3Profiles: [AUDIO_PROFILE] })
    expect(policy.isAreaAudioAllowed(W3_SPEAKING_AREA_ID)).toBe(false)
    expect(policy.isAreaAudioAllowed('w3-unterricht')).toBe(true)
  })

  it('resolves W3 with the Pocket hash and every other area with the unchanged legacy hash', async () => {
    const w3Item = item(W3_SPEAKING_AREA_ID)
    const legacyItem = item('w3-unterricht')
    const w3Names = await getAudioFileNames(w3Item.areaId, w3Item, W3_AUDIO_PROFILE)
    const legacyNames = await getAudioFileNames(legacyItem.areaId, legacyItem, AUDIO_PROFILE)
    const names = new Set([...Object.values(w3Names), ...Object.values(legacyNames)])
    const pack = { has: (name) => names.has(name), getBlob: async () => null, close: () => {} }
    const controller = createAudioController()
    controller.setPack(pack)

    expect(await controller.resolveFiles(w3Item)).toEqual(w3Names)
    expect(await controller.resolveFiles(legacyItem)).toEqual(legacyNames)
    controller.dispose()
  })

  it('gibt einem verifizierten vollstaendigen V4-Pack denselben Vorrang wie dem Pilot-Pack', async () => {
    const w3Item = item(W3_SPEAKING_AREA_ID)
    const stagedNames = await getAudioFileNames(w3Item.areaId, w3Item, NEXT_W3_AUDIO_PROFILE)
    const pack = {
      w3: { verified: true, pilot: false, complete: true, profile: NEXT_W3_AUDIO_PROFILE, files: 410 },
      has: (name) => Object.values(stagedNames).includes(name),
      getBlob: async () => null,
      close: () => {},
    }
    const controller = createAudioController()
    controller.setPack(pack)
    expect(await controller.resolveFiles(w3Item)).toEqual(stagedNames)
    controller.dispose()
  })
})
