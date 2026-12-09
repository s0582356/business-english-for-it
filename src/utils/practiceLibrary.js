// Private Uebungseinheiten (Hoerverstehen mit offenen Antworten, kurze Schreibuebung):
// eigenes Dateiformat ("businessEnglishPractice"), getrennt von Quiz-Bibliothek, Lerncoach und Figuren.
// Die Datei enthaelt ausschliesslich Daten (Texte und Zahlen); nichts wird ausgefuehrt.
//
// Ohne verifizierte Musterloesung gibt es keine Bewertung: Eine Frage hat nur dann eine Musterloesung ("reference"),
// wenn die Einheit zugleich die Herkunft des Loesungsschluessels nennt ("keySource"). Fehlt beides, ist die Einheit
// eine Uebung ohne verifizierten Loesungsschluessel und wird in der Oberflaeche auch so gekennzeichnet.
//
// Zusaetzlich kann eine Frage eine freiwillig aufklappbare Lern-Musterantwort ("modelAnswer") tragen: englische Antwort,
// deutsche Uebersetzung, Vokabeln, Audio-Zeitbereich, Herkunft und Unsicherheiten. Sie ist KEIN Loesungsschluessel und
// loest keine Bewertung aus; "status" benennt ehrlich, worauf sie beruht ("machine-transcript" = maschinelle
// Transkription, nicht offiziell geprueft; "verified" = vom Nutzer/der Lehrkraft bestaetigt). Das Feld ist optional,
// aeltere Dateien ohne "modelAnswer" bleiben unveraendert gueltig.
//
// Die Einheiten werden ueber areaId + lessonId an eine vorhandene Lektion der Quiz-Bibliothek gehaengt. Die Quiz-
// Bibliothek, Aufgaben-IDs und der Lernfortschritt bleiben dabei unberuehrt (Antworten werden nicht gespeichert).

import { sha256HexSync } from './sha256.js'

export const PRACTICE_LIBRARY_TYPE = 'businessEnglishPractice'
export const PRACTICE_KINDS = ['listening', 'writing']
export const MODEL_ANSWER_STATUSES = ['machine-transcript', 'verified']

const SUPPORTED_SCHEMA_VERSIONS = [1]

export const PRACTICE_LIMITS = Object.freeze({
  fileBytes: 256 * 1024,
  units: 20,
  questions: 30,
  terms: 20,
  checklist: 10,
  idLength: 120,
  titleLength: 160,
  fileNameLength: 200,
  textLength: 800,
  referenceLength: 1500,
  modelAnswerLength: 1500,
  vocabulary: 14,
  vocabularyTermLength: 100,
  vocabularyGlossLength: 200,
  uncertainties: 10,
  uncertaintyLength: 500,
  maxAudioSeconds: 36000,
  minTargetWords: 10,
  maxTargetWords: 500,
})

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

function fail(message) {
  throw new Error(message)
}

function requireText(value, label, field, maxLength) {
  if (!isNonEmptyString(value)) fail(`${label}: "${field}" fehlt oder ist ungültig.`)
  if (value.length > maxLength) fail(`${label}: "${field}" ist zu lang (höchstens ${maxLength} Zeichen).`)
  return value.trim()
}

function textList(value, label, field, min, max, maxLength) {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(`${label}: "${field}" muss ${min} bis ${max} Einträge enthalten.`)
  return value.map((entry) => requireText(entry, label, field, maxLength))
}

export function isPracticeLibraryData(data) {
  return Boolean(data) && typeof data === 'object' && !Array.isArray(data) && data.type === PRACTICE_LIBRARY_TYPE
}

function validateModelAnswer(raw, where) {
  const label = `${where} / modelAnswer`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`${label}: muss ein Objekt sein.`)
  const status = raw.status === undefined ? 'machine-transcript' : raw.status
  if (!MODEL_ANSWER_STATUSES.includes(status)) fail(`${label}: "status" muss "${MODEL_ANSWER_STATUSES.join('" oder "')}" sein, nicht "${raw.status}".`)
  const modelAnswer = {
    status,
    en: requireText(raw.en, label, 'en', PRACTICE_LIMITS.modelAnswerLength),
    de: requireText(raw.de, label, 'de', PRACTICE_LIMITS.modelAnswerLength),
    source: requireText(raw.source, label, 'source', PRACTICE_LIMITS.textLength),
    vocabulary: [],
    uncertainties: [],
  }
  if (raw.vocabulary !== undefined) {
    if (!Array.isArray(raw.vocabulary) || raw.vocabulary.length > PRACTICE_LIMITS.vocabulary) fail(`${label}: "vocabulary" muss höchstens ${PRACTICE_LIMITS.vocabulary} Einträge enthalten.`)
    modelAnswer.vocabulary = raw.vocabulary.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`${label}: Vokabeleinträge müssen Objekte sein.`)
      return { term: requireText(entry.term, label, 'vocabulary.term', PRACTICE_LIMITS.vocabularyTermLength), de: requireText(entry.de, label, 'vocabulary.de', PRACTICE_LIMITS.vocabularyGlossLength) }
    })
  }
  if (raw.uncertainties !== undefined) modelAnswer.uncertainties = textList(raw.uncertainties, label, 'uncertainties', 0, PRACTICE_LIMITS.uncertainties, PRACTICE_LIMITS.uncertaintyLength)
  if (raw.audioRange !== undefined) {
    const range = raw.audioRange
    const isSeconds = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= PRACTICE_LIMITS.maxAudioSeconds
    if (!range || typeof range !== 'object' || !isSeconds(range.startSeconds) || !isSeconds(range.endSeconds) || range.startSeconds >= range.endSeconds) {
      fail(`${label}: "audioRange" braucht endliche Sekundenwerte mit startSeconds < endSeconds (0 bis ${PRACTICE_LIMITS.maxAudioSeconds}).`)
    }
    modelAnswer.audioRange = { startSeconds: range.startSeconds, endSeconds: range.endSeconds }
  }
  return modelAnswer
}


// Optionale deutsche Verstaendnishilfen (DE-184), nur Anzeige: Frage ("de": { text, reference }), Einheit
// ("de": { instruction, glossary }). Gehoeren NICHT zur Inhaltsidentitaet (unitRevision): gespeicherte Antworten
// und Schreibentwuerfe bleiben beim Upgrade erhalten.
function validateGermanQuestion(raw, where, hasReference) {
  if (raw === undefined || raw === null) return null
  const label = `${where} / de`
  if (typeof raw !== 'object' || Array.isArray(raw)) fail(`${label}: muss ein Objekt sein.`)
  const de = {}
  if (raw.text !== undefined) de.text = requireText(raw.text, label, 'text', PRACTICE_LIMITS.textLength)
  if (raw.reference !== undefined) {
    if (!hasReference) fail(`${label}: "reference" ist nur bei Fragen mit Musterlösung erlaubt.`)
    de.reference = requireText(raw.reference, label, 'reference', PRACTICE_LIMITS.referenceLength)
  }
  return Object.keys(de).length > 0 ? de : null
}

function validateGermanUnit(raw, label) {
  if (raw === undefined || raw === null) return null
  const where = `${label} / de`
  if (typeof raw !== 'object' || Array.isArray(raw)) fail(`${where}: muss ein Objekt sein.`)
  const de = {}
  if (raw.instruction !== undefined) de.instruction = requireText(raw.instruction, where, 'instruction', PRACTICE_LIMITS.textLength)
  if (raw.glossary !== undefined) {
    if (!raw.glossary || typeof raw.glossary !== 'object' || Array.isArray(raw.glossary)) fail(`${where}: "glossary" muss ein Objekt sein.`)
    const glossary = {}
    for (const [term, gloss] of Object.entries(raw.glossary)) {
      requireText(term, where, 'glossary.term', PRACTICE_LIMITS.vocabularyTermLength)
      glossary[term] = requireText(gloss, where, 'glossary.de', PRACTICE_LIMITS.vocabularyGlossLength)
    }
    if (Object.keys(glossary).length > 0) de.glossary = glossary
  }
  return Object.keys(de).length > 0 ? de : null
}

function validateListening(raw, label, base) {
  if (!Array.isArray(raw.questions) || raw.questions.length < 1 || raw.questions.length > PRACTICE_LIMITS.questions) {
    fail(`${label}: "questions" muss 1 bis ${PRACTICE_LIMITS.questions} Einträge enthalten.`)
  }
  const seen = new Set()
  const questions = raw.questions.map((entry, index) => {
    const where = `${label} / Frage ${index + 1}`
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`${where}: muss ein Objekt sein.`)
    const questionId = requireText(entry.questionId, where, 'questionId', PRACTICE_LIMITS.idLength)
    if (seen.has(questionId)) fail(`${where}: "questionId" kommt mehrfach vor.`)
    seen.add(questionId)
    const question = { questionId, text: requireText(entry.text, where, 'text', PRACTICE_LIMITS.textLength) }
    if (entry.reference !== undefined) question.reference = requireText(entry.reference, where, 'reference', PRACTICE_LIMITS.referenceLength)
    const questionDe = validateGermanQuestion(entry.de, where, entry.reference !== undefined)
    if (questionDe) question.de = questionDe
    if (entry.modelAnswer !== undefined) question.modelAnswer = validateModelAnswer(entry.modelAnswer, where)
    return question
  })
  const hasReference = questions.some((question) => question.reference !== undefined)
  const keySource = raw.keySource === undefined ? undefined : requireText(raw.keySource, label, 'keySource', PRACTICE_LIMITS.textLength)
  if (hasReference && keySource === undefined) fail(`${label}: Musterlösungen ("reference") brauchen die Angabe der Herkunft ("keySource").`)
  if (!hasReference && keySource !== undefined) fail(`${label}: "keySource" ohne Musterlösungen ("reference") ist nicht erlaubt.`)
  return {
    ...base,
    audioFile: requireText(raw.audioFile, label, 'audioFile', PRACTICE_LIMITS.fileNameLength),
    questions,
    terms: raw.terms === undefined ? [] : textList(raw.terms, label, 'terms', 0, PRACTICE_LIMITS.terms, PRACTICE_LIMITS.titleLength),
    ...(hasReference ? { keySource } : {}),
  }
}

function validateWriting(raw, label, base) {
  if (!Number.isInteger(raw.targetWords) || raw.targetWords < PRACTICE_LIMITS.minTargetWords || raw.targetWords > PRACTICE_LIMITS.maxTargetWords) {
    fail(`${label}: "targetWords" muss eine ganze Zahl von ${PRACTICE_LIMITS.minTargetWords} bis ${PRACTICE_LIMITS.maxTargetWords} sein.`)
  }
  return {
    ...base,
    targetWords: raw.targetWords,
    checklist: textList(raw.checklist, label, 'checklist', 1, PRACTICE_LIMITS.checklist, PRACTICE_LIMITS.titleLength),
  }
}

// Prueft und baut die Bibliothek aus festen Feldern neu auf (unbekannte Felder werden verworfen).
export function validatePracticeLibrary(data) {
  if (!isPracticeLibraryData(data)) fail(`Keine Übungs-Bibliothek (erwartet: "type": "${PRACTICE_LIBRARY_TYPE}").`)
  if (!SUPPORTED_SCHEMA_VERSIONS.includes(data.schemaVersion)) {
    fail(`Übungs-Bibliothek: schemaVersion ${data.schemaVersion} wird nicht unterstützt (unterstützt: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}).`)
  }
  const libraryId = requireText(data.libraryId, 'Übungs-Bibliothek', 'libraryId', PRACTICE_LIMITS.idLength)
  if (!Number.isInteger(data.libraryVersion) || data.libraryVersion <= 0) fail('Übungs-Bibliothek: "libraryVersion" muss eine positive Ganzzahl sein.')
  const areaId = requireText(data.areaId, 'Übungs-Bibliothek', 'areaId', PRACTICE_LIMITS.idLength)
  if (!Array.isArray(data.units) || data.units.length < 1 || data.units.length > PRACTICE_LIMITS.units) {
    fail(`Übungs-Bibliothek: "units" muss 1 bis ${PRACTICE_LIMITS.units} Einträge enthalten.`)
  }
  const seen = new Set()
  const units = data.units.map((raw, index) => {
    const where = `Einheit ${index + 1}`
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`${where}: muss ein Objekt sein.`)
    const unitId = requireText(raw.unitId, where, 'unitId', PRACTICE_LIMITS.idLength)
    const label = `${where} (${unitId})`
    if (seen.has(unitId)) fail(`${label}: "unitId" kommt mehrfach vor.`)
    seen.add(unitId)
    if (!PRACTICE_KINDS.includes(raw.kind)) fail(`${label}: "kind" muss "${PRACTICE_KINDS.join('" oder "')}" sein, nicht "${raw.kind}".`)
    const base = {
      unitId,
      kind: raw.kind,
      lessonId: requireText(raw.lessonId, label, 'lessonId', PRACTICE_LIMITS.idLength),
      title: requireText(raw.title, label, 'title', PRACTICE_LIMITS.titleLength),
      instruction: requireText(raw.instruction, label, 'instruction', PRACTICE_LIMITS.textLength),
      source: requireText(raw.source, label, 'source', PRACTICE_LIMITS.textLength),
    }
    const unit = raw.kind === 'listening' ? validateListening(raw, label, base) : validateWriting(raw, label, base)
    const unitDe = validateGermanUnit(raw.de, label)
    if (unitDe) unit.de = unitDe
    return { ...unit, revision: unitRevision(unit) }
  })
  return { type: PRACTICE_LIBRARY_TYPE, schemaVersion: data.schemaVersion, libraryId, libraryVersion: data.libraryVersion, areaId, units }
}

// Inhaltsidentitaet einer Einheit: SHA-256 (gekuerzt) ueber den deterministisch aufgebauten Inhalt der UEBUNG selbst
// (Titel, Anweisung, Quelle, Audiodatei, Fragen, Begriffe, Zielwoerter, Checkliste). Loesungsmaterial (reference, keySource,
// modelAnswer) gehoert bewusst NICHT dazu: Es aendert nicht, was gefragt wird, und eine nachgelieferte oder verbesserte
// Musterantwort soll bereits getippte Antworten nicht entwerten. Antworten und Texte der Lernenden werden unter dieser
// Identitaet abgelegt (siehe answerKey/writingKey). Dieselben Kennungen in einer inhaltlich anderen Uebung ergeben daher
// einen anderen Schluessel, und kein Zustand kann einer anderen Uebung zugeordnet werden; unveraenderte Einheiten
// behalten ihre Antworten bei Reimport und Upgrade.
function unitRevision(unit) {
  const { keySource, questions, de: _german, ...rest } = unit
  const identity = questions ? { ...rest, questions: questions.map(({ reference, modelAnswer, de: _questionGerman, ...question }) => question) } : rest
  return sha256HexSync(new TextEncoder().encode(JSON.stringify(identity))).slice(0, 24)
}

export function answerKey(unit, questionId) {
  return `${unit.unitId}@${unit.revision}:${questionId}`
}

export function writingKey(unit) {
  return `${unit.unitId}@${unit.revision}`
}

// Einheiten einer Lektion (in Dateireihenfolge) oder [].
export function getPracticeUnits(entry, areaId, lessonId) {
  const library = entry?.library
  if (!library || library.areaId !== areaId) return []
  return library.units.filter((unit) => unit.lessonId === lessonId)
}

export function findPracticeUnit(entry, unitId) {
  return entry?.library?.units.find((unit) => unit.unitId === unitId) ?? null
}

// Hat die Hoerverstehens-Einheit einen verifizierten Loesungsschluessel?
export function hasVerifiedKey(unit) {
  return unit.kind === 'listening' && unit.questions.some((question) => question.reference !== undefined)
}

// Hat die Einheit mindestens eine aufklappbare Lern-Musterantwort?
export function hasModelAnswers(unit) {
  return unit.kind === 'listening' && unit.questions.some((question) => question.modelAnswer !== undefined)
}

// Haben ALLE Fragen der Einheit eine Lern-Musterantwort mit Status "verified"? (Gemischte Status zaehlen nicht.)
export function allModelAnswersVerified(unit) {
  return unit.kind === 'listening' && unit.questions.length > 0 && unit.questions.every((question) => question.modelAnswer?.status === 'verified')
}

// Sekunden als m:ss (Audio-Zeitmarken).
export function formatAudioTime(seconds) {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function countWords(text) {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length
}
