// Audio-Lernmodus (AUDIO-182): Hoerlisten je RUBRIK.
//
// Der Nutzer waehlt vor jeder Hoersession genau eine Rubrik. Es werden ausschliesslich deren Aufgaben in Lernreihenfolge abgespielt;
// keine Vermischung mit anderen Rubriken, kein automatischer Wechsel, nach der letzten Aufgabe ist Schluss.
//
// Eine Aufgabe ist "vollstaendig", wenn FRAGE- UND ANTWORT-Aufnahme im geladenen Audio-Pack zum AKTUELLEN Text passen
// (Zuordnung ueber audioController.resolveFiles = Text-Hash, wie in der Lernansicht). Alle anderen werden uebersprungen und gezaehlt;
// es wird nie etwas anderes gesprochen und nichts erzeugt. Gespeichert werden nur Rubrik-/Aufgaben-IDs, nie Texte.

import { getSpokenTexts } from './audioText.js'
import { SPEAKING_CATEGORIES, speakingAudioItem } from './speakingLibrary.js'

const QUIZ_AREAS = Object.freeze([
  { id: 'telephoning', icon: '📞', title: 'Business Telephoning' },
  { id: 'email-writing', icon: '✉️', title: 'Business Email Writing' },
  { id: 'vocabulary', icon: '📚', title: 'Business & Professional Vocabulary' },
  { id: 'socialising-opinions', icon: '💬', title: 'Professional Socialising & Opinions' },
  { id: 'w3-unterricht', icon: '📘', title: 'W3 Unterricht & Lernmaterialien' },
])
// Bereiche ohne Frage-/Antwort-Aufnahmen (Hoerverstehen nutzt eigene Moodle-Aufnahmen, Diagramme sind Bilder): nur als Hinweis.
export const NO_AUDIO_AREAS = Object.freeze(['Klausurtraining', 'Präsentationstraining', 'Diagramm-Figuren'])
const COACH_AREA_ID = 'w3-lerncoach'

function splitLines(text) {
  return typeof text === 'string' && text.includes('\n') ? text.split('\n') : null
}

function quizCandidate(item, context) {
  const { question, solution } = getSpokenTexts(item)
  return { key: `${item.areaId}:${item.itemId ?? item.id}`, context, question, answer: solution, answerLines: splitLines(solution), german: null, audioItem: item }
}

function quizCandidates(library) {
  const out = []
  for (const lesson of library.lessons) {
    for (const scenario of lesson.scenarios) {
      for (const item of scenario.items) out.push(quizCandidate(item, `${lesson.lessonTitle} · ${scenario.scenarioTitle}`))
    }
  }
  return out
}

function coachCandidates(library) {
  const out = []
  for (const unit of library.units) {
    for (const step of unit.steps) {
      const targets = step.type === 'examples' ? step.examples : ['choice', 'gap', 'produce'].includes(step.type) ? [step] : []
      for (const item of targets) out.push(quizCandidate(item, unit.unitTitle))
    }
  }
  return out
}

function speakingCandidates(library, categoryId) {
  return library.exercises.filter((exercise) => exercise.category === categoryId).map((exercise) => {
    const lines = exercise.turns ? exercise.turns.map((turn) => ({ speaker: `${turn.speaker} · ${exercise.roles?.[turn.speaker] ?? ''}`.trim(), text: turn.text, de: turn.de ?? null })) : null
    return {
      key: `${library.areaId}:${exercise.id}`,
      context: exercise.title ?? null,
      question: exercise.prompt,
      answer: lines ? lines.map((line) => line.text).join(' ') : exercise.modelAnswer,
      answerLines: lines,
      german: exercise.translationDe ?? null,
      audioItem: speakingAudioItem(exercise, library.areaId),
    }
  })
}

// Rubriken aus dem aktuellen App-Zustand. Reihenfolge = Lernreihenfolge der App (Bereiche, Lektionen, Szenarien, Aufgaben).
// -> [{ id, icon, title, hint, candidates }]
export function buildRubrics({ libraryByAreaId = {}, conflictsByAreaId = {}, speakingEntry = null, coachEntry = null } = {}) {
  const rubrics = []
  const known = new Set(QUIZ_AREAS.map((area) => area.id))
  const extras = Object.keys(libraryByAreaId).filter((id) => !known.has(id) && !/^w3-(klausurtraining|praesentation)$/.test(id)).map((id) => ({ id, icon: '📖', title: libraryByAreaId[id]?.library?.areaTitle ?? `Lernbereich: ${id}` }))
  for (const area of [...QUIZ_AREAS, ...extras]) {
    const library = conflictsByAreaId[area.id] ? null : libraryByAreaId[area.id]?.library
    if (library) rubrics.push({ id: area.id, icon: area.icon, title: area.title, hint: 'Fragen und Antworten', candidates: quizCandidates(library) })
  }
  if (coachEntry?.library?.units) rubrics.push({ id: COACH_AREA_ID, icon: '🧭', title: 'W3 Lerncoach', hint: 'Beispielsätze und Aufgaben', candidates: coachCandidates(coachEntry.library) })
  if (speakingEntry?.library?.exercises) {
    for (const category of SPEAKING_CATEGORIES) {
      rubrics.push({ id: `speaking:${category.id}`, icon: category.icon, title: `W3 Easy Speaking – ${category.label}`, hint: category.hint, candidates: speakingCandidates(speakingEntry.library, category.id) })
    }
  }
  return rubrics
}

// Ermittelt die abspielbaren Aufgaben EINER Rubrik. -> { items, skipped: { total, noQuestion, noAnswer, noText } }
export async function resolveRubricItems(rubric, audio) {
  const skipped = { total: 0, noQuestion: 0, noAnswer: 0, noText: 0 }
  const resolved = await Promise.all(rubric.candidates.map(async (candidate) => {
    let files = { q: null, s: null }
    try {
      files = audio ? await audio.resolveFiles(candidate.audioItem) : files
    } catch {
      // wie "keine Aufnahme"
    }
    return { candidate, files }
  }))
  const playable = []
  for (const { candidate, files } of resolved) {
    if (!files.q || !files.s || !candidate.question || !candidate.answer) {
      skipped.total++
      if (!candidate.question || !candidate.answer) skipped.noText++
      else if (!files.q) skipped.noQuestion++
      else skipped.noAnswer++
      continue
    }
    playable.push(candidate)
  }
  const items = playable.map((candidate, position) => ({
    ...candidate,
    rubricId: rubric.id,
    number: position + 1,
    count: playable.length,
    questionSegment: { kind: 'question', audioItem: candidate.audioItem },
    answerSegment: { kind: 'answer', audioItem: candidate.audioItem },
  }))
  return { items, skipped }
}
