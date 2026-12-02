// Verbindliche Pruefung des privaten W3-Audio-Pakets (Auftrag 155, Befund D-1). Reine Logik ohne ZIP-Bibliothek:
// Eintraege kommen als { name, size, read: async () => Uint8Array } (audioPack.js liefert sie aus dem ZIP).
//
// Reihenfolge (jede Stufe bricht vor der naechsten ab; es wird nichts aktiviert, solange nicht alles besteht):
//   1. genau EIN Referenzmanifest; Groesse begrenzt; SHA-256 == fest hinterlegter Wert (w3PackReference.js) - Vertrauensanker
//   2. Schema des Manifests (Profil, Freeze-SHA, Zaehler 410/160/250, eindeutige Namen/Einheiten, Namensschema, SHA-256-Format, Groessen)
//   3. Dateiliste des ZIP == Manifest: nichts fehlt, nichts Unerwartetes, keine Duplikate
//   4. Dateigroessen laut ZIP-Verzeichnis == Manifest (vor jedem Entpacken: schuetzt vor aufgeblaehten Eintraegen)
//   5. je Datei: gelesene Laenge, SHA-256 und MP3-Struktur
// reference.requiredUnits: festgelegte Einheiten (w3-bd-042 = Originalaufnahme A aus Auftrag 150, nicht die Fassung aus Auftrag 152) mit fester SHA-256.

import { sha256Hex } from './sha256.js'
import { validateMp3 } from './mp3Validate.js'
import { FILE_SEPARATOR, W3_FILE_PREFIX, W3_FULL_MANIFEST_SCHEMA } from './w3PackReference.js'

export class W3PackError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'W3PackError'
    this.code = code
    this.details = details
  }
}

const FILE_NAME = new RegExp(`^${W3_FILE_PREFIX}w3-(?:es|rp|bd|gd|sb)-\\d{3}${FILE_SEPARATOR}(q|s)${FILE_SEPARATOR}[0-9a-f]{8}\\.mp3$`)
const UNIT_ID = new RegExp(`^w3-(?:es|rp|bd|gd|sb)-\\d{3}${FILE_SEPARATOR}(q|s)$`)
const HEX64 = /^[0-9a-f]{64}$/

const sample = (names, count = 3) => (names.length > count ? `${names.slice(0, count).join(', ')} (+${names.length - count} weitere)` : names.join(', '))
const fail = (code, message, details) => { throw new W3PackError(code, message, details) }

// Dateiname gehoert nicht zu den ignorierten Metadaten (macOS/Dateimanager) - alles andere zaehlt als Paketinhalt.
export const isIgnorableMetadata = (path) => path.split('/').some((part) => part === '__MACOSX' || part.startsWith('.'))

export function parseManifest(bytes, reference) {
  let manifest
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    fail('manifest-schema', 'Das Referenzmanifest ist kein gültiges JSON.')
  }
  const bad = (reason) => fail('manifest-schema', `Das Referenzmanifest ist ungültig: ${reason}`)
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) bad('kein Objekt')
  if (manifest.schema !== (reference.schema ?? W3_FULL_MANIFEST_SCHEMA) || manifest.schemaVersion !== 1) bad('unbekanntes Schema')
  if (reference.pilot) {
    // Pilot: muss sich selbst als unvollstaendig ausweisen; ein vollstaendiges Manifest darf nie als Pilot durchgehen und umgekehrt.
    if (manifest.pilot !== true || manifest.complete !== false || manifest.expectedTotalFullProfile !== reference.expectedTotalFullProfile) bad('Pilotkennzeichnung fehlt oder ist unvollständig')
  } else if (manifest.pilot !== undefined || manifest.complete !== undefined) bad('Pilotkennzeichnung in einem vollständigen Profil')
  if (manifest.profile !== reference.profile) bad('anderes Audioprofil')
  if (manifest.freezeSha256 !== reference.freezeSha256) bad('gehört zu einer anderen Bibliotheksversion')
  if (!Array.isArray(manifest.entries) || manifest.entries.length !== reference.total) bad(`erwartet werden genau ${reference.total} Einträge`)
  const files = new Set()
  const units = new Set()
  let questions = 0
  let answers = 0
  for (const entry of manifest.entries) {
    if (!entry || typeof entry !== 'object') bad('Eintrag ohne Objekt')
    const kind = typeof entry.file === 'string' ? FILE_NAME.exec(entry.file)?.[1] : undefined
    if (!kind) bad(`Dateiname passt nicht zum Schema (${String(entry.file).slice(0, 60)})`)
    if (entry.kind !== kind || UNIT_ID.exec(String(entry.unitId))?.[1] !== kind) bad(`Art/Einheit passt nicht zu ${entry.file}`)
    if (!entry.file.startsWith(`${W3_FILE_PREFIX}${entry.unitId.split(FILE_SEPARATOR)[0]}${FILE_SEPARATOR}${kind}${FILE_SEPARATOR}`)) bad(`Dateiname passt nicht zur Einheit ${entry.unitId}`)
    if (typeof entry.sha256 !== 'string' || !HEX64.test(entry.sha256)) bad(`SHA-256 fehlt oder ist ungültig (${entry.file})`)
    if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > reference.maxFileBytes) bad(`unplausible Dateigröße (${entry.file})`)
    if (files.has(entry.file)) bad(`doppelter Dateiname (${entry.file})`)
    if (units.has(entry.unitId)) bad(`doppelte Einheit (${entry.unitId})`)
    files.add(entry.file)
    units.add(entry.unitId)
    if (kind === 'q') questions++
    else answers++
  }
  if (questions !== reference.questions || answers !== reference.answers) bad(`erwartet werden ${reference.questions} Fragen und ${reference.answers} Antworten`)
  // Vollpaket-Preflight: Ein freigegebenes Manifest muss nicht nur formal plausible
  // w3-Dateinamen enthalten, sondern exakt die aus Bibliothek + App-Hashlogik
  // abgeleiteten Einheiten und Dateinamen. Bestehende Alt-/Pilot-Referenzen bleiben
  // kompatibel; neue Vollreferenzen sollen expectedEntries mitbringen.
  if (reference.expectedEntries !== undefined) {
    if (!Array.isArray(reference.expectedEntries) || reference.expectedEntries.length !== reference.total) bad('Soll-Liste der App ist unvollständig')
    if (reference.expectedEntries.some((entry) => !entry || !['q', 's'].includes(entry.kind) || typeof entry.unitId !== 'string' || typeof entry.file !== 'string')) bad('Soll-Liste der App enthält ungültige Einträge')
    const expectedByUnit = new Map(reference.expectedEntries.map((entry) => [entry.unitId, entry]))
    const expectedFiles = new Set(reference.expectedEntries.map((entry) => entry.file))
    if (expectedByUnit.size !== reference.expectedEntries.length || expectedFiles.size !== reference.expectedEntries.length) bad('Soll-Liste der App enthält doppelte Einheiten oder Dateinamen')
    for (const entry of manifest.entries) {
      const expected = expectedByUnit.get(entry.unitId)
      if (!expected || expected.kind !== entry.kind || expected.file !== entry.file) bad(`Einheit/Dateiname weicht von der App-Soll-Liste ab (${entry.unitId})`)
    }
  }
  for (const required of reference.requiredUnits ?? []) {
    const found = manifest.entries.find((entry) => entry.unitId === required.unitId)
    if (!found || found.sha256 !== required.sha256) bad(`${required.unitId} ist nicht die freigegebene Originalaufnahme`)
  }
  return manifest
}

// entries: [{ name, size, read }] ALLE Dateieintraege des ZIP (ohne Verzeichnisse und ignorierte Metadaten); duplicates: doppelte Namen.
export async function verifyW3Pack({ entries, reference, onProgress = () => {} }) {
  const byName = new Map()
  const duplicates = []
  for (const entry of entries) {
    if (byName.has(entry.name)) duplicates.push(entry.name)
    byName.set(entry.name, entry)
  }
  if (duplicates.length > 0) fail('duplicate', `Das Paket enthält doppelte Einträge: ${sample(duplicates)}.`, duplicates)

  // 1. Vertrauensanker
  const manifestEntries = entries.filter((entry) => entry.name === reference.manifestName)
  if (manifestEntries.length !== 1) fail('manifest-missing', `Das Paket enthält kein Referenzmanifest (${reference.manifestName}); es kann nicht geprüft werden und wird nicht verwendet.`)
  const manifestEntry = manifestEntries[0]
  if (manifestEntry.size > reference.manifestMaxBytes) fail('manifest-untrusted', 'Das Referenzmanifest ist ungewöhnlich groß und wird abgelehnt.')
  const manifestBytes = await manifestEntry.read()
  if (manifestBytes.length > reference.manifestMaxBytes || (await sha256Hex(manifestBytes)) !== reference.manifestSha256) {
    fail('manifest-untrusted', 'Das Referenzmanifest stimmt nicht mit der in der App hinterlegten Prüfsumme überein (Paket verändert oder andere Version). Das Paket wird nicht verwendet.')
  }

  // 2. Schema
  const manifest = parseManifest(manifestBytes, reference)

  // 3. Dateiliste
  const expected = new Map(manifest.entries.map((entry) => [entry.file, entry]))
  const audioNames = entries.map((entry) => entry.name).filter((name) => name !== reference.manifestName)
  const missing = [...expected.keys()].filter((name) => !byName.has(name))
  const extra = audioNames.filter((name) => !expected.has(name))
  if (missing.length > 0) fail('incomplete', `Das Paket ist unvollständig: ${missing.length} von ${reference.total} Aufnahmen fehlen (${sample(missing)}).`, missing)
  if (extra.length > 0) fail('unexpected-files', `Das Paket enthält ${extra.length} unerwartete Datei(en): ${sample(extra)}.`, extra)

  // 4. Groessen laut Verzeichnis, bevor irgendeine Datei gelesen wird
  const wrongSize = manifest.entries.filter((entry) => byName.get(entry.file).size !== entry.bytes).map((entry) => entry.file)
  if (wrongSize.length > 0) fail('size-mismatch', `Die Dateigröße weicht vom Referenzmanifest ab: ${sample(wrongSize)}.`, wrongSize)

  // 5. Inhalt
  const tampered = []
  const notMp3 = []
  let done = 0
  for (const entry of manifest.entries) {
    const bytes = await byName.get(entry.file).read()
    if (bytes.length !== entry.bytes || (await sha256Hex(bytes)) !== entry.sha256) tampered.push(entry.file)
    else {
      const structure = await validateMp3(new Blob([bytes], { type: 'audio/mpeg' }))
      if (!structure.ok) notMp3.push(`${entry.file} (${structure.reason})`)
    }
    onProgress(++done, manifest.entries.length)
  }
  if (tampered.length > 0) fail('hash-mismatch', `${tampered.length} Aufnahme(n) sind verändert oder beschädigt (SHA-256 weicht ab): ${sample(tampered)}.`, tampered)
  if (notMp3.length > 0) fail('not-mp3', `${notMp3.length} Datei(en) haben keine gültige MP3-Struktur: ${sample(notMp3)}.`, notMp3)

  return Object.freeze({
    verified: true,
    profile: manifest.profile,
    freezeSha256: manifest.freezeSha256,
    manifestSha256: reference.manifestSha256,
    files: manifest.entries.length,
    questions: reference.questions,
    answers: reference.answers,
    ...(reference.pilot ? { pilot: true, complete: false, expectedTotal: reference.expectedTotalFullProfile } : {}),
  })
}
