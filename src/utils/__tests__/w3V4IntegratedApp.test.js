// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { getW3V4AudioAssignments } from '../w3AudioAssignment.js'
import { BUNDLED_W3_V4_ENTRY } from '../w3BundledContent.js'
import { W3_V4_FREEZE_SHA256 } from '../w3PackReference.js'

const PLAN_URL = new URL('../../../M2_HANDOFF/M2_AUDIO_PLAN.csv', import.meta.url)
const V4_URL = new URL('../../../private/w3/w3-easy-speaking-discussion.json', import.meta.url)

function parseCsv(text) {
  const records = []
  let record = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++ }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { record.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++
      record.push(field); records.push(record); record = []; field = ''
    } else field += char
  }
  if (field || record.length) records.push([...record, field])
  const [header, ...rows] = records.filter((row) => row.some(Boolean))
  return rows.map((row) => Object.fromEntries(header.map((key, index) => [key, row[index]])))
}

describe('integrierte W3-V4-App', () => {
  it('liefert die unveraenderten freigegebenen 250 Uebungen direkt aus dem App-Bundle', async () => {
    const bytes = await readFile(V4_URL)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(W3_V4_FREEZE_SHA256)
    expect(BUNDLED_W3_V4_ENTRY).toMatchObject({ bundled: true, fingerprint: W3_V4_FREEZE_SHA256 })
    expect(BUNDLED_W3_V4_ENTRY.library.libraryVersion).toBe(4)
    expect(BUNDLED_W3_V4_ENTRY.library.exercises).toHaveLength(250)
  })

  it('ordnet exakt alle 410 Plan-IDs und Dateinamen zu (160 Fragen, 250 Antworten)', async () => {
    const plan = parseCsv(await readFile(PLAN_URL, 'utf8'))
    const assignments = await getW3V4AudioAssignments(BUNDLED_W3_V4_ENTRY.library)
    const actual = assignments.flatMap(({ exerciseId, q, s }) => [
      ...(q ? [{ unitId: `${exerciseId}__q`, file: q }] : []),
      ...(s ? [{ unitId: `${exerciseId}__s`, file: s }] : []),
    ])
    const expected = plan.map((row) => ({ unitId: `${row.exercise_id}__${row.part}`, file: row.expected_filename }))
    expect(actual).toHaveLength(410)
    expect(actual.filter(({ unitId }) => unitId.endsWith('__q'))).toHaveLength(160)
    expect(actual.filter(({ unitId }) => unitId.endsWith('__s'))).toHaveLength(250)
    expect(new Set(actual.map(({ unitId }) => unitId)).size).toBe(410)
    expect(new Set(actual.map(({ file }) => file)).size).toBe(410)
    expect(actual.sort((a, b) => a.unitId.localeCompare(b.unitId))).toEqual(expected.sort((a, b) => a.unitId.localeCompare(b.unitId)))
  })
})
