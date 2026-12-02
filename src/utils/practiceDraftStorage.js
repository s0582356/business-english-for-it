// Lokale, revisionsgebundene Freitextentwuerfe fuer Listening und Writing.
// Die Schluessel werden von practiceLibrary.js erzeugt (unitId@revision[:questionId]).
// Dadurch wird ein Entwurf nie einer inhaltlich geaenderten Aufgabe zugeordnet.

export const PRACTICE_DRAFT_STORAGE_KEY = 'businessEnglishPracticeDrafts:v1'

const SCHEMA_VERSION = 1
const MAX_LISTENING_LENGTH = 2000
const MAX_WRITING_LENGTH = 5000

const emptyDrafts = () => ({ answers: {}, writing: {} })

function storageAvailable() {
  return typeof window !== 'undefined' && !!window.localStorage
}

function sanitizeMap(value, maxLength) {
  const result = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result
  for (const [key, text] of Object.entries(value)) {
    if (typeof key === 'string' && key.includes('@') && typeof text === 'string' && text.length <= maxLength && text !== '') {
      result[key] = text
    }
  }
  return result
}

export function loadPracticeDrafts() {
  if (!storageAvailable()) return emptyDrafts()
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PRACTICE_DRAFT_STORAGE_KEY) ?? 'null')
    if (parsed?.schemaVersion !== SCHEMA_VERSION) return emptyDrafts()
    return {
      answers: sanitizeMap(parsed.answers, MAX_LISTENING_LENGTH),
      writing: sanitizeMap(parsed.writing, MAX_WRITING_LENGTH),
    }
  } catch {
    return emptyDrafts()
  }
}

function writeDrafts(drafts) {
  if (!storageAvailable()) return false
  try {
    window.localStorage.setItem(PRACTICE_DRAFT_STORAGE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...drafts }))
    return true
  } catch {
    return false
  }
}

function saveDraft(kind, key, text, maxLength) {
  if (typeof key !== 'string' || !key.includes('@') || typeof text !== 'string' || text.length > maxLength) return false
  const drafts = loadPracticeDrafts()
  const next = { ...drafts[kind] }
  if (text === '') delete next[key]
  else next[key] = text
  return writeDrafts({ ...drafts, [kind]: next })
}

export function saveListeningDraft(key, text) {
  return saveDraft('answers', key, text, MAX_LISTENING_LENGTH)
}

export function saveWritingDraft(key, text) {
  return saveDraft('writing', key, text, MAX_WRITING_LENGTH)
}
