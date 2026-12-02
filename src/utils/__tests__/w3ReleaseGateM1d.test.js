// @vitest-environment node
// M1d: Freigaben in diesem Test sind ausschliesslich fluechtige TEST-FIXTURES.
// Es wird kein Freigabedokument erzeugt, gespeichert, vertraut oder aktiviert.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  W3_RELEASE_APPROVAL_SCHEMA,
  W3_RELEASE_REGISTER_SCHEMA,
  preflightW3ReleasePackage,
  verifyM1cReuseBaseline,
  verifyW3ReleaseGate,
} from '../w3ReleaseGate.js'
import { concatBytes, id3Tag, mp3Frames } from './practiceTestHelpers.js'

const V4_URL = new URL('../../../private/READY_TO_IMPORT/w3-easy-speaking-discussion.json', import.meta.url)
const REUSE_URL = new URL('../../../M1C_HANDOFF/M1C_REUSE_VERIFIZIERT.csv', import.meta.url)
const PILOT_MANIFEST_URL = new URL('../../../pilot-audio-004/pilot-manifest-app.json', import.meta.url)
const PILOT_ZIP_URL = new URL('../../../pilot-audio-004/business-english-audio-w3-pilot20-mixed-phonon-pocket-v2.zip', import.meta.url)
const encoder = new TextEncoder()
const sha = (value) => createHash('sha256').update(value).digest('hex')
const jsonBytes = (value) => encoder.encode(`${JSON.stringify(value, null, 2)}\n`)

let libraryBytes
let reuseCsvBytes
let pilotManifest
let pilotManifestBytes
let pilotBytesByFile
let baseline

const provenanceSha = sha('M1d test-only provenance evidence')
const productionEvidenceSha = sha('M1d test-only production evidence')
const rightsEvidenceSha = sha('M1d test-only rights evidence')
const grantEvidenceSha = sha('M1d test-only voice rights evidence')
const evidenceArtifacts = [
  'M1d test-only provenance evidence',
  'M1d test-only production evidence',
  'M1d test-only rights evidence',
  'M1d test-only voice rights evidence',
].map((value) => ({ bytes: encoder.encode(value) }))

function fixtureVoice(voiceId = 'fixture_voice') {
  return {
    voiceId,
    provider: 'fixture-provider',
    model: 'fixture-model',
    modelVersion: 'fixture-v1',
    provenanceEvidenceSha256: provenanceSha,
  }
}

function createProductionFixture() {
  const pilotByUnit = new Map(pilotManifest.entries.map((entry) => [entry.unitId, entry]))
  const sourceArtifacts = []
  const entries = baseline.expected.map((expected) => {
    const reuse = baseline.byUnit.get(expected.unitId)
    const pilot = pilotByUnit.get(expected.unitId)
    if (reuse.status === 'bestaetigt') {
      sourceArtifacts.push({ file: reuse.sourceFile, bytes: pilotBytesByFile.get(reuse.sourceFile) })
      return {
        unitId: expected.unitId,
        kind: expected.kind,
        category: expected.category,
        targetFile: expected.file,
        textSha256: expected.textSha256,
        decision: 'reuse',
        voices: pilot.voices.map(fixtureVoice),
        source: {
          state: 'available-original',
          file: reuse.sourceFile,
          sha256: pilot.sha256,
          manifestSha256: sha(pilotManifestBytes),
          artifactId: 'pilot-audio-004',
        },
      }
    }
    return {
      unitId: expected.unitId,
      kind: expected.kind,
      category: expected.category,
      targetFile: expected.file,
      textSha256: expected.textSha256,
      decision: 'record',
      voices: [fixtureVoice()],
      source: { state: 'new-recording-required' },
    }
  })
  return {
    sourceArtifacts,
    register: {
      schema: W3_RELEASE_REGISTER_SCHEMA,
      schemaVersion: 1,
      stage: 'production',
      profile: 'mixed-phonon-pocket-v2',
      freezeSha256: '28fc81e47148f3a345984b0280ea4c8f9438be38505511859477ef7f962cb7a0',
      reuseBaselineSha256: baseline.sha256,
      entries,
    },
  }
}

function approvalFixture({ role, stage, subjectSha256, voices = [], approvedBy } = {}) {
  const approval = {
    schema: W3_RELEASE_APPROVAL_SCHEMA,
    schemaVersion: 1,
    stage,
    role,
    decision: 'approved',
    approvalId: `fixture-${stage}-${role}-001`,
    approvedBy,
    approvedAt: '2026-12-01T10:00:00Z',
    subjectSha256,
    profile: 'mixed-phonon-pocket-v2',
    freezeSha256: '28fc81e47148f3a345984b0280ea4c8f9438be38505511859477ef7f962cb7a0',
    evidenceSha256: role === 'production' ? productionEvidenceSha : rightsEvidenceSha,
  }
  if (role === 'rights') {
    const unique = new Map(voices.flatMap((entry) => entry.voices).map((voice) => [[voice.voiceId, voice.provider, voice.model, voice.modelVersion].join('|'), voice]))
    approval.voiceGrants = [...unique.values()].map(({ voiceId, provider, model, modelVersion }) => ({
      voiceId,
      provider,
      model,
      modelVersion,
      usageScope: 'series-and-publication',
      rightsEvidenceSha256: grantEvidenceSha,
    }))
  }
  return approval
}

function approvalsFor(register) {
  const registerBytes = jsonBytes(register)
  const subjectSha256 = sha(registerBytes)
  return {
    registerBytes,
    productionApprovalBytes: jsonBytes(approvalFixture({ role: 'production', stage: register.stage, subjectSha256, approvedBy: 'fixture-production-authority' })),
    rightsApprovalBytes: jsonBytes(approvalFixture({ role: 'rights', stage: register.stage, subjectSha256, voices: register.entries, approvedBy: 'fixture-rights-authority' })),
  }
}

beforeAll(async () => {
  ;[libraryBytes, reuseCsvBytes] = await Promise.all([readFile(V4_URL), readFile(REUSE_URL)])
  pilotManifestBytes = await readFile(PILOT_MANIFEST_URL)
  pilotManifest = JSON.parse(new TextDecoder().decode(pilotManifestBytes))
  evidenceArtifacts.push({ bytes: pilotManifestBytes })
  const zipReader = new ZipReader(new Uint8ArrayReader(new Uint8Array(await readFile(PILOT_ZIP_URL))))
  const zipEntries = await zipReader.getEntries()
  pilotBytesByFile = new Map()
  for (const entry of zipEntries) {
    if (!entry.directory && entry.filename.endsWith('.mp3')) pilotBytesByFile.set(entry.filename, await entry.getData(new Uint8ArrayWriter()))
  }
  await zipReader.close()
  baseline = await verifyM1cReuseBaseline({ libraryBytes, reuseCsvBytes })
})

describe('M1d: fail-closed Produktions- und Importfreigabe-Gates', () => {
  it('bindet die unveränderte M1c-CSV an alle 410 App-Ziele und 20/306/84 Statuswerte', async () => {
    expect(baseline.expected).toHaveLength(410)
    expect(baseline.byUnit.size).toBe(410)
    expect(baseline.counts).toEqual({ bestaetigt: 20, bedingt: 306, neu_noetig: 84 })
    expect(baseline.expected.every(({ textSha256 }) => /^[0-9a-f]{64}$/.test(textSha256))).toBe(true)
    const changedCsvBytes = new Uint8Array(reuseCsvBytes.length + 1)
    changedCsvBytes.set(reuseCsvBytes)
    changedCsvBytes[changedCsvBytes.length - 1] = 10
    await expect(verifyM1cReuseBaseline({ libraryBytes, reuseCsvBytes: changedCsvBytes })).rejects.toMatchObject({ code: 'reuse-csv' })
  })

  it('akzeptiert ein vollständig gebundenes TEST-Produktionsregister mit zwei getrennten Freigaben', async () => {
    const fixture = createProductionFixture()
    const approvals = approvalsFor(fixture.register)
    await expect(verifyW3ReleaseGate({
      stage: 'production',
      libraryBytes,
      reuseCsvBytes,
      sourceArtifacts: fixture.sourceArtifacts,
      evidenceArtifacts,
      ...approvals,
    })).resolves.toMatchObject({ ready: true, stage: 'production', entries: 410, reused: 20, recordings: 390 })
  })

  it('lehnt offene Entscheidungen, falsche Textbindung und nicht vorgelegte Originalbytes ab', async () => {
    const fixture = createProductionFixture()
    const open = structuredClone(fixture.register)
    open.entries.find((entry) => baseline.byUnit.get(entry.unitId).status === 'bedingt').decision = 'pending'
    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, ...approvalsFor(open) })).rejects.toMatchObject({ code: 'release-decision' })

    const wrongText = structuredClone(fixture.register)
    wrongText.entries[0].textSha256 = '0'.repeat(64)
    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, ...approvalsFor(wrongText) })).rejects.toMatchObject({ code: 'release-text-binding' })

    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts.slice(1), evidenceArtifacts, ...approvalsFor(fixture.register) })).rejects.toMatchObject({ code: 'release-source' })
  })

  it('erlaubt fuer technisch bestaetigte Kandidaten die sichere Neuaufnahme statt erzwungenem Reuse', async () => {
    const fixture = createProductionFixture()
    const anna = fixture.register.entries.find((entry) => entry.unitId === 'w3-es-007__q')
    const sourceIndex = fixture.sourceArtifacts.findIndex(({ file }) => file === anna.source.file)
    anna.decision = 'record'
    anna.source = { state: 'new-recording-required' }
    anna.voices = [fixtureVoice('rights-cleared-replacement')]
    fixture.sourceArtifacts.splice(sourceIndex, 1)
    await expect(verifyW3ReleaseGate({
      stage: 'production',
      libraryBytes,
      reuseCsvBytes,
      sourceArtifacts: fixture.sourceArtifacts,
      evidenceArtifacts,
      ...approvalsFor(fixture.register),
    })).resolves.toMatchObject({ ready: true, entries: 410, reused: 19, recordings: 391 })
  })

  it('lehnt ungenaue Stimmenbelege, unvollständige Rechteabdeckung und zusammengelegte Freigaben ab', async () => {
    const fixture = createProductionFixture()
    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, ...approvalsFor(fixture.register) })).rejects.toMatchObject({ code: 'release-evidence' })

    const badVoice = structuredClone(fixture.register)
    badVoice.entries[0].voices[0].modelVersion = 'TBD'
    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, ...approvalsFor(badVoice) })).rejects.toMatchObject({ code: 'release-schema' })

    const approvals = approvalsFor(fixture.register)
    const rights = JSON.parse(new TextDecoder().decode(approvals.rightsApprovalBytes))
    rights.voiceGrants.pop()
    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, ...approvals, rightsApprovalBytes: jsonBytes(rights) })).rejects.toMatchObject({ code: 'release-approval' })

    const sameAuthority = JSON.parse(new TextDecoder().decode(approvals.rightsApprovalBytes))
    sameAuthority.approvedBy = 'fixture-production-authority'
    await expect(verifyW3ReleaseGate({ stage: 'production', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, ...approvals, rightsApprovalBytes: jsonBytes(sameAuthority) })).rejects.toMatchObject({ code: 'release-approval' })
  })

  it('bindet beim Import alle Ausgaben an das finale Manifest und lehnt Abweichungen ab', async () => {
    const fixture = createProductionFixture()
    const audioByFile = new Map()
    const entries = fixture.register.entries.map((entry, index) => {
      const data = entry.decision === 'reuse'
        ? pilotBytesByFile.get(entry.source.file)
        : (() => { const tag = id3Tag(32); tag[10] = index & 0xff; tag[11] = index >> 8; return concatBytes(tag, mp3Frames(8)) })()
      audioByFile.set(entry.targetFile, data)
      return {
        ...entry,
        output: { kind: entry.kind, file: entry.targetFile, sha256: sha(data), bytes: data.length },
      }
    })
    const manifest = {
      schema: 'businessEnglishW3AudioManifest',
      schemaVersion: 1,
      profile: 'mixed-phonon-pocket-v2',
      freezeSha256: '28fc81e47148f3a345984b0280ea4c8f9438be38505511859477ef7f962cb7a0',
      entries: entries.map((entry) => ({ unitId: entry.unitId, ...entry.output })),
    }
    const manifestBytes = jsonBytes(manifest)
    const register = {
      ...fixture.register,
      stage: 'import',
      entries,
      package: { manifestName: 'w3-audio-manifest-m1d-test-only.json', manifestSha256: sha(manifestBytes) },
    }
    const approvals = approvalsFor(register)
    const packageEntries = [
      ...[...audioByFile].map(([name, data]) => ({ name, size: data.length, read: async () => data })),
      { name: register.package.manifestName, size: manifestBytes.length, read: async () => manifestBytes },
    ]
    await expect(preflightW3ReleasePackage({ entries: packageEntries, libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, manifestBytes, ...approvals })).resolves.toMatchObject({
      ready: true,
      stage: 'import',
      entries: 410,
      manifestName: 'w3-audio-manifest-m1d-test-only.json',
      pack: { verified: true, files: 410 },
    })

    const changedManifest = structuredClone(manifest)
    changedManifest.entries[0].sha256 = '0'.repeat(64)
    await expect(verifyW3ReleaseGate({ stage: 'import', libraryBytes, reuseCsvBytes, sourceArtifacts: fixture.sourceArtifacts, evidenceArtifacts, manifestBytes: jsonBytes(changedManifest), ...approvals })).rejects.toMatchObject({ code: 'release-manifest' })
  })
})
