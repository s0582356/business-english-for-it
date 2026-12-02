// Import der privaten Uebungs-Bibliothek ueber denselben Dateiwaehler wie die uebrigen privaten Dateien.
// Dateien werden nur im Browser gelesen und nur im Speicher gehalten (keine Persistenz).
// Versions-, Duplikat- und Konfliktregeln sowie die Reihenfolge-Unabhaengigkeit stammen aus importCoachFiles
// (Batch-Entscheidung); hier kommen Typerkennung und das eigene Groessenlimit dazu.

import { importCoachFiles } from './coachImport.js'
import { PRACTICE_LIMITS, isPracticeLibraryData, validatePracticeLibrary } from './practiceLibrary.js'
import { isOversizedFile, oversizeReason } from './importLimits.js'

export const EMPTY_PRACTICE_REGISTRY = Object.freeze({ entry: null, conflict: null })

// Trennt Uebungs-Dateien von allen anderen Dateien (am "type" im JSON).
export async function partitionPracticeFiles(files) {
  const practiceFiles = []
  const otherFiles = []
  for (const file of [...files]) {
    let isPractice = false
    // Dateien oberhalb des uebergreifenden Limits werden weder gelesen noch geparst; der normale Import meldet sie.
    if (!isOversizedFile(file)) {
      try {
        isPractice = isPracticeLibraryData(JSON.parse(await file.text()))
      } catch {
        isPractice = false
      }
    }
    ;(isPractice ? practiceFiles : otherFiles).push(file)
  }
  return { practiceFiles, otherFiles }
}

// Ein fehlerhafter Import beschaedigt nie die geladene Uebungs-Bibliothek: Fehler betreffen nur die jeweilige Datei.
export async function importPracticeFiles(files, currentRegistry = EMPTY_PRACTICE_REGISTRY) {
  const oversized = []
  const accepted = []
  for (const file of [...files]) (isOversizedFile(file, PRACTICE_LIMITS.fileBytes) ? oversized : accepted).push(file)

  const result = await importCoachFiles(accepted, currentRegistry, validatePracticeLibrary)
  for (const file of oversized) result.report.errors.push({ fileName: file.name, reason: oversizeReason(PRACTICE_LIMITS.fileBytes) })
  return result
}
