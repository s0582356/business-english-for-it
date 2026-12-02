import { describe, expect, it } from 'vitest'
import { PRACTICE_LIMITS, countWords, findPracticeUnit, formatAudioTime, getPracticeUnits, hasModelAnswers, hasVerifiedKey, isPracticeLibraryData, validatePracticeLibrary } from '../practiceLibrary.js'
import { demoModelAnswer, practiceData, practiceDataWithKey, practiceDataWithModelAnswers, withUnit } from './practiceTestHelpers.js'

const reason = (data) => { try { validatePracticeLibrary(data) } catch (error) { return error.message } return null }

describe('Uebungs-Bibliothek: Validierung', () => {
  it('erkennt den Typ und akzeptiert eine gueltige Datei', () => {
    expect(isPracticeLibraryData(practiceData())).toBe(true)
    expect(isPracticeLibraryData({ type: 'businessEnglishLibrary' })).toBe(false)
    expect(isPracticeLibraryData(null)).toBe(false)
    expect(isPracticeLibraryData([])).toBe(false)
    const library = validatePracticeLibrary(practiceData())
    expect(library.units.map((unit) => unit.kind)).toEqual(['listening', 'writing'])
    expect(library.units[0].questions.map((question) => question.questionId)).toEqual(['q1', 'q2', 'q3'])
  })

  it('lehnt falschen Typ, schemaVersion und fehlende Kopfdaten mit deutscher Meldung ab', () => {
    expect(reason({ ...practiceData(), type: 'x' })).toContain('Keine Übungs-Bibliothek')
    expect(reason({ ...practiceData(), schemaVersion: 2 })).toContain('schemaVersion 2')
    expect(reason({ ...practiceData(), libraryId: '' })).toContain('libraryId')
    expect(reason({ ...practiceData(), libraryVersion: 0 })).toContain('libraryVersion')
    expect(reason({ ...practiceData(), areaId: ' ' })).toContain('areaId')
    expect(reason({ ...practiceData(), units: [] })).toContain('units')
  })

  it('prueft Einheiten: kind, IDs, Pflichtfelder, Duplikate und Laengen', () => {
    const data = practiceData()
    expect(reason(withUnit(data, 0, { kind: 'quiz' }))).toContain('kind')
    for (const field of ['unitId', 'lessonId', 'title', 'instruction', 'source', 'audioFile']) expect(reason(withUnit(data, 0, { [field]: '' })), field).toContain(field)
    expect(reason({ ...data, units: [data.units[0], { ...data.units[1], unitId: 'listen-1' }] })).toContain('mehrfach')
    expect(reason(withUnit(data, 0, { title: 'x'.repeat(PRACTICE_LIMITS.titleLength + 1) }))).toContain('zu lang')
    expect(reason({ ...data, units: Array.from({ length: PRACTICE_LIMITS.units + 1 }, (_, index) => ({ ...data.units[1], unitId: `u${index}` })) })).toContain('units')
  })

  it('prueft Fragen: Anzahl, IDs, Texte und Duplikate', () => {
    const data = practiceData()
    expect(reason(withUnit(data, 0, { questions: [] }))).toContain('questions')
    expect(reason(withUnit(data, 0, { questions: [{ questionId: 'a', text: '' }] }))).toContain('text')
    expect(reason(withUnit(data, 0, { questions: [{ questionId: 'a', text: 'x' }, { questionId: 'a', text: 'y' }] }))).toContain('mehrfach')
    const many = Array.from({ length: PRACTICE_LIMITS.questions + 1 }, (_, index) => ({ questionId: `q${index}`, text: 'x' }))
    expect(reason(withUnit(data, 0, { questions: many }))).toContain('questions')
  })

  it('Schreibuebung: Zielwoerter und Checkliste', () => {
    const data = practiceData()
    expect(reason(withUnit(data, 1, { targetWords: 3 }))).toContain('targetWords')
    expect(reason(withUnit(data, 1, { targetWords: 60.5 }))).toContain('targetWords')
    expect(reason(withUnit(data, 1, { checklist: [] }))).toContain('checklist')
    expect(reason(withUnit(data, 1, { checklist: ['ok', ''] }))).toContain('checklist')
  })

  it('Musterloesungen sind nur mit Herkunftsangabe erlaubt und umgekehrt (keine erfundenen Schluessel)', () => {
    const withKey = practiceDataWithKey()
    const library = validatePracticeLibrary(withKey)
    expect(hasVerifiedKey(library.units[0])).toBe(true)
    expect(library.units[0].keySource).toBe('Demo key source')
    const noSource = practiceDataWithKey()
    delete noSource.units[0].keySource
    expect(reason(noSource)).toContain('keySource')
    const sourceOnly = withUnit(practiceData(), 0, { keySource: 'Quelle' })
    expect(reason(sourceOnly)).toContain('keySource')
    expect(hasVerifiedKey(validatePracticeLibrary(practiceData()).units[0])).toBe(false)
  })

  it('verwirft unbekannte Felder und laesst Texte unveraendert (reine Daten)', () => {
    const data = practiceData()
    data.units[0].onclick = 'alert(1)'
    data.units[0].questions[0].text = 'A <b>b</b> & c?'
    const library = validatePracticeLibrary(data)
    expect(library.units[0]).not.toHaveProperty('onclick')
    expect(library.units[0].questions[0].text).toBe('A <b>b</b> & c?')
  })

  it('Zuordnung: Einheiten einer Lektion in Dateireihenfolge, sonst leer', () => {
    const entry = { library: validatePracticeLibrary(practiceData()) }
    expect(getPracticeUnits(entry, 'test-area', 'l1').map((unit) => unit.unitId)).toEqual(['listen-1', 'write-1'])
    expect(getPracticeUnits(entry, 'test-area', 'andere')).toEqual([])
    expect(getPracticeUnits(entry, 'anderer-bereich', 'l1')).toEqual([])
    expect(getPracticeUnits(null, 'test-area', 'l1')).toEqual([])
    expect(findPracticeUnit(entry, 'write-1').kind).toBe('writing')
    expect(findPracticeUnit(entry, 'nope')).toBeNull()
  })

  it('Wortzaehler: Leerraum, Zeilenumbrueche, leer', () => {
    expect(countWords('')).toBe(0)
    expect(countWords('   \n ')).toBe(0)
    expect(countWords('one')).toBe(1)
    expect(countWords('  one   two\nthree\tfour  ')).toBe(4)
    expect(countWords(null)).toBe(0)
    expect(countWords('well-known fact, e.g. this.')).toBe(4)
  })
})

describe('Uebungs-Bibliothek: Lern-Musterantworten (modelAnswer)', () => {
  const withModel = (patch, index = 0) => {
    const data = practiceDataWithModelAnswers()
    data.units[0].questions[index].modelAnswer = { ...data.units[0].questions[index].modelAnswer, ...patch }
    return data
  }

  it('akzeptiert Musterantworten (alle Felder) ohne dass daraus ein verifizierter Schluessel wird', () => {
    const library = validatePracticeLibrary(practiceDataWithModelAnswers())
    const unit = library.units[0]
    expect(unit.questions.every((question) => question.modelAnswer)).toBe(true)
    expect(unit.questions[1].modelAnswer).toEqual(demoModelAnswer(2))
    expect(hasModelAnswers(unit)).toBe(true)
    expect(hasVerifiedKey(unit)).toBe(false) // modelAnswer ist KEIN Loesungsschluessel
    expect(unit).not.toHaveProperty('keySource')
    expect(hasModelAnswers(validatePracticeLibrary(practiceData()).units[0])).toBe(false)
    expect(hasModelAnswers(library.units[1])).toBe(false)
  })

  it('Abwaertskompatibel: aeltere Dateien ohne modelAnswer bleiben gueltig und unveraendert', () => {
    const unit = validatePracticeLibrary(practiceData()).units[0]
    expect(unit.questions.some((question) => 'modelAnswer' in question)).toBe(false)
  })

  it('status ist optional (Standard: maschinelle Transkription) und nur zwei Werte sind erlaubt', () => {
    const data = practiceDataWithModelAnswers()
    delete data.units[0].questions[0].modelAnswer.status
    expect(validatePracticeLibrary(data).units[0].questions[0].modelAnswer.status).toBe('machine-transcript')
    expect(validatePracticeLibrary(withModel({ status: 'verified' })).units[0].questions[0].modelAnswer.status).toBe('verified')
    expect(reason(withModel({ status: 'official' }))).toContain('status')
  })

  it('prueft Pflichtfelder, Laengen und Struktur', () => {
    for (const field of ['en', 'de', 'source']) expect(reason(withModel({ [field]: ' ' })), field).toContain(field)
    expect(reason(withModel({ en: 'x'.repeat(PRACTICE_LIMITS.modelAnswerLength + 1) }))).toContain('zu lang')
    expect(reason(withModel({ vocabulary: 'text' }))).toContain('vocabulary')
    expect(reason(withModel({ vocabulary: Array.from({ length: PRACTICE_LIMITS.vocabulary + 1 }, (_, index) => ({ term: `t${index}`, de: 'x' })) }))).toContain('vocabulary')
    expect(reason(withModel({ vocabulary: [{ term: 'only term' }] }))).toContain('vocabulary.de')
    expect(reason(withModel({ uncertainties: [''] }))).toContain('uncertainties')
    expect(reason(withModel({ uncertainties: Array.from({ length: PRACTICE_LIMITS.uncertainties + 1 }, () => 'x') }))).toContain('uncertainties')
    const notObject = practiceDataWithModelAnswers()
    notObject.units[0].questions[0].modelAnswer = 'Text'
    expect(reason(notObject)).toContain('muss ein Objekt sein')
  })

  it('audioRange: endliche Sekunden, start < ende, innerhalb der Grenze; fehlt sie, ist das erlaubt', () => {
    expect(reason(withModel({ audioRange: { startSeconds: 5, endSeconds: 5 } }))).toContain('audioRange')
    expect(reason(withModel({ audioRange: { startSeconds: 9, endSeconds: 3 } }))).toContain('audioRange')
    expect(reason(withModel({ audioRange: { startSeconds: -1, endSeconds: 3 } }))).toContain('audioRange')
    expect(reason(withModel({ audioRange: { startSeconds: 0, endSeconds: Infinity } }))).toContain('audioRange')
    expect(reason(withModel({ audioRange: { startSeconds: 'a', endSeconds: 3 } }))).toContain('audioRange')
    expect(reason(withModel({ audioRange: { startSeconds: 0, endSeconds: PRACTICE_LIMITS.maxAudioSeconds + 1 } }))).toContain('audioRange')
    const data = practiceDataWithModelAnswers()
    delete data.units[0].questions[0].modelAnswer.audioRange
    expect(validatePracticeLibrary(data).units[0].questions[0].modelAnswer).not.toHaveProperty('audioRange')
  })

  it('verwirft unbekannte Felder, laesst Texte unveraendert; die Inhaltsidentitaet (revision) ignoriert Loesungsmaterial', () => {
    const data = withModel({ onclick: 'alert(1)', en: 'A <b>b</b> & c' })
    const model = validatePracticeLibrary(data).units[0].questions[0].modelAnswer
    expect(model).not.toHaveProperty('onclick')
    expect(model.en).toBe('A <b>b</b> & c')
    // Loesungsmaterial gehoert nicht zur Inhaltsidentitaet: nachgelieferte/geaenderte Musterantworten entwerten getippte Antworten nicht.
    const plain = validatePracticeLibrary(practiceData()).units[0].revision
    expect(validatePracticeLibrary(practiceDataWithModelAnswers()).units[0].revision).toBe(plain)
    expect(validatePracticeLibrary(withModel({ en: 'Completely different model answer.' })).units[0].revision).toBe(plain)
    expect(validatePracticeLibrary(practiceDataWithKey()).units[0].revision).toBe(plain)
    // Aber die Fragen selbst gehoeren dazu.
    const changedQuestion = practiceDataWithModelAnswers()
    changedQuestion.units[0].questions[0].text = 'Another question?'
    expect(validatePracticeLibrary(changedQuestion).units[0].revision).not.toBe(plain)
  })

  it('Zeitformat m:ss', () => {
    expect(formatAudioTime(0)).toBe('0:00')
    expect(formatAudioTime(137)).toBe('2:17')
    expect(formatAudioTime(59.9)).toBe('0:59')
    expect(formatAudioTime(600)).toBe('10:00')
  })
})
