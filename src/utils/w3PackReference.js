// Vertrauensanker fuer vollstaendige W3-Audiopakete. Ein Profil darf erst aktiviert werden,
// wenn sein Manifest-Hash und die Paketzaehler nach der Audiofreigabe hier hinterlegt wurden.
// Ein Manifest aus demselben ungeprueften ZIP ist allein niemals vertrauenswuerdig.

export const FILE_SEPARATOR = '_'.repeat(2)
export const W3_FILE_PREFIX = ['w3-speaking', ''].join(FILE_SEPARATOR)

export const ACTIVE_W3_AUDIO_PROFILE = 'pocket-anna-stuart-v1'
export const STAGED_W3_AUDIO_PROFILE = 'mixed-phonon-pocket-v2'
export const W3_V4_FREEZE_SHA256 = '28fc81e47148f3a345984b0280ea4c8f9438be38505511859477ef7f962cb7a0'
export const W3_FULL_MANIFEST_SCHEMA = 'businessEnglishW3AudioManifest'

// Maschinenpruefbarer M1-Vertrag fuer das spaetere vollstaendige V4-Paket. Er enthaelt nur bereits
// eingefrorene App-/Inhaltsdaten, aber absichtlich weder Manifestname noch Manifest-SHA: Diese beiden
// Vertrauensanker duerfen erst aus dem separat freigegebenen Produktionslauf uebernommen werden.
export const STAGED_W3_V4_PACK_CONTRACT = Object.freeze({
  schema: W3_FULL_MANIFEST_SCHEMA,
  schemaVersion: 1,
  profile: STAGED_W3_AUDIO_PROFILE,
  freezeSha256: W3_V4_FREEZE_SHA256,
  total: 410,
  questions: 160,
  answers: 250,
  questionCategories: Object.freeze(['easy_speaking', 'role_play', 'business_discussion']),
})

const pocketAnnaStuartV1 = Object.freeze({
  profile: ACTIVE_W3_AUDIO_PROFILE,
  state: 'active',
  freezeSha256: '9e7fb09236664884aef17b71831759de8bf17f20fd677f2f3f6e009b24825d23',
  manifestName: 'w3-audio-manifest-150.json',
  manifestSha256: '8f737baa2f0bde9b564b5d85d9c1397976d38e2d8171d3f76f83af9b123a17cb',
  manifestMaxBytes: 256 * 1024,
  total: 410,
  questions: 160,
  answers: 250,
  maxFileBytes: 5 * 1024 * 1024,
  requiredUnits: Object.freeze([
    Object.freeze({ unitId: 'w3-bd-042__s', sha256: '0dc67e9e14428412cf86e1419ff0bd7afe4c84ec64ec8178a8f6509fe36e2761' }),
  ]),
})

// Lokal importfreigegebenes Vollpaket. Der Manifest-Hash stammt aus dem separat geprueften
// Produktionslauf; die Profilaktivierung bleibt davon strikt getrennt. Das aktive Profil wird
// deshalb weiterhin ausschliesslich durch ACTIVE_W3_AUDIO_PROFILE bestimmt.
export const STAGED_MIXED_PHONON_POCKET_V2 = Object.freeze({
  ...STAGED_W3_V4_PACK_CONTRACT,
  state: 'import-approved',
  manifestName: 'w3-audio-manifest-v2.json',
  manifestSha256: '158e9074e5b89dc23b18bb796e2ea1ec56943097a59494d5acc1ce52e2ce4e21',
  manifestMaxBytes: 256 * 1024,
  maxFileBytes: 5 * 1024 * 1024,
  requiredUnits: Object.freeze([]),
  expectedQuestions: STAGED_W3_V4_PACK_CONTRACT.questions,
  expectedAnswers: STAGED_W3_V4_PACK_CONTRACT.answers,
  expectedTotal: STAGED_W3_V4_PACK_CONTRACT.total,
  trustedManifestAvailable: true,
})

// APP-LIVE-004: eng begrenzter, ausdruecklich gekennzeichneter LOKALER PILOT (20 von 410 Aufnahmen, AUDIO-177) fuer das noch nicht freigegebene Profil
// mixed-phonon-pocket-v2. Das ist KEIN vollstaendiges Profil: pilot:true, nur genau dieses eine Paket (Manifest-SHA fest hinterlegt, enthaelt alle 20 Datei-SHA-256),
// eigenes Manifestschema und eigener Manifestname. Der Pilot bleibt auch nach der lokalen
// Importfreigabe des Vollpakets eine getrennte, unvollstaendige Referenz.
export const PILOT_SCHEMA = 'businessEnglishW3AudioPilotManifest'
export const PILOT_EXPECTED_TOTAL = 410
const pilotMixedPhononPocketV2 = Object.freeze({
  profile: STAGED_W3_AUDIO_PROFILE,
  state: 'pilot',
  pilot: true,
  schema: PILOT_SCHEMA,
  freezeSha256: W3_V4_FREEZE_SHA256,
  manifestName: 'w3-audio-manifest-pilot-20-v2.json',
  manifestSha256: 'bfa5c4dd867e1cb487012c51bc871e520585cf5c4a72759ef14631aaed8d8dd4',
  manifestMaxBytes: 64 * 1024,
  total: 20,
  questions: 11,
  answers: 9,
  maxFileBytes: 5 * 1024 * 1024,
  expectedTotalFullProfile: PILOT_EXPECTED_TOTAL,
  requiredUnits: Object.freeze([]),
})

export const W3_TRUSTED_PACK_REFERENCES = Object.freeze([pocketAnnaStuartV1, STAGED_MIXED_PHONON_POCKET_V2]) // nur VOLLSTAENDIGE Profile
// Eigene Liste: ein Pilot kann nie versehentlich als vollstaendiges Profil in W3_TRUSTED_PACK_REFERENCES / W3_PACK_REFERENCE landen.
export const W3_TRUSTED_PILOT_REFERENCES = Object.freeze([pilotMixedPhononPocketV2])
export const W3_PILOT_PACK_REFERENCE = pilotMixedPhononPocketV2
export const W3_PACK_REFERENCE = pocketAnnaStuartV1

export function trustedReferenceForEntries(entryNames) {
  const names = new Set(entryNames)
  return [...W3_TRUSTED_PACK_REFERENCES, ...W3_TRUSTED_PILOT_REFERENCES].find((reference) => names.has(reference.manifestName)) ?? null
}

export function isW3ProfileActive(profile) {
  return profile === ACTIVE_W3_AUDIO_PROFILE
}
