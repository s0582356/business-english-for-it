import { getAudioFileNames } from './audioKeys.js'
import { speakingAudioItem } from './speakingLibrary.js'
import { STAGED_W3_V4_PACK_CONTRACT } from './w3PackReference.js'

const QUESTION_CATEGORIES = new Set(STAGED_W3_V4_PACK_CONTRACT.questionCategories)

// Einzige App-seitige V4-Zuordnung: alle 250 Musterantworten und die 160 Fragen aus den
// drei freigegebenen Fragekategorien. Die Dateinamen entstehen aus denselben Texten und
// derselben Hashfunktion wie Produktionsplan und Manifest.
export async function getW3V4AudioAssignment(exercise, areaId = 'w3-speaking') {
  if (!exercise) return { q: null, s: null }
  const names = await getAudioFileNames(
    areaId,
    speakingAudioItem(exercise, areaId),
    STAGED_W3_V4_PACK_CONTRACT.profile,
  )
  return {
    q: QUESTION_CATEGORIES.has(exercise.category) ? names.q : null,
    s: names.s,
  }
}

export async function getW3V4AudioAssignments(library) {
  return Promise.all(library.exercises.map(async (exercise) => ({
    exerciseId: exercise.id,
    ...(await getW3V4AudioAssignment(exercise, library.areaId)),
  })))
}

