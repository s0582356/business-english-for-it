// DE-184: deutsche Verstaendnishilfen - Datenformat, Rueckwaertskompatibilitaet, Schalter, Audio-Unabhaengigkeit.
import { beforeEach, describe, expect, it } from 'vitest'
import { validateItem } from '../contentValidation.js'
import { validateLibrary } from '../libraryImport.js'
import { validatePracticeLibrary } from '../practiceLibrary.js'
import { validateCoachLibrary } from '../coachLibrary.js'
import { GERMAN_STORAGE_KEY, earlyPromptGerman, isPromptSolutionRelevant, lateGermanParts, reloadGermanVisible, useGermanHints } from '../germanHints.js'
import { buildRubrics } from '../audioLearnItems.js'
import { getAudioFileNames } from '../audioKeys.js'
import { getSpokenTexts } from '../audioText.js'
import { coachLibraryData as minimalCoachData } from './coachTestHelpers.js'

const choice = { type: 'choice', prompt: 'Which is polite?', options: ['Could you help me?', 'Help me.'], correctAnswer: 'Could you help me?', explanation: 'Weil höflich.' }
const gap = { type: 'gap', prompt: 'Complete: "Could you ___ me?"', acceptedAnswers: ['help'], explanation: 'x' }
const ordered = { type: 'ordered', prompt: 'Order these.', steps: [{ id: 'a', label: 'Hello.' }, { id: 'b', label: 'Bye.' }], correctOrder: ['a', 'b'], explanation: 'y' }

describe('Quiz-Validator: optionales Feld "de"', () => {
  it('ohne "de" bleibt das Item exakt wie bisher (kein Schluessel "de")', () => {
    for (const raw of [choice, gap, ordered]) {
      const item = validateItem({ ...raw, id: 'x' }, 0)
      expect('de' in item).toBe(false)
    }
  })
  it('akzeptiert de.prompt/answer und de.steps und uebernimmt nur diese Felder', () => {
    expect(validateItem({ ...choice, id: 'c', de: { prompt: ' Welche ist höflich? ', answer: 'Könnten Sie mir helfen?', evil: 'x' } }, 0).de).toEqual({ prompt: 'Welche ist höflich?', answer: 'Könnten Sie mir helfen?' })
    expect(validateItem({ ...gap, id: 'g', de: { answer: 'Könnten Sie mir helfen?' } }, 0).de).toEqual({ answer: 'Könnten Sie mir helfen?' })
    expect(validateItem({ ...ordered, id: 'o', de: { steps: { a: 'Hallo.', b: 'Tschüss.' } } }, 0).de).toEqual({ steps: { a: 'Hallo.', b: 'Tschüss.' } })
  })
  it('lehnt ungueltige "de"-Felder ab', () => {
    expect(() => validateItem({ ...choice, id: 'c', de: 'Text' }, 0)).toThrow(/"de"/)
    expect(() => validateItem({ ...choice, id: 'c', de: { prompt: '' } }, 0)).toThrow(/"de"\.prompt/)
    expect(() => validateItem({ ...choice, id: 'c', de: { answer: 'x'.repeat(2000) } }, 0)).toThrow(/"de"\.answer/)
    expect(() => validateItem({ ...ordered, id: 'o', de: { steps: { zzz: 'x' } } }, 0)).toThrow(/steps/)
    expect(() => validateItem({ ...choice, id: 'c', de: { steps: { a: 'x' } } }, 0)).toThrow(/steps/)
  })
  it('"de" gehoert nicht zu Loesung, Sprechtext und Audio-Dateinamen', async () => {
    const plain = validateItem({ ...choice, id: 'c' }, 0)
    const withDe = validateItem({ ...choice, id: 'c', de: { prompt: 'P', answer: 'A' } }, 0)
    expect(getSpokenTexts(withDe)).toEqual(getSpokenTexts(plain))
    expect(await getAudioFileNames('telephoning', withDe, 'pocket-anna-stuart-v1')).toEqual(await getAudioFileNames('telephoning', plain, 'pocket-anna-stuart-v1'))
  })
})

describe('Bibliothek mit und ohne "de" bleibt importierbar', () => {
  const lib = (de) => ({ type: 'businessEnglishLibrary', schemaVersion: 1, libraryId: 'l', libraryVersion: 1, areaId: 'area', areaTitle: 'Area', lessons: [{ lessonId: 'l1', lessonTitle: 'L', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S', items: [{ itemId: 'i1', ...choice, ...(de ? { de } : {}) }] }] }] })
  it('alte Bibliothek ohne "de" validiert; neue mit "de" liefert dieselben Pflichtfelder', () => {
    const old = validateLibrary(lib(null)).lessons[0].scenarios[0].items[0]
    const neu = validateLibrary(lib({ prompt: 'P', answer: 'A' })).lessons[0].scenarios[0].items[0]
    const { de, ...rest } = neu
    expect(de).toEqual({ prompt: 'P', answer: 'A' })
    expect(rest).toEqual(old)
  })
})

describe('Uebungs-Bibliothek (practice): deutsche Hilfen veraendern Revisionen nicht', () => {
  const unit = (de) => ({
    unitId: 'u1', kind: 'listening', lessonId: 'l1', title: 'T', instruction: 'Listen.', source: 'S', audioFile: 'a.mp3', terms: ['hands-on'],
    questions: [{ questionId: 'q1', text: 'What happened?', ...(de ? { de: { text: 'Was ist passiert?' } } : {}) }],
    ...(de ? { de: { instruction: 'Hör zu.', glossary: { 'hands-on': 'praxisnah' } } } : {}),
  })
  const data = (de) => ({ type: 'businessEnglishPractice', schemaVersion: 1, libraryId: 'p', libraryVersion: 1, areaId: 'w3-unterricht', units: [unit(de)] })
  it('Revision (Schluessel fuer Antworten und Schreibentwuerfe) bleibt identisch', () => {
    const a = validatePracticeLibrary(data(false)).units[0]
    const b = validatePracticeLibrary(data(true)).units[0]
    expect(b.revision).toBe(a.revision)
    expect(b.de).toEqual({ instruction: 'Hör zu.', glossary: { 'hands-on': 'praxisnah' } })
    expect(b.questions[0].de).toEqual({ text: 'Was ist passiert?' })
    expect('de' in a).toBe(false)
  })
  it('de.reference nur bei Fragen mit Musterloesung', () => {
    const bad = data(false)
    bad.units[0].questions[0].de = { reference: 'x' }
    expect(() => validatePracticeLibrary(bad)).toThrow(/reference/)
  })
})

describe('Lerncoach: deutsche Hilfen veraendern Schritt-Revisionen nicht', () => {
  it('choice-, gap- und produce-Schritte behalten ihre revision', () => {
    const base = minimalCoachData()
    const withDe = JSON.parse(JSON.stringify(base))
    for (const step of withDe.units[0].steps) {
      if (step.type === 'choice') step.de = { prompt: 'P', answer: 'A' }
      if (step.type === 'gap') step.de = { answer: 'A' }
      if (step.type === 'produce') step.de = { prompt: 'P', modelAnswers: step.modelAnswers.map((text) => `DE ${text}`) }
    }
    const a = validateCoachLibrary(base).units[0].steps
    const b = validateCoachLibrary(withDe).units[0].steps
    expect(b.map((step) => step.revision)).toEqual(a.map((step) => step.revision))
    expect(b.some((step) => step.de)).toBe(true)
  })
})

describe('Schalter "Deutsch: An/Aus"', () => {
  beforeEach(() => { window.localStorage.clear(); reloadGermanVisible() })
  it('Standard ist An und es wird nur ein Wahrheitswert gespeichert', () => {
    expect(useGermanHints().showGerman.value).toBe(true)
    useGermanHints().setShowGerman(false)
    expect(JSON.parse(window.localStorage.getItem(GERMAN_STORAGE_KEY))).toEqual({ schemaVersion: 1, showGerman: false })
    expect(reloadGermanVisible()).toBe(false)
    useGermanHints().toggleGerman()
    expect(reloadGermanVisible()).toBe(true)
  })
  it('beschaedigter oder fremder Speicherinhalt faellt auf An zurueck', () => {
    for (const value of ['{kaputt', '"x"', '{"schemaVersion":2,"showGerman":false}', '{"schemaVersion":1,"showGerman":"nein"}']) {
      window.localStorage.setItem(GERMAN_STORAGE_KEY, value)
      expect(reloadGermanVisible()).toBe(true)
    }
  })
})

describe('Anzeige-Regeln gegen Loesungsverrat', () => {
  it('Luecken- und Zitataufgaben duerfen nicht vorab uebersetzt erscheinen', () => {
    expect(isPromptSolutionRelevant('Choose: "My manager was very ___ today."')).toBe(true)
    expect(isPromptSolutionRelevant('Which sentence is correct? "If the demo server restarts, the demo queue is cleared."')).toBe(true)
    expect(isPromptSolutionRelevant('Which is the most polite way to answer?')).toBe(false)
    const item = { type: 'choice', prompt: 'Choose: "My manager was very ___ today."', de: { prompt: 'Mein Chef war heute sehr ___.', answer: 'x' } }
    expect(earlyPromptGerman(item)).toBeNull()
    expect(lateGermanParts(item).prompt).toBe('Mein Chef war heute sehr ___.')
    expect(earlyPromptGerman({ type: 'choice', prompt: 'Which is polite?', de: { prompt: 'Welche ist höflich?' } })).toBe('Welche ist höflich?')
    expect(earlyPromptGerman({ type: 'gap', prompt: 'Complete.', de: { prompt: 'x' } })).toBeNull()
  })
})

describe('Audio-Lernmodus: Deutsch nur als Anzeigetext, nach Phase getrennt', () => {
  const lib = (items) => ({ library: { areaId: 'telephoning', areaTitle: 'T', lessons: [{ lessonId: 'l', lessonTitle: 'L', scenarios: [{ scenarioId: 's', scenarioTitle: 'S', items }] }] } })
  const mk = (raw) => ({ ...validateItem({ ...raw, id: raw.id }, 0), itemId: raw.id, areaId: 'telephoning' })
  it('Frage-Phase: nur unkritischer Aufgabentext; Antwort-Phase: Loesungsuebersetzung', () => {
    const items = [
      mk({ ...choice, id: 'c1', de: { prompt: 'Welche ist höflich?', answer: 'Könnten Sie mir helfen?' } }),
      mk({ ...gap, id: 'g1', de: { answer: 'Könnten Sie mir helfen?' } }),
      mk({ ...ordered, id: 'o1', de: { prompt: 'Ordne.', steps: { a: 'Hallo.', b: 'Tschüss.' } } }),
      mk({ ...choice, id: 'c2', prompt: 'Complete: "Could you ___ me?"', de: { prompt: 'Könnten Sie mir ___?', answer: 'helfen' } }),
    ]
    const [rubric] = buildRubrics({ libraryByAreaId: { telephoning: lib(items) } })
    const by = Object.fromEntries(rubric.candidates.map((c) => [c.audioItem.itemId, c.german]))
    expect(by.c1).toEqual({ question: 'Welche ist höflich?', answer: 'Könnten Sie mir helfen?' })
    expect(by.g1).toEqual({ question: null, answer: 'Könnten Sie mir helfen?' })
    expect(by.o1.question).toBe('Ordne.')
    expect(by.o1.answer).toBe('Hallo.\nTschüss.')
    expect(by.c2.question).toBeNull()
    expect(by.c2.answer).toBe('Könnten Sie mir ___?\nhelfen')
  })
  it('es gibt keinen Aufruf einer Sprachsynthese in der App', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? (name === '__tests__' ? [] : walk(path)) : [path] })
    const root = join(process.cwd(), 'src')
    for (const file of walk(root).filter((path) => /\.(js|vue)$/.test(path))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/speechSynthesis|SpeechSynthesisUtterance/)
    }
  })
})
