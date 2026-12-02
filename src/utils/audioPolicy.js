// Area-specific audio profile selection. The legacy profile remains the fallback for every
// existing area; only W3 Speaking uses the separately approved British recording profile.

import { AUDIO_PROFILE, W3_AUDIO_PROFILE } from './audioKeys.js'
import { STAGED_W3_AUDIO_PROFILE } from './w3PackReference.js'

export const W3_SPEAKING_AREA_ID = 'w3-speaking'
export const APPROVED_W3_AUDIO_PROFILES = Object.freeze([W3_AUDIO_PROFILE])
export const FORBIDDEN_W3_AUDIO_PROFILE_PREFIXES = Object.freeze(['kokoro-'])

export function createAudioPolicy({
  w3Profile = W3_AUDIO_PROFILE,
  approvedW3Profiles = APPROVED_W3_AUDIO_PROFILES,
  forbiddenW3Prefixes = FORBIDDEN_W3_AUDIO_PROFILE_PREFIXES,
  w3PilotProfile = STAGED_W3_AUDIO_PROFILE,
} = {}) {
  const approved = new Set(approvedW3Profiles)
  const w3Allowed = approved.has(w3Profile) && !forbiddenW3Prefixes.some((prefix) => w3Profile.startsWith(prefix))

  // APP-LIVE-004: Das Pilotprofil ist nur ein ZUSATZ-Name fuer W3, den der Controller ausschliesslich nutzt, solange ein verifiziertes
  // Pilot-Paket geladen ist. Es ersetzt nie das W3-Hauptprofil und aktiviert nichts global.
  const pilotAllowed = typeof w3PilotProfile === 'string' && w3PilotProfile !== w3Profile && !forbiddenW3Prefixes.some((prefix) => w3PilotProfile.startsWith(prefix))

  return Object.freeze({
    isAreaAudioAllowed: (areaId) => areaId !== W3_SPEAKING_AREA_ID || w3Allowed,
    profileForArea: (areaId) => (areaId === W3_SPEAKING_AREA_ID ? w3Profile : AUDIO_PROFILE),
    pilotProfileForArea: (areaId) => (areaId === W3_SPEAKING_AREA_ID && pilotAllowed ? w3PilotProfile : null),
    legacyProfile: AUDIO_PROFILE,
    w3Profile,
  })
}

export const defaultAudioPolicy = createAudioPolicy()
