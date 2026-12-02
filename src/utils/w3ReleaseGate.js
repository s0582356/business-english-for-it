// M1d: reiner Offline-Gate fuer spaetere Produktions- und Importfreigaben.
//
// Dieses Modul importiert, vertraut und aktiviert nichts. Es bindet eine 410er-
// Entscheidungsliste an die eingefrorene Bibliothek, die M1c-Reuse-Baseline,
// exakte Stimmen-/Modellbelege, Originaldateien bzw. explizite Neuaufnahme und
// zwei getrennte Freigabedokumente. Beim Import-Gate wird zusaetzlich das finale
// Manifest bytegenau an die freigegebenen Ausgabedateien gebunden.

import { sha256Hex } from './sha256.js'
import {
  createW3FullPackPreflightReference,
  deriveW3FullPackExpectedEntries,
  preflightW3FullPack,
} from './w3FullPackPreflight.js'
import { STAGED_W3_V4_PACK_CONTRACT } from './w3PackReference.js'
import { W3PackError } from './w3PackValidation.js'

export const W3_RELEASE_REGISTER_SCHEMA = 'businessEnglishW3AudioReleaseRegister'
export const W3_RELEASE_APPROVAL_SCHEMA = 'businessEnglishW3AudioReleaseApproval'
export const W3_RELEASE_REGISTER_VERSION = 1
export const M1C_REUSE_BASELINE_SHA256 = 'eddf71a32ed682b287285b15e61913738a9110a6072460b89989050532438da1'

const EXPECTED_CSV_HEADER = Object.freeze([
  'unitId',
  'kind',
  'category',
  'dateiquelle',
  'hash_text_status',
  'stimmentreue',
  'status',
  'grund_beleg',
])
const HEX64 = /^[0-9a-f]{64}$/
const SAFE_ID = /^[a-z0-9][a-z0-9._:/+-]{1,159}$/i
const MANIFEST_NAME = /^w3-audio-manifest-[a-z0-9][a-z0-9._-]*\.json$/
const SOURCE_FILE = /w3-speaking__w3-(?:es|rp|bd|gd|sb)-\d{3}__(?:q|s)__[0-9a-f]{8}\.mp3/
const PLACEHOLDER = /(?:^|[-_ /])(unknown|unbekannt|offen|tbd|todo|n\/a|placeholder)(?:$|[-_ /])/i
const STATUSES = new Set(['bestaetigt', 'bedingt', 'neu_noetig'])
const STAGES = new Set(['production', 'import'])

const fail = (code, message, details = []) => { throw new W3PackError(code, message, details) }
const bytesOf = (value) => value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null

function requireBytes(value, label) {
  const bytes = bytesOf(value)
  if (!bytes || bytes.length === 0) fail('release-input', `${label} fehlt oder liegt nicht als Originalbytes vor.`)
  return bytes
}

function decodeUtf8(bytes, label) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(requireBytes(bytes, label))
  } catch (error) {
    if (error instanceof W3PackError) throw error
    fail('release-input', `${label} ist kein gültiges UTF-8.`)
  }
}

function parseJsonBytes(bytes, label) {
  try {
    return JSON.parse(decodeUtf8(bytes, label))
  } catch (error) {
    if (error instanceof W3PackError) throw error
    fail('release-schema', `${label} ist kein gültiges JSON.`)
  }
}

function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  let closedQuote = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index++
        } else {
          quoted = false
          closedQuote = true
        }
      } else {
        field += char
      }
      continue
    }
    if (closedQuote && ![',', '\r', '\n'].includes(char)) fail('reuse-csv', 'Die M1c-Reuse-CSV enthält Zeichen hinter einem geschlossenen Anführungszeichen.')
    if (char === '"') {
      if (field !== '' || closedQuote) fail('reuse-csv', 'Die M1c-Reuse-CSV enthält ein unzulässiges Anführungszeichen.')
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
      closedQuote = false
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      closedQuote = false
    } else {
      field += char
    }
  }
  if (quoted) fail('reuse-csv', 'Die M1c-Reuse-CSV endet in einem offenen Anführungsfeld.')
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((values) => !(values.length === 1 && values[0] === ''))
}

function requirePlainObject(value, label, code = 'release-schema') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(code, `${label} muss ein Objekt sein.`)
  return value
}

function requireExactKeys(value, keys, label, optional = []) {
  const allowed = new Set([...keys, ...optional])
  const actual = Object.keys(value)
  const missing = keys.filter((key) => !Object.hasOwn(value, key))
  const extra = actual.filter((key) => !allowed.has(key))
  if (missing.length || extra.length) fail('release-schema', `${label} hat fehlende oder unerwartete Felder.`, [...missing.map((key) => `fehlt:${key}`), ...extra.map((key) => `unerwartet:${key}`)])
}

function requireId(value, label) {
  if (typeof value !== 'string' || !SAFE_ID.test(value) || PLACEHOLDER.test(value)) fail('release-schema', `${label} fehlt, ist unzulässig oder ein Platzhalter.`)
  return value
}

function requireHex(value, label) {
  if (typeof value !== 'string' || !HEX64.test(value)) fail('release-schema', `${label} muss ein kleingeschriebener SHA-256 sein.`)
  return value
}

function requireIsoDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || Number.isNaN(Date.parse(value))) fail('release-approval', `${label} ist kein eindeutiger UTC-Zeitstempel.`)
  return value
}

const voiceKey = (voice) => [voice.voiceId, voice.provider, voice.model, voice.modelVersion].join('|')

export async function verifyM1cReuseBaseline({ libraryBytes, reuseCsvBytes } = {}) {
  const expected = await deriveW3FullPackExpectedEntries(requireBytes(libraryBytes, 'Die V4-Bibliothek'))
  const csvBytes = requireBytes(reuseCsvBytes, 'Die M1c-Reuse-CSV')
  const parsed = parseCsv(decodeUtf8(csvBytes, 'Die M1c-Reuse-CSV'))
  if (parsed.length === 0 || parsed[0].length !== EXPECTED_CSV_HEADER.length || parsed[0].some((value, index) => value !== EXPECTED_CSV_HEADER[index])) {
    fail('reuse-csv', 'Die M1c-Reuse-CSV hat nicht den erwarteten unveränderten Spaltenvertrag.')
  }
  const data = parsed.slice(1)
  if (data.length !== expected.length) fail('reuse-csv', `Die M1c-Reuse-CSV hat ${data.length} statt ${expected.length} Datenzeilen.`)
  if (data.some((row) => row.length !== EXPECTED_CSV_HEADER.length)) fail('reuse-csv', 'Die M1c-Reuse-CSV enthält eine Zeile mit falscher Spaltenzahl.')

  const expectedByUnit = new Map(expected.map((entry) => [entry.unitId, entry]))
  const rows = data.map((values) => Object.fromEntries(EXPECTED_CSV_HEADER.map((key, index) => [key, values[index]])))
  const byUnit = new Map()
  for (const row of rows) {
    const target = expectedByUnit.get(row.unitId)
    if (!target || byUnit.has(row.unitId)) fail('reuse-csv', `Die M1c-Reuse-CSV enthält eine unbekannte oder doppelte Einheit (${row.unitId}).`)
    if (row.kind !== target.kind || row.category !== target.category || !STATUSES.has(row.status)) fail('reuse-csv', `Art, Kategorie oder Status von ${row.unitId} ist ungültig.`)
    const sourceFile = row.dateiquelle.match(SOURCE_FILE)?.[0] ?? null
    if (row.status === 'bestaetigt' && sourceFile === null) fail('reuse-csv', `Für die bestätigte Einheit ${row.unitId} fehlt die Quelldatei.`)
    byUnit.set(row.unitId, Object.freeze({ ...row, sourceFile }))
  }
  if (byUnit.size !== expected.length) fail('reuse-csv', 'Die M1c-Reuse-CSV deckt die App-Soll-Liste nicht vollständig ab.')

  const csvSha256 = await sha256Hex(csvBytes)
  if (csvSha256 !== M1C_REUSE_BASELINE_SHA256) fail('reuse-csv', 'Die M1c-Reuse-CSV stimmt nicht mit dem festgelegten Phase-B-Original ueberein.')
  const counts = Object.freeze(Object.fromEntries([...STATUSES].map((status) => [status, rows.filter((row) => row.status === status).length])))
  if (counts.bestaetigt !== 20 || counts.bedingt !== 306 || counts.neu_noetig !== 84) fail('reuse-csv', 'Die M1c-Reuse-Statuszahlen weichen von 20/306/84 ab.')
  return Object.freeze({ expected, byUnit, counts, sha256: csvSha256 })
}

function verifyVoice(raw, unitId, evidenceHashes) {
  const voice = requirePlainObject(raw, `Stimmbeleg von ${unitId}`)
  requireExactKeys(voice, ['voiceId', 'provider', 'model', 'modelVersion', 'provenanceEvidenceSha256'], `Stimmbeleg von ${unitId}`)
  for (const field of ['voiceId', 'provider', 'model', 'modelVersion']) requireId(voice[field], `${unitId}.${field}`)
  requireHex(voice.provenanceEvidenceSha256, `${unitId}.provenanceEvidenceSha256`)
  if (!evidenceHashes.has(voice.provenanceEvidenceSha256)) fail('release-evidence', `${unitId}: Der Herkunftsbeleg der Stimme wurde nicht als Originalbytes vorgelegt.`)
  return voice
}

function verifySource(raw, decision, baseline, unitId, sourceByFile, evidenceHashes) {
  const source = requirePlainObject(raw, `Quelle von ${unitId}`)
  if (decision === 'reuse') {
    requireExactKeys(source, ['state', 'file', 'sha256', 'manifestSha256', 'artifactId'], `Quelle von ${unitId}`)
    if (source.state !== 'available-original') fail('release-source', `${unitId}: Wiederverwendung braucht den Zustand available-original.`)
    if (source.file !== baseline.sourceFile) fail('release-source', `${unitId}: Die Originaldatei weicht von der M1c-Quelle ab.`)
    requireHex(source.sha256, `${unitId}.source.sha256`)
    requireHex(source.manifestSha256, `${unitId}.source.manifestSha256`)
    requireId(source.artifactId, `${unitId}.source.artifactId`)
    if (sourceByFile.get(source.file) !== source.sha256) fail('release-source', `${unitId}: Die deklarierte Originaldatei mit passendem SHA-256 wurde nicht separat vorgelegt.`)
    if (!evidenceHashes.has(source.manifestSha256)) fail('release-evidence', `${unitId}: Das Herkunftsmanifest wurde nicht als Originalbytes vorgelegt.`)
  } else {
    requireExactKeys(source, ['state'], `Quelle von ${unitId}`)
    if (source.state !== 'new-recording-required') fail('release-source', `${unitId}: Eine Neuaufnahme muss explizit als new-recording-required markiert sein.`)
  }
  return source
}

function verifyApproval(rawBytes, role, stage, subjectSha256, expectedVoiceKeys, evidenceHashes) {
  const bytes = requireBytes(rawBytes, `Die ${role}-Freigabe`)
  const approval = requirePlainObject(parseJsonBytes(bytes, `Die ${role}-Freigabe`), `Die ${role}-Freigabe`, 'release-approval')
  const keys = ['schema', 'schemaVersion', 'stage', 'role', 'decision', 'approvalId', 'approvedBy', 'approvedAt', 'subjectSha256', 'profile', 'freezeSha256', 'evidenceSha256']
  requireExactKeys(approval, role === 'rights' ? [...keys, 'voiceGrants'] : keys, `Die ${role}-Freigabe`)
  if (approval.schema !== W3_RELEASE_APPROVAL_SCHEMA || approval.schemaVersion !== W3_RELEASE_REGISTER_VERSION || approval.stage !== stage || approval.role !== role || approval.decision !== 'approved') {
    fail('release-approval', `Die ${role}-Freigabe hat nicht Schema, Stufe, Rolle und Entscheidung approved.`)
  }
  requireId(approval.approvalId, `${role}.approvalId`)
  requireId(approval.approvedBy, `${role}.approvedBy`)
  requireIsoDate(approval.approvedAt, `${role}.approvedAt`)
  if (approval.subjectSha256 !== subjectSha256 || approval.profile !== STAGED_W3_V4_PACK_CONTRACT.profile || approval.freezeSha256 !== STAGED_W3_V4_PACK_CONTRACT.freezeSha256) {
    fail('release-approval', `Die ${role}-Freigabe ist nicht an exakt diesen Registerstand, das Profil und den Freeze gebunden.`)
  }
  requireHex(approval.evidenceSha256, `${role}.evidenceSha256`)
  if (!evidenceHashes.has(approval.evidenceSha256)) fail('release-evidence', `Der zugrunde liegende ${role}-Freigabebeleg wurde nicht als Originalbytes vorgelegt.`)
  if (role === 'rights') {
    if (!Array.isArray(approval.voiceGrants)) fail('release-approval', 'Die Rechtefreigabe enthält keine Stimmrechtebelege.')
    const grants = new Map()
    for (const raw of approval.voiceGrants) {
      const grant = requirePlainObject(raw, 'Stimmrechtebeleg', 'release-approval')
      requireExactKeys(grant, ['voiceId', 'provider', 'model', 'modelVersion', 'usageScope', 'rightsEvidenceSha256'], 'Stimmrechtebeleg')
      for (const field of ['voiceId', 'provider', 'model', 'modelVersion']) requireId(grant[field], `rights.voiceGrants.${field}`)
      if (grant.usageScope !== 'series-and-publication') fail('release-approval', `Der Rechteumfang für ${grant.voiceId} ist nicht series-and-publication.`)
      requireHex(grant.rightsEvidenceSha256, `Rechtenachweis für ${grant.voiceId}`)
      if (!evidenceHashes.has(grant.rightsEvidenceSha256)) fail('release-evidence', `Der Rechtenachweis für ${grant.voiceId} wurde nicht als Originalbytes vorgelegt.`)
      const key = voiceKey(grant)
      if (grants.has(key)) fail('release-approval', `Doppelter Stimmrechtebeleg (${key}).`)
      grants.set(key, grant)
    }
    const missing = [...expectedVoiceKeys].filter((key) => !grants.has(key))
    const extra = [...grants.keys()].filter((key) => !expectedVoiceKeys.has(key))
    if (missing.length || extra.length) fail('release-approval', 'Die Rechtefreigabe deckt nicht exakt alle gewählten Stimmen/Modelle ab.', [...missing.map((key) => `fehlt:${key}`), ...extra.map((key) => `unerwartet:${key}`)])
  }
  return { approval, sha256Promise: sha256Hex(bytes) }
}

function verifyManifestBinding(manifestBytes, register) {
  const manifest = requirePlainObject(parseJsonBytes(manifestBytes, 'Das finale Manifest'), 'Das finale Manifest')
  if (manifest.schema !== STAGED_W3_V4_PACK_CONTRACT.schema || manifest.schemaVersion !== 1 || manifest.profile !== STAGED_W3_V4_PACK_CONTRACT.profile || manifest.freezeSha256 !== STAGED_W3_V4_PACK_CONTRACT.freezeSha256 || !Array.isArray(manifest.entries)) {
    fail('release-manifest', 'Das finale Manifest passt nicht zu Schema, Profil oder Freeze des Registers.')
  }
  const outputs = new Map(register.entries.map((entry) => [entry.unitId, entry.output]))
  if (manifest.entries.length !== outputs.size) fail('release-manifest', 'Das finale Manifest hat nicht genau 410 freigegebene Ausgaben.')
  const seen = new Set()
  for (const entry of manifest.entries) {
    const output = outputs.get(entry?.unitId)
    if (!output || seen.has(entry.unitId) || entry.kind !== output.kind || entry.file !== output.file || entry.sha256 !== output.sha256 || entry.bytes !== output.bytes) {
      fail('release-manifest', `Das finale Manifest weicht bei ${String(entry?.unitId)} vom freigegebenen Register ab.`)
    }
    seen.add(entry.unitId)
  }
}

export async function verifyW3ReleaseGate({
  stage,
  libraryBytes,
  reuseCsvBytes,
  registerBytes,
  productionApprovalBytes,
  rightsApprovalBytes,
  sourceArtifacts = [],
  evidenceArtifacts = [],
  manifestBytes,
} = {}) {
  if (!STAGES.has(stage)) fail('release-schema', 'Die Gate-Stufe muss production oder import sein.')
  const baseline = await verifyM1cReuseBaseline({ libraryBytes, reuseCsvBytes })
  const rawRegisterBytes = requireBytes(registerBytes, 'Das Freigaberegister')
  const register = requirePlainObject(parseJsonBytes(rawRegisterBytes, 'Das Freigaberegister'), 'Das Freigaberegister')
  const registerKeys = ['schema', 'schemaVersion', 'stage', 'profile', 'freezeSha256', 'reuseBaselineSha256', 'entries']
  requireExactKeys(register, stage === 'import' ? [...registerKeys, 'package'] : registerKeys, 'Das Freigaberegister')
  if (register.schema !== W3_RELEASE_REGISTER_SCHEMA || register.schemaVersion !== W3_RELEASE_REGISTER_VERSION || register.stage !== stage || register.profile !== STAGED_W3_V4_PACK_CONTRACT.profile || register.freezeSha256 !== STAGED_W3_V4_PACK_CONTRACT.freezeSha256 || register.reuseBaselineSha256 !== baseline.sha256) {
    fail('release-schema', 'Das Freigaberegister ist nicht an Schema, Stufe, Profil, Freeze und exakte M1c-Baseline gebunden.')
  }
  if (!Array.isArray(register.entries) || register.entries.length !== baseline.expected.length) fail('release-schema', 'Das Freigaberegister muss genau 410 Einträge enthalten.')

  const sourceByFile = new Map()
  if (!Array.isArray(sourceArtifacts)) fail('release-source', 'Die separat vorgelegten Originaldateien sind keine Liste.')
  for (const artifact of sourceArtifacts) {
    const artifactBytes = bytesOf(artifact?.bytes)
    if (!artifact || typeof artifact.file !== 'string' || !artifactBytes || artifactBytes.length === 0 || sourceByFile.has(artifact.file)) fail('release-source', 'Die Originaldateiliste enthält einen ungültigen, leeren oder doppelten Eintrag.')
    sourceByFile.set(artifact.file, await sha256Hex(artifactBytes))
  }
  if (!Array.isArray(evidenceArtifacts)) fail('release-evidence', 'Die separat vorgelegten Belegdateien sind keine Liste.')
  const evidenceHashes = new Set()
  for (const artifact of evidenceArtifacts) {
    const artifactBytes = bytesOf(artifact?.bytes)
    if (!artifactBytes || artifactBytes.length === 0) fail('release-evidence', 'Die Belegdateiliste enthält einen ungültigen oder leeren Eintrag.')
    evidenceHashes.add(await sha256Hex(artifactBytes))
  }

  const expectedByUnit = new Map(baseline.expected.map((entry) => [entry.unitId, entry]))
  const seen = new Set()
  const usedSourceFiles = new Set()
  const selectedVoices = new Set()
  let reused = 0
  let recordings = 0
  for (const raw of register.entries) {
    const entry = requirePlainObject(raw, 'Registereintrag')
    const required = ['unitId', 'kind', 'category', 'targetFile', 'textSha256', 'decision', 'voices', 'source']
    requireExactKeys(entry, stage === 'import' ? [...required, 'output'] : required, `Registereintrag ${String(entry.unitId)}`)
    const expected = expectedByUnit.get(entry.unitId)
    if (!expected || seen.has(entry.unitId)) fail('release-schema', `Unbekannte oder doppelte Registereinheit (${String(entry.unitId)}).`)
    seen.add(entry.unitId)
    if (entry.kind !== expected.kind || entry.category !== expected.category || entry.targetFile !== expected.file || entry.textSha256 !== expected.textSha256) fail('release-text-binding', `${entry.unitId} weicht von Art, Kategorie, App-Dateiname oder Sprechtext-SHA ab.`)
    const baselineRow = baseline.byUnit.get(entry.unitId)
    // Ein technisch bestaetigter Kandidat darf wegen fehlender Rechte oder einer
    // spaeteren Stimmenentscheidung sicher auf Neuaufnahme umgestellt werden.
    // Nur "neu_noetig" darf niemals zu Reuse hochgestuft werden.
    if (!['reuse', 'record'].includes(entry.decision) || (baselineRow.status === 'neu_noetig' && entry.decision !== 'record')) {
      fail('release-decision', `${entry.unitId}: Die Entscheidung widerspricht der M1c-Baseline oder fehlt.`)
    }
    if (!Array.isArray(entry.voices) || entry.voices.length < 1) fail('release-voice', `${entry.unitId}: Es fehlt die konkrete Stimmenwahl.`)
    const localVoices = new Set()
    for (const rawVoice of entry.voices) {
      const voice = verifyVoice(rawVoice, entry.unitId, evidenceHashes)
      const key = voiceKey(voice)
      if (localVoices.has(key)) fail('release-voice', `${entry.unitId}: Eine Stimme ist doppelt eingetragen.`)
      localVoices.add(key)
      selectedVoices.add(key)
    }
    verifySource(entry.source, entry.decision, baselineRow, entry.unitId, sourceByFile, evidenceHashes)
    if (entry.decision === 'reuse') usedSourceFiles.add(entry.source.file)
    if (entry.decision === 'reuse') reused++
    else recordings++

    if (stage === 'import') {
      const output = requirePlainObject(entry.output, `Ausgabe von ${entry.unitId}`)
      requireExactKeys(output, ['kind', 'file', 'sha256', 'bytes'], `Ausgabe von ${entry.unitId}`)
      if (output.kind !== expected.kind || output.file !== expected.file) fail('release-output', `${entry.unitId}: Ausgabedatei oder Art weicht vom App-Ziel ab.`)
      requireHex(output.sha256, `${entry.unitId}.output.sha256`)
      if (!Number.isSafeInteger(output.bytes) || output.bytes < 1) fail('release-output', `${entry.unitId}: Die Ausgabegröße ist ungültig.`)
      if (entry.decision === 'reuse' && output.sha256 !== entry.source.sha256) fail('release-output', `${entry.unitId}: Als byteidentisch wiederverwendete Ausgabe hat nicht den Original-SHA.`)
    }
  }
  if (seen.size !== baseline.expected.length) fail('release-schema', 'Das Freigaberegister deckt die Soll-Liste nicht vollständig ab.')
  const unexpectedSources = [...sourceByFile.keys()].filter((file) => !usedSourceFiles.has(file))
  if (unexpectedSources.length > 0) fail('release-source', 'Die Originaldateiliste enthaelt nicht verwendete Dateien.', unexpectedSources)

  if (stage === 'import') {
    const pkg = requirePlainObject(register.package, 'Paketbindung')
    requireExactKeys(pkg, ['manifestName', 'manifestSha256'], 'Paketbindung')
    if (typeof pkg.manifestName !== 'string' || !MANIFEST_NAME.test(pkg.manifestName)) fail('release-manifest', 'Der finale Manifestname ist unzulässig.')
    requireHex(pkg.manifestSha256, 'package.manifestSha256')
    const finalManifestBytes = requireBytes(manifestBytes, 'Das finale Manifest')
    if ((await sha256Hex(finalManifestBytes)) !== pkg.manifestSha256) fail('release-manifest', 'Der Manifest-SHA im Register stimmt nicht mit den separat vorgelegten Bytes überein.')
    verifyManifestBinding(finalManifestBytes, register)
  } else if (manifestBytes !== undefined) {
    fail('release-manifest', 'Ein Produktions-Gate darf noch kein finales Importmanifest vortäuschen.')
  }

  const registerSha256 = await sha256Hex(rawRegisterBytes)
  const production = verifyApproval(productionApprovalBytes, 'production', stage, registerSha256, selectedVoices, evidenceHashes)
  const rights = verifyApproval(rightsApprovalBytes, 'rights', stage, registerSha256, selectedVoices, evidenceHashes)
  const [productionSha256, rightsSha256] = await Promise.all([production.sha256Promise, rights.sha256Promise])
  if (production.approval.approvalId === rights.approval.approvalId || production.approval.approvedBy === rights.approval.approvedBy || productionSha256 === rightsSha256 || production.approval.evidenceSha256 === rights.approval.evidenceSha256) {
    fail('release-approval', 'Produktions- und Rechtefreigabe sind nicht echt getrennt (ID, Freigebende und Beleg müssen verschieden sein).')
  }

  return Object.freeze({
    ready: true,
    stage,
    profile: register.profile,
    freezeSha256: register.freezeSha256,
    reuseBaselineSha256: baseline.sha256,
    registerSha256,
    entries: register.entries.length,
    reused,
    recordings,
    voices: selectedVoices.size,
    productionApprovalSha256: productionSha256,
    rightsApprovalSha256: rightsSha256,
    ...(stage === 'import' ? { manifestName: register.package.manifestName, manifestSha256: register.package.manifestSha256 } : {}),
  })
}

// Ein einziger fail-closed Einstieg fuer die spaetere Importfreigabe: Erst
// Entscheidungs-/Stimmen-/Rechte-/Produktionsbelege, dann derselbe byteweise
// 410er-Paket-Preflight wie in M1c. Ein Teil-PASS wird nie zurueckgegeben.
export async function preflightW3ReleasePackage({ entries, onProgress, ...releaseInputs } = {}) {
  const release = await verifyW3ReleaseGate({ ...releaseInputs, stage: 'import' })
  const reference = await createW3FullPackPreflightReference({
    libraryBytes: releaseInputs.libraryBytes,
    manifestName: release.manifestName,
    manifestSha256: release.manifestSha256,
  })
  const pack = await preflightW3FullPack({ entries, reference, onProgress })
  return Object.freeze({ ...release, pack })
}
