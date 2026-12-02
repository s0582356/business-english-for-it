// Phase-A-Preflight fuer ein spaeter geliefertes W3-V4-Vollpaket.
//
// Dieses Modul aktiviert und importiert nichts. Es erzeugt aus den ORIGINALBYTES
// der eingefrorenen V4-Bibliothek die exakte 410er-Soll-Liste mit derselben
// Text-/Hashlogik wie die App. Manifestname und Manifest-SHA muessen separat aus
// einem freigegebenen Produktionslauf kommen; ein Hash aus dem zu pruefenden ZIP
// selbst ist kein Vertrauensanker.

import { getAudioFileNames } from './audioKeys.js'
import { getSpokenTexts } from './audioText.js'
import { sha256Hex } from './sha256.js'
import { speakingAudioItem } from './speakingLibrary.js'
import {
  STAGED_W3_V4_PACK_CONTRACT,
  W3_PILOT_PACK_REFERENCE,
} from './w3PackReference.js'
import { W3PackError, verifyW3Pack } from './w3PackValidation.js'

const HEX64 = /^[0-9a-f]{64}$/
const MANIFEST_NAME = /^w3-audio-manifest-[a-z0-9][a-z0-9._-]*\.json$/

const fail = (code, message, details = []) => { throw new W3PackError(code, message, details) }
const bytesOf = (value) => value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null

export async function deriveW3FullPackExpectedEntries(libraryBytes, contract = STAGED_W3_V4_PACK_CONTRACT) {
  const bytes = bytesOf(libraryBytes)
  if (!bytes || bytes.length === 0) fail('library-freeze', 'Die V4-Bibliothek fehlt oder liegt nicht als Originalbytes vor.')
  if ((await sha256Hex(bytes)) !== contract.freezeSha256) fail('library-freeze', 'Die V4-Bibliothek stimmt nicht mit dem eingefrorenen SHA-256 überein.')

  let library
  try {
    library = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    fail('library-schema', 'Die eingefrorene V4-Bibliothek ist kein gültiges JSON.')
  }
  if (!library || library.areaId !== 'w3-speaking' || !Array.isArray(library.exercises)) fail('library-schema', 'Die eingefrorene V4-Bibliothek hat nicht die erwartete W3-Struktur.')

  const ids = new Set()
  const entries = []
  for (const exercise of library.exercises) {
    if (!exercise || typeof exercise.id !== 'string' || ids.has(exercise.id)) fail('library-schema', `Fehlende oder doppelte Übungs-ID (${String(exercise?.id)}).`)
    ids.add(exercise.id)
    const audioItem = speakingAudioItem(exercise, library.areaId)
    const names = await getAudioFileNames(library.areaId, audioItem, contract.profile)
    const spokenTexts = getSpokenTexts(audioItem)
    for (const kind of ['q', 's']) {
      if (kind === 'q' && !contract.questionCategories.includes(exercise.category)) continue
      const file = names[kind]
      if (!file) fail('library-schema', `Für ${exercise.id}__${kind} kann kein App-Dateiname erzeugt werden.`)
      const spokenText = kind === 'q' ? spokenTexts.question : spokenTexts.solution
      if (typeof spokenText !== 'string' || spokenText === '') fail('library-schema', `Für ${exercise.id}__${kind} fehlt der abgeleitete Sprechtext.`)
      const textSha256 = await sha256Hex(new TextEncoder().encode(spokenText))
      entries.push(Object.freeze({ unitId: `${exercise.id}__${kind}`, kind, category: exercise.category, file, textSha256 }))
    }
  }

  const questions = entries.filter(({ kind }) => kind === 'q').length
  const answers = entries.filter(({ kind }) => kind === 's').length
  if (entries.length !== contract.total || questions !== contract.questions || answers !== contract.answers) {
    fail('library-schema', `Die App-Soll-Liste hat ${entries.length}/${questions}/${answers} statt ${contract.total}/${contract.questions}/${contract.answers} Einträgen/Fragen/Antworten.`)
  }
  if (new Set(entries.map(({ unitId }) => unitId)).size !== entries.length || new Set(entries.map(({ file }) => file)).size !== entries.length) {
    fail('library-schema', 'Die App-Soll-Liste enthält doppelte Einheiten oder Dateinamen.')
  }
  return Object.freeze(entries)
}

// Erzeugt die spaetere verifyW3Pack-Referenz nur aus getrennt gelieferten
// Vertrauensankern. Die Referenz wird bewusst NICHT in W3_TRUSTED_PACK_REFERENCES
// aufgenommen; Phase A kann daher kein Vollprofil aktivieren.
export async function createW3FullPackPreflightReference({
  libraryBytes,
  manifestName,
  manifestSha256,
  manifestMaxBytes = 256 * 1024,
  maxFileBytes = 5 * 1024 * 1024,
} = {}) {
  if (typeof manifestName !== 'string' || !MANIFEST_NAME.test(manifestName) || manifestName === W3_PILOT_PACK_REFERENCE.manifestName) {
    fail('reference-untrusted', 'Der separate Manifestname für das Vollpaket fehlt oder ist unzulässig.')
  }
  if (typeof manifestSha256 !== 'string' || !HEX64.test(manifestSha256)) fail('reference-untrusted', 'Der separat freigegebene Manifest-SHA-256 fehlt oder ist ungültig.')
  if (!Number.isSafeInteger(manifestMaxBytes) || manifestMaxBytes < 1 || !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1) fail('reference-untrusted', 'Die Größenlimits der Vollpaket-Referenz sind ungültig.')

  const expectedEntries = await deriveW3FullPackExpectedEntries(libraryBytes)
  return Object.freeze({
    ...STAGED_W3_V4_PACK_CONTRACT,
    state: 'preflight-only',
    manifestName,
    manifestSha256,
    manifestMaxBytes,
    maxFileBytes,
    expectedEntries,
    requiredUnits: Object.freeze([]),
  })
}

export async function preflightW3FullPack({ entries, reference, onProgress } = {}) {
  if (!reference || reference.state !== 'preflight-only' || reference.pilot === true || reference.profile !== STAGED_W3_V4_PACK_CONTRACT.profile || reference.total !== STAGED_W3_V4_PACK_CONTRACT.total) {
    fail('reference-untrusted', 'Es liegt keine getrennte Vollpaket-Preflight-Referenz vor.')
  }
  if (!Array.isArray(reference.expectedEntries) || reference.expectedEntries.length !== STAGED_W3_V4_PACK_CONTRACT.total) {
    fail('reference-untrusted', 'Die App-Soll-Liste der Vollpaket-Referenz fehlt oder ist unvollständig.')
  }
  return verifyW3Pack({ entries, reference, onProgress })
}
