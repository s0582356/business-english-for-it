import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ListeningPractice from '../ListeningPractice.vue'
import LearningNavigator from '../LearningNavigator.vue'
import { allModelAnswersVerified, answerKey, hasModelAnswers, hasVerifiedKey, validatePracticeLibrary } from '../../utils/practiceLibrary.js'
import { demoModelAnswer, practiceData, practiceDataWithKey, practiceDataWithModelAnswers } from '../../utils/__tests__/practiceTestHelpers.js'

const TRACK = { fileName: 'demo-track.mp3', url: 'blob:demo' }
const unitOf = (data) => validatePracticeLibrary(data).units[0]
const button = (wrapper, text) => wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
const setReady = (audio, readyState) => Object.defineProperty(audio, 'readyState', { value: readyState, configurable: true })
const mountL = (data, props = {}) => mount(ListeningPractice, { props: { unit: unitOf(data), track: TRACK, answers: {}, ...props } })
const header = (wrapper) => wrapper.get('.navigator-heading .practice-badge').text()

// Drei Fragen; jede Frage bekommt Status und Musterantwort nach den Vorgaben (undefined = keine Musterantwort).
function withStatuses(statuses, key = false) {
  const data = key ? practiceDataWithKey() : practiceData()
  data.units[0].questions = data.units[0].questions.map((question, index) => (statuses[index] === undefined ? question : { ...question, modelAnswer: demoModelAnswer(index + 1, { status: statuses[index] }) }))
  return data
}
const MACHINE = 'machine-transcript'
const NO_KEY = 'Übung ohne verifizierten Lösungsschlüssel'

function card(data) {
  const wrapper = mount(LearningNavigator, { props: { libraryByAreaId: { 'test-area': { library: { areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L1', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S1', items: [] }] }] } } }, selectedAreaId: 'test-area', selectedLessonId: 'l1', practiceEntry: { library: validatePracticeLibrary(data) } } })
  return wrapper.findAll('.practice-card')[0].text()
}

beforeEach(() => { HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve()) })

describe('B-05 (082): Lernmusterantwort ist kein Loesungsschluessel – Testmatrix', () => {
  it('Hinweissaetze sind durch ein Leerzeichen getrennt (nicht zusammengeklebt)', () => {
    expect(header(mountL(withStatuses([MACHINE, MACHINE, MACHINE])))).toMatch(/Hören\. Für 3 von 3 Fragen/)
    expect(header(mountL(withStatuses(['verified', 'verified', 'verified'])))).toMatch(/Hören\. Für alle 3 Fragen/)
    expect(header(mountL(withStatuses([MACHINE, MACHINE, MACHINE], true)))).toMatch(/Antwortversuch\. Für 3 von 3 Fragen/)
  })

  it('1. alle machine-transcript, kein Schluessel', () => {
    const data = withStatuses([MACHINE, MACHINE, MACHINE])
    expect(hasVerifiedKey(unitOf(data))).toBe(false)
    expect(header(mountL(data))).toContain(NO_KEY)
    expect(header(mountL(data))).toContain('Für 3 von 3 Fragen gibt es eine Lernmusterantwort')
    expect(card(data)).toContain('ohne Lösungsschlüssel · mit Lernmusterantworten')
  })

  it('2. KRITISCH: alle verified, aber weder reference noch keySource -> Schluessel bleibt "fehlend", Lernmusterantworten werden gezeigt', async () => {
    const data = withStatuses(['verified', 'verified', 'verified'])
    const unit = unitOf(data)
    expect(allModelAnswersVerified(unit)).toBe(true)
    expect(hasVerifiedKey(unit)).toBe(false) // modelAnswer ersetzt hasVerifiedKey nie
    expect(unit).not.toHaveProperty('keySource')
    expect(unit.questions.some((question) => 'reference' in question)).toBe(false)
    const wrapper = mountL(data)
    expect(header(wrapper)).toContain(NO_KEY)
    expect(header(wrapper)).toContain('Für alle 3 Fragen gibt es eine als geprüft markierte Lernmusterantwort')
    expect(header(wrapper)).toContain('Eine Lernmusterantwort ist kein Lösungsschlüssel.')
    expect(header(wrapper)).not.toContain('Mit Musterlösung (Quelle')
    expect(wrapper.get('.navigator-heading .practice-badge').classes()).not.toContain('practice-badge-verified')
    expect(card(data)).toContain('ohne Lösungsschlüssel · mit Lernmusterantworten')
    // individueller Pruefstatus je Frage und weiterhin verborgen/freiwillig
    for (let n = 1; n <= 3; n++) {
      expect(wrapper.find('.practice-solution-body').exists()).toBe(false)
      await button(wrapper, 'Musterlösung anzeigen').trigger('click')
      expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('als geprüft markiert')
      expect(wrapper.get('.practice-solution-en').text()).toBe(`Demo model answer ${n} in English.`)
      if (n < 3) await button(wrapper, 'Nächste Frage').trigger('click')
    }
    // kein Bewertungsversprechen
    expect(wrapper.text()).not.toMatch(/richtig|falsch|korrekt|bewertet:|Punkte/i)
    expect(button(wrapper, 'prüfen')).toBeFalsy()
    expect(wrapper.find('.practice-key').exists()).toBe(false)
  })

  it('3. gemischte Status: weder pauschal maschinell noch pauschal geprueft; Schluessel fehlt weiter', async () => {
    const data = withStatuses([MACHINE, 'verified', MACHINE])
    const wrapper = mountL(data)
    expect(header(wrapper)).toContain(NO_KEY)
    expect(header(wrapper)).toContain('Für 3 von 3 Fragen')
    expect(header(wrapper)).not.toMatch(/maschinellen Transkription|Für alle/)
    expect(card(data)).toContain('ohne Lösungsschlüssel')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('maschinellen Transkription')
    await button(wrapper, 'Nächste Frage').trigger('click')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('als geprüft markiert')
  })

  it('4. nur eine von drei Fragen mit Musterantwort (auch wenn sie "verified" ist)', () => {
    for (const status of [MACHINE, 'verified']) {
      const data = withStatuses([undefined, status, undefined])
      expect(header(mountL(data))).toContain('Für 1 von 3 Fragen gibt es eine Lernmusterantwort')
      expect(header(mountL(data))).not.toContain('Für alle')
      expect(header(mountL(data))).toContain(NO_KEY)
      expect(card(data)).toContain('ohne Lösungsschlüssel · mit Lernmusterantworten')
    }
  })

  it('5. keine Musterantwort: nur der bisherige Hinweis, Karte ohne "Lernmusterantworten"', () => {
    const data = withStatuses([undefined, undefined, undefined])
    expect(hasModelAnswers(unitOf(data))).toBe(false)
    expect(header(mountL(data))).toContain(NO_KEY)
    expect(header(mountL(data))).not.toMatch(/Lernmusterantwort|Für \d+ von/)
    expect(card(data)).toContain('ohne Lösungsschlüssel')
    expect(card(data)).not.toContain('Lernmusterantworten')
  })

  it('6. tatsaechlich vorhandener verifizierter Schluessel (reference + keySource), keine Lernmusterantworten', () => {
    const data = withStatuses([undefined, undefined, undefined], true)
    expect(hasVerifiedKey(unitOf(data))).toBe(true)
    expect(header(mountL(data))).toContain('Mit Musterlösung (Quelle: Demo key source)')
    expect(header(mountL(data))).not.toContain(NO_KEY)
    expect(mountL(data).get('.navigator-heading .practice-badge').classes()).toContain('practice-badge-verified')
    expect(card(data)).not.toContain('ohne Lösungsschlüssel')
  })

  it('7. verifizierter Schluessel UND Lernmusterantworten gleichzeitig: beide Konzepte nebeneinander, jedes mit eigener Regel', async () => {
    for (const statuses of [[MACHINE, MACHINE, MACHINE], ['verified', 'verified', 'verified']]) {
      const data = withStatuses(statuses, true)
      const wrapper = mountL(data)
      expect(header(wrapper)).toContain('Mit Musterlösung (Quelle: Demo key source)')
      expect(header(wrapper)).toContain(statuses[0] === 'verified' ? 'Für alle 3 Fragen' : 'Für 3 von 3 Fragen')
      expect(header(wrapper)).not.toContain(NO_KEY)
      expect(card(data)).not.toContain('ohne Lösungsschlüssel')
      expect(card(data)).toContain('mit Lernmusterantworten')
      const toggles = wrapper.findAll('button').filter((candidate) => candidate.text().includes('Musterlösung anzeigen'))
      expect(toggles).toHaveLength(2)
      expect(toggles[0].attributes('disabled')).toBeUndefined() // Lernmusterantwort: frei
      expect(toggles[1].attributes('disabled')).toBeDefined() // Schluessel: erst nach eigener Antwort
    }
  })

  it('8. Upgrade von machine-transcript auf verified ohne reference/keySource: Kennzeichnung wechselt, Schluessel bleibt fehlend, Antworten bleiben', async () => {
    const before = withStatuses([MACHINE, MACHINE, MACHINE])
    const wrapper = mountL(before)
    const unit = unitOf(before)
    const answers = { [answerKey(unit, 'q1')]: 'MY ANSWER' }
    await wrapper.setProps({ answers })
    expect(header(wrapper)).toContain('Für 3 von 3 Fragen')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('maschinellen Transkription')
    const after = { ...withStatuses(['verified', 'verified', 'verified']), libraryVersion: 2 }
    await wrapper.setProps({ unit: unitOf(after) })
    expect(unitOf(after).revision).toBe(unit.revision) // Loesungsmaterial gehoert nicht zur Antwortidentitaet
    expect(header(wrapper)).toContain('Für alle 3 Fragen gibt es eine als geprüft markierte Lernmusterantwort')
    expect(header(wrapper)).toContain(NO_KEY)
    expect(hasVerifiedKey(unitOf(after))).toBe(false)
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('als geprüft markiert')
    expect(wrapper.get('textarea').element.value).toBe('MY ANSWER')
    expect(card(after)).toContain('ohne Lösungsschlüssel')
  })

  it('Quelltext-Wache: keine Oberflaechen-Entscheidung ueber den Schluessel durch Lernmusterantworten', () => {
    for (const file of ['src/components/LearningNavigator.vue', 'src/components/ListeningPractice.vue']) {
      const source = readFileSync(resolve(__dirname, '../../../', file), 'utf8')
      expect(source, file).not.toMatch(/hasVerifiedKey\([^)]*\)\s*\|\|\s*allModelAnswersVerified/)
      expect(source, file).not.toMatch(/allModelAnswersVerified\([^)]*\)\s*\|\|\s*hasVerifiedKey/)
    }
    const navigator = readFileSync(resolve(__dirname, '../LearningNavigator.vue'), 'utf8')
    expect(navigator).not.toContain('allModelAnswersVerified') // der Navigator nutzt fuer "ohne Loesungsschluessel" nur hasVerifiedKey
  })
})

describe('B-02 (082): vorgemerkter Sprung haengt an der Bindung, nicht an der Objektreferenz', () => {
  const withStart = (start, end = start + 7) => {
    const data = practiceDataWithModelAnswers()
    data.units[0].questions[0].modelAnswer = demoModelAnswer(1, { audioRange: { startSeconds: start, endSeconds: end } })
    return data
  }
  async function pending(data = withStart(10)) {
    const wrapper = mountL(data)
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const audio = wrapper.get('audio').element
    setReady(audio, 0)
    audio.currentTime = 0
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    return { wrapper, audio }
  }
  const metadata = (audio) => audio.dispatchEvent(new Event('loadedmetadata'))

  it('KRITISCH: neues Unit-Objekt mit identischer Bedeutung (z. B. neue Bibliotheksversion): der Sprung auf 10 s findet statt', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })

  it('mehrfach neue, bedeutungsgleiche Objekte hintereinander: Sprung bleibt; ein spaeteres Aufheben der Gleichheit verwirft ihn', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 3 }) })
    await wrapper.setProps({ unit: unitOf({ ...withStart(80), libraryVersion: 4 }) }) // jetzt aendert sich die Zeitmarke
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('Startzeit 10 -> 80: alter Sprung verworfen (urspruengliche Codex-Reproduktion bleibt geschlossen)', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(80), libraryVersion: 2 }) })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
    expect(audio.currentTime).not.toBe(10)
  })

  it('geaenderte Frage-ID: Sprung verworfen', async () => {
    const { wrapper, audio } = await pending()
    const renamed = withStart(10); renamed.libraryVersion = 2; renamed.units[0].questions[0].questionId = 'q1-renamed'
    await wrapper.setProps({ unit: unitOf(renamed) })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('tatsaechlich andere Bibliothek/Uebung (andere Fragen, gleiche Zeitmarke): Sprung verworfen; eigene Antwort unberuehrt', async () => {
    const { wrapper, audio } = await pending()
    const other = withStart(10); other.libraryVersion = 2; other.libraryId = 'other-library'; other.units[0].questions[0].text = 'A completely different question?'
    await wrapper.setProps({ unit: unitOf(other) })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
    expect(wrapper.emitted('answer')).toBeUndefined()
  })

  it('geaenderte Audio-URL: Sprung verworfen', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ track: { fileName: 'demo-track.mp3', url: 'blob:replaced' } })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('gleiche URL, aber neues Track-Objekt: kein Austausch, Sprung bleibt', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ track: { ...TRACK } })
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })

  it('geaenderter Zeitbereich (nur das Ende): bewusst als andere Hoerstelle gewertet, Sprung verworfen; neuer Klick wirkt', async () => {
    const { wrapper, audio } = await pending(withStart(10, 17))
    await wrapper.setProps({ unit: unitOf({ ...withStart(10, 25), libraryVersion: 2 }) })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
    setReady(audio, 0)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })

  it('nach einem Abbruch funktioniert ein erneuter gueltiger Klick; loadedmetadata nach dem Abbruch springt nicht', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(80), libraryVersion: 2 }) })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
    setReady(audio, 0)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    metadata(audio)
    expect(audio.currentTime).toBe(80)
    audio.currentTime = 33
    metadata(audio) // Listener ist abgebaut
    expect(audio.currentTime).toBe(33)
  })

  it('mehrere schnelle Klicks mit zwischenzeitlicher bedeutungsgleicher Aktualisierung: genau ein Listener wirkt, nur der letzte Sprung', async () => {
    const { wrapper, audio } = await pending()
    const add = vi.spyOn(audio, 'addEventListener')
    const remove = vi.spyOn(audio, 'removeEventListener')
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    const adds = add.mock.calls.filter(([type]) => type === 'loadedmetadata').length
    const removes = remove.mock.calls.filter(([type]) => type === 'loadedmetadata').length
    expect(adds).toBe(2)
    expect(removes).toBe(2) // jeder neue Klick entfernt den vorherigen Listener
    metadata(audio)
    expect(audio.currentTime).toBe(10)
    expect(remove.mock.calls.filter(([type]) => type === 'loadedmetadata').length).toBe(3)
  })

  it('Fragewechsel verwirft den Sprung auch nach bedeutungsgleicher Aktualisierung', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    await button(wrapper, 'Nächste Frage').trigger('click')
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('Verwerfen durch den Watcher entfernt den Listener sofort (kein Rest)', async () => {
    const { wrapper, audio } = await pending()
    const remove = vi.spyOn(audio, 'removeEventListener')
    await wrapper.setProps({ unit: unitOf({ ...withStart(80), libraryVersion: 2 }) })
    expect(remove.mock.calls.filter(([type]) => type === 'loadedmetadata')).toHaveLength(1)
  })

  it('Unmount: Listener und vorgemerkte Aktion sind entfernt, auch nach bedeutungsgleicher Aktualisierung', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    const remove = vi.spyOn(audio, 'removeEventListener')
    wrapper.unmount()
    expect(remove.mock.calls.some(([type]) => type === 'loadedmetadata')).toBe(true)
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('B-01 aus Auftrag 080 bleibt geschlossen: Wiedergabefehler ueberlebt loadedmetadata bei erhaltenem Sprung', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    await wrapper.vm.$nextTick(); await new Promise((resolve) => setTimeout(resolve, 0)); await wrapper.vm.$nextTick()
    expect(wrapper.get('[role="alert"]').text()).toContain('Wiedergabe konnte nicht gestartet werden')
    metadata(audio)
    await wrapper.vm.$nextTick()
    expect(audio.currentTime).toBe(10)
    expect(wrapper.get('[role="alert"]').text()).toContain('Wiedergabe konnte nicht gestartet werden')
  })
})
