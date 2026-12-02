// Gemeinsame, NEUTRALE Test-Helfer fuer Uebungseinheiten (kuenstliche Demo-Texte, keine echten Lerninhalte).
export function practiceData(overrides = {}) {
  return {
    type: 'businessEnglishPractice',
    schemaVersion: 1,
    libraryId: 'test-practice-v1',
    libraryVersion: 1,
    areaId: 'test-area',
    units: [
      {
        unitId: 'listen-1',
        kind: 'listening',
        lessonId: 'l1',
        title: 'Demo listening',
        instruction: 'Demo instruction: listen and answer.',
        source: 'Demo source',
        audioFile: 'demo-track.mp3',
        questions: [
          { questionId: 'q1', text: 'Demo question one?' },
          { questionId: 'q2', text: 'Demo question two?' },
          { questionId: 'q3', text: 'Demo question three?' },
        ],
        terms: ['demo term a', 'demo term b'],
      },
      {
        unitId: 'write-1',
        kind: 'writing',
        lessonId: 'l1',
        title: 'Demo writing',
        instruction: 'Demo task: write a short text.',
        source: 'Demo source',
        targetWords: 10,
        checklist: ['Demo check one', 'Demo check two'],
      },
    ],
    ...overrides,
  }
}

// Demo-Hoerverstehen mit (kuenstlicher) verifizierter Musterloesung.
export function practiceDataWithKey() {
  const data = practiceData()
  data.units[0].keySource = 'Demo key source'
  data.units[0].questions = data.units[0].questions.map((question, index) => ({ ...question, reference: `Demo reference ${index + 1}.` }))
  return data
}

export function withUnit(data, index, patch) {
  return { ...data, units: data.units.map((unit, position) => (position === index ? { ...unit, ...patch } : unit)) }
}

// --- Kuenstliche, STRUKTURELL gueltige MP3-Dateien (MPEG-1 Layer III, 128 kbit/s, 44,1 kHz: 417 Byte je Frame).
// Die Frame-Inhalte sind Nullbytes: Aufbau und Laengen stimmen, es ist aber kein hoerbares Audio.
export const FRAME_HEADER = [0xff, 0xfb, 0x90, 0x00]
export const FRAME_LENGTH = 417

export function mp3Frames(count = 12) {
  const bytes = new Uint8Array(count * FRAME_LENGTH)
  for (let index = 0; index < count; index++) bytes.set(FRAME_HEADER, index * FRAME_LENGTH)
  return bytes
}

// ID3v2.3-Tag mit \"payload\" Nutzbytes (synchsafe Groesse).
export function id3Tag(payload = 32, { version = 3, flags = 0 } = {}) {
  const bytes = new Uint8Array(10 + payload)
  bytes.set([0x49, 0x44, 0x33, version, 0, flags, (payload >> 21) & 0x7f, (payload >> 14) & 0x7f, (payload >> 7) & 0x7f, payload & 0x7f])
  return bytes
}

export function id3v1Tag() {
  const bytes = new Uint8Array(128)
  bytes.set([0x54, 0x41, 0x47])
  return bytes
}

export function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.length }
  return out
}

export function mp3File(parts, name = 'demo-track.mp3', type = 'audio/mpeg') {
  return new File([concatBytes(...parts)], name, { type })
}

// Gueltige Test-Aufnahme: ID3v2-Tag + 12 Frames (Standard).
export function fakeMp3(name = 'demo-track.mp3', { id3 = true, frames = 12, tail = null } = {}) {
  return mp3File([...(id3 ? [id3Tag()] : []), mp3Frames(frames), ...(tail === 'id3v1' ? [id3v1Tag()] : [])], name)
}

// Neutrale Demo-Musterantwort (kuenstliche Texte) fuer die aufklappbare Lern-Musterantwort.
export function demoModelAnswer(n, overrides = {}) {
  return {
    status: 'machine-transcript',
    en: `Demo model answer ${n} in English.`,
    de: `Demo-Musterantwort ${n} auf Deutsch.`,
    vocabulary: [{ term: `demo term ${n}a`, de: `Demo-Begriff ${n}a` }, { term: `demo term ${n}b`, de: `Demo-Begriff ${n}b` }],
    audioRange: { startSeconds: 10 * n, endSeconds: 10 * n + 7 },
    source: `Demo source ${n}`,
    uncertainties: [`Demo uncertainty ${n}`],
    ...overrides,
  }
}

// Demo-Hoerverstehen, dessen drei Fragen je eine Lern-Musterantwort haben (ohne verifizierten Schluessel).
export function practiceDataWithModelAnswers() {
  const data = practiceData()
  data.units[0].questions = data.units[0].questions.map((question, index) => ({ ...question, modelAnswer: demoModelAnswer(index + 1) }))
  return data
}
