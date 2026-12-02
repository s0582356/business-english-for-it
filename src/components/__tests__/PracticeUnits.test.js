import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import App from '../../App.vue'
import LearningNavigator from '../LearningNavigator.vue'
import ListeningPractice from '../ListeningPractice.vue'
import PrivateContentImporter from '../PrivateContentImporter.vue'
import WritingPractice from '../WritingPractice.vue'
import { getItemStatus } from '../../utils/progressStorage.js'
import { importLibraryFiles } from '../../utils/libraryImport.js'
import { importPracticeFiles } from '../../utils/practiceImport.js'
import { registerTracks } from '../../utils/practiceAudio.js'
import { PRACTICE_DRAFT_STORAGE_KEY } from '../../utils/practiceDraftStorage.js'
import { answerKey, validatePracticeLibrary } from '../../utils/practiceLibrary.js'
import { jsonFile } from '../../utils/__tests__/coachTestHelpers.js'
import { fakeMp3, practiceData, practiceDataWithKey, withUnit } from '../../utils/__tests__/practiceTestHelpers.js'

const unitsOf = (data = practiceData()) => validatePracticeLibrary(data).units
const quizData = () => ({
  type: 'businessEnglishLibrary', schemaVersion: 1, libraryId: 'quiz-test', libraryVersion: 1, areaId: 'test-area', areaTitle: 'Test Area',
  lessons: [{ lessonId: 'l1', lessonTitle: 'Lesson 1', scenarios: [{ scenarioId: 's1', scenarioTitle: 'Scenario 1', items: [
    { itemId: 'item-a', type: 'choice', prompt: 'Question A?', options: ['Yes', 'No'], correctAnswer: 'Yes', explanation: 'E' },
  ] }] }],
})
const button = (wrapper, text) => wrapper.findAll('button').find((candidate) => candidate.text().includes(text))

beforeEach(() => {
  window.localStorage.clear()
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
})

describe('ListeningPractice', () => {
  const mountListening = (props = {}) => mount(ListeningPractice, { props: { unit: unitsOf()[0], track: { fileName: 'demo-track.mp3', url: 'blob:demo' }, answers: {}, ...props } })

  it('zeigt Titel, Original-Anweisung, Kennzeichnung ohne Loesungsschluessel und die Fragen in Originalreihenfolge', async () => {
    const wrapper = mountListening()
    expect(wrapper.get('h2').text()).toBe('Demo listening')
    expect(wrapper.get('.practice-instruction').text()).toBe('Demo instruction: listen and answer.')
    expect(wrapper.get('.practice-badge').text()).toContain('ohne verifizierten Lösungsschlüssel')
    expect(wrapper.get('.practice-question-text').text()).toBe('Demo question one?')
    await button(wrapper, 'Nächste Frage').trigger('click')
    expect(wrapper.get('.practice-question-text').text()).toBe('Demo question two?')
    await button(wrapper, 'Nächste Frage').trigger('click')
    expect(wrapper.get('.practice-question-text').text()).toBe('Demo question three?')
    expect(button(wrapper, 'Nächste Frage').attributes('disabled')).toBeDefined()
    await button(wrapper, 'Vorherige Frage').trigger('click')
    expect(wrapper.get('.practice-question-text').text()).toBe('Demo question two?')
    expect(wrapper.findAll('.practice-chip')).toHaveLength(3)
  })

  it('kennzeichnet bearbeitete und offene Fragen und zaehlt mit', async () => {
    const wrapper = mountListening({ answers: { [answerKey(unitsOf()[0], 'q1')]: 'my answer', [answerKey(unitsOf()[0], 'q3')]: '   ' } })
    expect(wrapper.get('.practice-progress').text()).toBe('1 von 3 Fragen bearbeitet')
    const chips = wrapper.findAll('.practice-chip')
    expect(chips.map((chip) => chip.attributes('aria-label'))).toEqual(['Frage 1, bearbeitet', 'Frage 2, offen', 'Frage 3, offen'])
    expect(chips[0].classes()).toContain('practice-chip-done')
    expect(chips[0].attributes('aria-current')).toBe('step')
    await chips[2].trigger('click')
    expect(wrapper.get('.practice-question .eyebrow').text()).toContain('Frage 3 von 3 · offen')
  })

  it('meldet Antworten nach oben (Speicher liegt in der App) und zeigt vorhandene Antworten an', async () => {
    const wrapper = mountListening({ answers: { [answerKey(unitsOf()[0], 'q1')]: 'stored' } })
    expect(wrapper.get('textarea').element.value).toBe('stored')
    await wrapper.get('textarea').setValue('new text')
    expect(wrapper.emitted('answer')[0][0]).toEqual({ key: answerKey(unitsOf()[0], 'q1'), value: 'new text' })
  })

  it('spielt die Aufnahme lokal ab: Abspielleiste, Von vorn, 10 s zurueck', async () => {
    const wrapper = mountListening()
    const audio = wrapper.get('audio')
    expect(audio.attributes('src')).toBe('blob:demo')
    expect(audio.attributes('controls')).toBeDefined()
    audio.element.currentTime = 42
    await button(wrapper, 'Von vorn').trigger('click')
    expect(audio.element.currentTime).toBe(0)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    audio.element.currentTime = 42
    await button(wrapper, '10 s zurück').trigger('click')
    expect(audio.element.currentTime).toBe(32)
    audio.element.currentTime = 4
    await button(wrapper, '10 s zurück').trigger('click')
    expect(audio.element.currentTime).toBe(0)
  })

  it('ohne MP3: klarer Hinweis, Fragen bleiben bearbeitbar, kein Audio-Element', async () => {
    const wrapper = mountListening({ track: null })
    expect(wrapper.find('audio').exists()).toBe(false)
    expect(wrapper.get('.practice-missing').text()).toContain('demo-track.mp3')
    expect(wrapper.get('.practice-missing').text()).toContain('nicht geladen')
    await wrapper.get('textarea').setValue('still works')
    expect(wrapper.emitted('answer')).toHaveLength(1)
  })

  it('keine automatische Bewertung ohne Schluessel: weder richtig/falsch noch Musterloesung', async () => {
    const wrapper = mountListening({ answers: { 'listen-1:q1': 'anything' } })
    expect(wrapper.text()).not.toMatch(/richtig|falsch|korrekt|Musterlösung/i)
    expect(wrapper.find('.practice-key').exists()).toBe(false)
    expect(wrapper.find('.feedback-correct, .feedback-wrong, .answer-correct, .answer-wrong').exists()).toBe(false)
  })

  it('Begriffe aus den Fragen stehen in einem einklappbaren Bereich', () => {
    const wrapper = mountListening()
    expect(wrapper.get('.practice-terms summary').text()).toContain('Begriffe')
    expect(wrapper.findAll('.practice-terms li').map((item) => item.text())).toEqual(['demo term a', 'demo term b'])
  })

  it('mit verifiziertem Schluessel: Musterloesung erst nach eigenem Antwortversuch und nur auf Klick', async () => {
    const unit = unitsOf(practiceDataWithKey())[0]
    const wrapper = mountListening({ unit, answers: {} })
    expect(wrapper.get('.practice-badge').text()).toContain('Demo key source')
    expect(wrapper.html()).not.toContain('Demo reference 1.')
    const reveal = () => button(wrapper, 'Musterlösung')
    expect(reveal().attributes('disabled')).toBeDefined()
    expect(wrapper.get('.practice-key').text()).toContain('Schreibe zuerst deine eigene Antwort')
    await wrapper.setProps({ answers: { [answerKey(unit, 'q1')]: 'mine' } })
    expect(reveal().attributes('disabled')).toBeUndefined()
    expect(wrapper.html()).not.toContain('Demo reference 1.')
    await reveal().trigger('click')
    expect(wrapper.get('.practice-reference').text()).toBe('Demo reference 1.')
    await button(wrapper, 'Nächste Frage').trigger('click')
    expect(wrapper.html()).not.toContain('Demo reference 1.') // gilt nur fuer diese Frage
    expect(wrapper.html()).not.toContain('Demo reference 2.')
  })

  it('stellt Texte aus den Daten nur als Text dar (kein HTML)', () => {
    const data = practiceData()
    data.units[0].questions[0].text = '<img src=x onerror="window.__pwnedPractice=1">'
    const wrapper = mountListening({ unit: unitsOf(data)[0] })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('.practice-question-text').text()).toBe('<img src=x onerror="window.__pwnedPractice=1">')
    expect(window.__pwnedPractice).toBeUndefined()
  })
})

describe('WritingPractice', () => {
  const mountWriting = (state = {}) => mount(WritingPractice, { props: { unit: unitsOf()[1], state } })

  it('zeigt Originalaufgabe, Textfeld, Wortzaehler mit Ziel und die Selbst-Checkliste (ohne Bewertung)', async () => {
    const wrapper = mountWriting()
    expect(wrapper.get('.practice-instruction').text()).toBe('Demo task: write a short text.')
    expect(wrapper.get('.practice-words').text()).toBe('Noch kein Text. Ziel: ungefähr 10 Wörter.')
    expect(wrapper.findAll('.practice-check').map((label) => label.text())).toEqual(['Demo check one', 'Demo check two'])
    expect(wrapper.text()).toContain('keine automatische Bewertung')
  })

  it('zaehlt Woerter live und nennt Abstand zum Ziel; Ueberschreitung blockiert nichts', async () => {
    const wrapper = mountWriting()
    await wrapper.get('textarea').setValue('one two three')
    expect(wrapper.emitted('update').at(-1)[0]).toEqual({ text: 'one two three' })
    await wrapper.setProps({ state: { text: 'one two three' } })
    expect(wrapper.get('.practice-words').text()).toBe('3 Wörter – noch 7 bis ungefähr 10.')
    await wrapper.setProps({ state: { text: 'a b c d e f g h i j' } })
    expect(wrapper.get('.practice-words').text()).toBe('10 Wörter – das Ziel von ungefähr 10 ist erreicht.')
    await wrapper.setProps({ state: { text: 'a b c d e f g h i j k l' } })
    expect(wrapper.get('.practice-words').text()).toBe('12 Wörter – 2 mehr als das Ziel von ungefähr 10.')
  })

  it('Checkliste: Haken werden gemeldet und bleiben im uebergebenen Zustand', async () => {
    const wrapper = mountWriting({ text: 'abc', checks: { 1: true } })
    const boxes = wrapper.findAll('input[type="checkbox"]')
    expect(boxes.map((box) => box.element.checked)).toEqual([false, true])
    await boxes[0].setValue(true)
    expect(wrapper.emitted('update')[0][0]).toEqual({ checks: { 0: true } }) // nur die Teiländerung
  })
})

describe('Navigator: Uebungen in der Lektion', () => {
  const mountNav = (props = {}) => mount(LearningNavigator, {
    props: {
      libraryByAreaId: { 'test-area': { library: { areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L1', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S1', items: [] }] }] } } },
      selectedGroupId: null, selectedAreaId: 'test-area', selectedLessonId: 'l1', ...props,
    },
  })

  it('zeigt die Uebungen der Lektion mit Status der Aufnahme und oeffnet sie', async () => {
    const entry = { library: validatePracticeLibrary(practiceData()) }
    const wrapper = mountNav({ practiceEntry: entry, practiceTracks: {} })
    const cards = wrapper.findAll('.practice-card')
    expect(cards.map((card) => card.get('strong').text())).toEqual(['Demo listening', 'Demo writing'])
    expect(cards[0].text()).toContain('3 Fragen')
    expect(cards[0].text()).toContain('Aufnahme noch nicht geladen')
    expect(cards[0].text()).toContain('ohne Lösungsschlüssel')
    expect(cards[1].text()).toContain('ungefähr 10 Wörter')
    await cards[0].get('button').trigger('click')
    expect(wrapper.emitted('open-practice')[0]).toEqual(['listen-1'])
    await wrapper.setProps({ practiceTracks: { 'demo-track.mp3': { url: 'blob:x' } } })
    expect(wrapper.findAll('.practice-card')[0].text()).toContain('Aufnahme geladen')
  })

  it('ohne Uebungs-Datei oder fuer andere Lektionen: nichts Zusaetzliches, bestehende Szenarien unveraendert', () => {
    expect(mountNav().find('.practice-card').exists()).toBe(false)
    const entry = { library: validatePracticeLibrary(withUnit(withUnit(practiceData(), 0, { lessonId: 'x' }), 1, { lessonId: 'x' })) }
    const wrapper = mountNav({ practiceEntry: entry })
    expect(wrapper.find('.practice-card').exists()).toBe(false)
    expect(wrapper.findAll('.scenario-card')).toHaveLength(1)
  })
})

describe('App: Uebungen im Ablauf', () => {
  let quizRegistry
  beforeAll(async () => { quizRegistry = await importLibraryFiles([jsonFile(quizData(), 'quiz.json')]) })
  const REAL = { ListeningPractice: false, WritingPractice: false, LearningNavigator: false }
  const importerOf = (wrapper) => wrapper.findComponent({ name: 'PrivateContentImporter' })
  const navigator = (wrapper) => wrapper.findComponent({ name: 'LearningNavigator' })

  async function startApp({ practice = practiceData(), track = true } = {}) {
    const wrapper = shallowMount(App, { global: { stubs: REAL } })
    await importerOf(wrapper).vm.$emit('libraries-loaded', quizRegistry)
    if (practice) await importerOf(wrapper).vm.$emit('practice-loaded', await importPracticeFiles([jsonFile(practice, 'u.json')]))
    if (track) await importerOf(wrapper).vm.$emit('practice-audio-loaded', await registerTracks([fakeMp3('demo-track.mp3')], {}, () => 'blob:demo', vi.fn()))
    await flushPromises()
    await navigator(wrapper).vm.$emit('open-area', 'test-area')
    await navigator(wrapper).vm.$emit('open-lesson', 'l1')
    await flushPromises()
    return wrapper
  }

  it('Hoerverstehen oeffnen, Aufnahme abspielbar, Antworten in der Sitzung erhalten (auch nach Verlassen und Wiederoeffnen)', async () => {
    const wrapper = await startApp()
    await navigator(wrapper).vm.$emit('open-practice', 'listen-1')
    await flushPromises()
    expect(wrapper.get('audio').attributes('src')).toBe('blob:demo')
    await wrapper.get('textarea').setValue('answer one')
    await button(wrapper, 'Nächste Frage').trigger('click')
    await wrapper.get('textarea').setValue('answer two')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    expect(wrapper.findComponent({ name: 'LearningNavigator' }).exists()).toBe(true)
    await navigator(wrapper).vm.$emit('open-practice', 'listen-1')
    await flushPromises()
    expect(wrapper.get('.practice-progress').text()).toBe('2 von 3 Fragen bearbeitet')
    expect(wrapper.get('textarea').element.value).toBe('answer one')
  })

  it('Schreibuebung: Text und Haken bleiben in der Sitzung erhalten', async () => {
    const wrapper = await startApp()
    await navigator(wrapper).vm.$emit('open-practice', 'write-1')
    await flushPromises()
    await wrapper.get('textarea').setValue('my short text')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1')
    await flushPromises()
    expect(wrapper.get('textarea').element.value).toBe('my short text')
    expect(wrapper.get('input[type="checkbox"]').element.checked).toBe(true)
    expect(wrapper.get('.practice-words').text()).toContain('3 Wörter')
  })

  it('mehrere Eingaben unmittelbar nacheinander gehen nicht verloren (Teilaenderungen werden gemischt)', async () => {
    const wrapper = await startApp()
    await navigator(wrapper).vm.$emit('open-practice', 'write-1')
    await flushPromises()
    const boxes = wrapper.findAll('input[type="checkbox"]')
    boxes[0].element.checked = true; boxes[0].element.dispatchEvent(new Event('change'))
    boxes[1].element.checked = true; boxes[1].element.dispatchEvent(new Event('change')) // ohne dazwischen neu zu rendern
    const area = wrapper.get('textarea')
    area.element.value = 'quick text'; area.element.dispatchEvent(new Event('input'))
    boxes[1].element.checked = false; boxes[1].element.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(wrapper.findAll('input[type="checkbox"]').map((box) => box.element.checked)).toEqual([true, false])
    expect(wrapper.get('textarea').element.value).toBe('quick text')
  })

  it('speichert nur den revisionsgebundenen Entwurf und beruehrt den Lernfortschritt nicht', async () => {
    const wrapper = await startApp()
    await navigator(wrapper).vm.$emit('open-practice', 'listen-1')
    await flushPromises()
    await wrapper.get('textarea').setValue('private-looking answer text')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    expect(Object.keys(window.localStorage)).toEqual([PRACTICE_DRAFT_STORAGE_KEY])
    expect(window.localStorage.getItem(PRACTICE_DRAFT_STORAGE_KEY)).toContain('private-looking answer text')
    expect(window.sessionStorage.length).toBe(0)
    expect(getItemStatus('test-area', 'item-a')).toBeFalsy()
  })

  it('ohne Aufnahme: Hinweis statt Fehler; ohne Uebungs-Datei: keine Uebungen und Quiz unveraendert', async () => {
    const noTrack = await startApp({ track: false })
    expect(noTrack.findAll('.practice-card')[0].text()).toContain('Aufnahme noch nicht geladen')
    await navigator(noTrack).vm.$emit('open-practice', 'listen-1')
    await flushPromises()
    expect(noTrack.get('.practice-missing').text()).toContain('nicht geladen')
    const none = await startApp({ practice: null, track: false })
    expect(none.find('.practice-card').exists()).toBe(false)
    expect(none.findAll('.scenario-card')).toHaveLength(1)
    expect(none.find('[aria-label="Übungs-Bericht"]').exists()).toBe(false)
  })

  it('Uebungs-Konflikt: keine Uebungen angeboten, Meldung im Bericht, Aufgaben bleiben nutzbar', async () => {
    const wrapper = shallowMount(App, { global: { stubs: REAL } })
    await importerOf(wrapper).vm.$emit('libraries-loaded', quizRegistry)
    await importerOf(wrapper).vm.$emit('practice-loaded', await importPracticeFiles([jsonFile(practiceData(), 'A.json'), jsonFile(withUnit(practiceData(), 0, { title: 'Variante B' }), 'B.json')]))
    await flushPromises()
    expect(wrapper.get('[aria-label="Übungs-Bericht"]').text()).toContain('Konflikt bei den Übungen')
    await navigator(wrapper).vm.$emit('open-area', 'test-area')
    await navigator(wrapper).vm.$emit('open-lesson', 'l1')
    expect(wrapper.find('.practice-card').exists()).toBe(false)
    await navigator(wrapper).vm.$emit('open-practice', 'listen-1')
    await flushPromises()
    expect(wrapper.find('audio').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'LearningNavigator' }).exists()).toBe(true) // bleibt in der Lektion
    expect(wrapper.findAll('.scenario-card')).toHaveLength(1)
  })

  it('Importbericht: fehlerhafte Uebungs-Datei und fehlerhafte MP3 werden deutsch gemeldet', async () => {
    const wrapper = shallowMount(App, { global: { stubs: REAL } })
    await importerOf(wrapper).vm.$emit('practice-loaded', await importPracticeFiles([jsonFile(withUnit(practiceData(), 0, { questions: [] }), 'kaputt.json')]))
    await importerOf(wrapper).vm.$emit('practice-audio-loaded', await registerTracks([new File([new Uint8Array(50)], 'x.mp3', { type: 'audio/mpeg' })], {}, vi.fn(), vi.fn()))
    await flushPromises()
    const report = wrapper.get('[aria-label="Übungs-Bericht"]').text()
    expect(report).toContain('Fehler in kaputt.json')
    expect(report).toContain('Fehler in x.mp3: Datei ist keine gültige MP3-Datei (')
  })
})

describe('Dateiwaehler: Uebungen und MP3', () => {
  async function pick(wrapper, files, expectedEvents) {
    const input = wrapper.get('input[type="file"]')
    Object.defineProperty(input.element, 'files', { value: files, configurable: true })
    await input.trigger('change')
    await vi.waitFor(() => { for (const name of expectedEvents) expect(wrapper.emitted(name)).toBeTruthy() })
  }

  it('liest Quiz-JSON, Uebungs-JSON und MP3 gemeinsam; die MP3 landet nicht im JSON-Import', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:picked')
    URL.revokeObjectURL = vi.fn()
    const wrapper = mount(PrivateContentImporter)
    await pick(wrapper, [fakeMp3('demo-track.mp3'), jsonFile(practiceData(), 'u.json'), jsonFile(quizData(), 'q.json')], ['libraries-loaded', 'practice-loaded', 'practice-audio-loaded'])
    expect(wrapper.emitted('libraries-loaded')[0][0].report.errors).toEqual([])
    expect(wrapper.emitted('libraries-loaded')[0][0].libraryByAreaId['test-area']).toBeTruthy()
    expect(wrapper.emitted('practice-loaded')[0][0].entry.library.libraryId).toBe('test-practice-v1')
    expect(wrapper.emitted('practice-audio-loaded')[0][0].tracks['demo-track.mp3'].url).toBe('blob:picked')
    expect(wrapper.get('input[type="file"]').attributes('accept')).toContain('.mp3')
  })

  it('nur eine MP3: kein JSON-Import, kein Fehler; fehlerhafte Uebungs-Datei beschaedigt die Quiz-Bibliothek nicht', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:picked')
    const only = mount(PrivateContentImporter)
    await pick(only, [fakeMp3('demo-track.mp3')], ['practice-audio-loaded'])
    expect(only.emitted('libraries-loaded')).toBeUndefined()
    expect(only.emitted('practice-loaded')).toBeUndefined()
    const mixed = mount(PrivateContentImporter)
    await pick(mixed, [jsonFile(withUnit(practiceData(), 0, { questions: [] }), 'u.json'), jsonFile(quizData(), 'q.json')], ['libraries-loaded', 'practice-loaded'])
    expect(mixed.emitted('libraries-loaded')[0][0].libraryByAreaId['test-area']).toBeTruthy()
    expect(mixed.emitted('practice-loaded')[0][0].entry).toBeNull()
  })
})

describe('Audio-Fehler (075)', () => {
  const unit = () => unitsOf()[0]
  it('ein Medienfehler der Abspielleiste wird sichtbar gemeldet und verschwindet bei erfolgreichem Laden', async () => {
    const wrapper = mount(ListeningPractice, { props: { unit: unit(), track: { fileName: 'demo-track.mp3', url: 'blob:demo' }, answers: {} } })
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await wrapper.get('audio').trigger('error')
    expect(wrapper.get('[role="alert"]').text()).toContain('konnte nicht geladen oder abgespielt werden')
    await wrapper.get('audio').trigger('loadedmetadata')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('schlaegt play() fehl, erscheint ebenfalls eine Meldung', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('NotSupportedError')))
    const wrapper = mount(ListeningPractice, { props: { unit: unit(), track: { fileName: 'demo-track.mp3', url: 'blob:demo' }, answers: {} } })
    await button(wrapper, 'Von vorn').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Wiedergabe konnte nicht gestartet werden')
  })
})

describe('Inhaltsidentitaet der Uebungen (075)', () => {
  it('die Revision einer Einheit haengt vom gesamten Inhalt ab, nicht von IDs oder Reihenfolge der Schluessel', () => {
    const [a] = unitsOf()
    expect(a.revision).toMatch(/^[0-9a-f]{24}$/)
    expect(unitsOf()[0].revision).toBe(a.revision)
    const reordered = practiceData()
    reordered.units[0] = Object.fromEntries(Object.entries(reordered.units[0]).reverse())
    expect(unitsOf(reordered)[0].revision).toBe(a.revision) // Dateireihenfolge der Felder ist egal
    const changedQuestion = practiceData()
    changedQuestion.units[0].questions[1].text = 'Another question two?'
    expect(unitsOf(changedQuestion)[0].revision).not.toBe(a.revision)
    expect(unitsOf(withUnit(practiceData(), 0, { title: 'Other title' }))[0].revision).not.toBe(a.revision)
    expect(unitsOf(withUnit(practiceData(), 0, { audioFile: 'other.mp3' }))[0].revision).not.toBe(a.revision)
    const upgraded = { ...practiceData(), libraryVersion: 7, libraryId: 'other-id' }
    expect(unitsOf(upgraded)[0].revision).toBe(a.revision) // Version/Bibliothek-ID allein aendern den Unit-Inhalt nicht
    expect(unitsOf()[1].revision).not.toBe(a.revision)
  })

  it('Antwort-Schluessel enthalten die Revision', () => {
    const [listening, writing] = unitsOf()
    expect(answerKey(listening, 'q1')).toBe(`listen-1@${listening.revision}:q1`)
    expect(writing.revision).toBeTruthy()
  })
})

describe('App: Zustandsisolation zwischen Uebungsbibliotheken (075)', () => {
  let quizRegistry
  beforeAll(async () => { quizRegistry = await importLibraryFiles([jsonFile(quizData(), 'quiz.json')]) })
  const REAL = { ListeningPractice: false, WritingPractice: false, LearningNavigator: false }
  const importerOf = (wrapper) => wrapper.findComponent({ name: 'PrivateContentImporter' })
  const navigator = (wrapper) => wrapper.findComponent({ name: 'LearningNavigator' })

  const libraryA = () => practiceData()
  // Gleiche IDs wie A, aber anderer Inhalt (hoehere Version = akzeptierter Wechsel).
  const libraryB = (version = 2) => withUnit(withUnit({ ...practiceData(), libraryVersion: version }, 0, {
    questions: [{ questionId: 'q1', text: 'Completely different question?' }, { questionId: 'q2', text: 'Other two?' }, { questionId: 'q3', text: 'Other three?' }],
  }), 1, { instruction: 'Completely different task.' })

  async function app() {
    const wrapper = shallowMount(App, { global: { stubs: REAL } })
    await importerOf(wrapper).vm.$emit('libraries-loaded', quizRegistry)
    wrapper.__registry = { entry: null, conflict: null }
    return wrapper
  }
  async function load(wrapper, data, name) {
    const result = await importPracticeFiles([jsonFile(data, name)], wrapper.__registry)
    wrapper.__registry = { entry: result.entry, conflict: result.conflict }
    await importerOf(wrapper).vm.$emit('practice-loaded', result)
    await flushPromises()
    return result
  }
  async function openUnit(wrapper, unitId) {
    await navigator(wrapper).vm.$emit('open-area', 'test-area')
    await navigator(wrapper).vm.$emit('open-lesson', 'l1')
    await navigator(wrapper).vm.$emit('open-practice', unitId)
    await flushPromises()
  }
  const leave = async (wrapper) => { await button(wrapper, 'Zurück zur Lektion').trigger('click'); await navigator(wrapper).vm.$emit('back-to-areas'); await flushPromises() }
  const fieldValue = (wrapper) => wrapper.get('textarea').element.value
  async function type(wrapper, text) { await wrapper.get('textarea').setValue(text) }

  it('Reproduktion Codex 074A: Bibliothek B mit gleichen IDs zeigt keine Antworten aus Bibliothek A (Listening und Writing)', async () => {
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'ANSWER FROM A')
    await button(wrapper, 'Nächste Frage').trigger('click'); await type(wrapper, 'SECOND FROM A')
    await leave(wrapper)
    await openUnit(wrapper, 'write-1'); await type(wrapper, 'WRITING FROM A')
    wrapper.findAll('input[type="checkbox"]')[0].setValue(true)
    await leave(wrapper)

    const upgrade = await load(wrapper, libraryB(), 'b.json')
    expect(upgrade.report.upgrades).toHaveLength(1) // akzeptierter Wechsel
    await openUnit(wrapper, 'listen-1')
    expect(wrapper.text()).toContain('Completely different question?')
    expect(fieldValue(wrapper)).toBe('')
    expect(wrapper.get('.practice-progress').text()).toBe('0 von 3 Fragen bearbeitet')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    expect(fieldValue(wrapper)).toBe('')
    expect(wrapper.findAll('input[type="checkbox"]').map((box) => box.element.checked)).toEqual([false, false])
    expect(wrapper.get('.practice-words').text()).toContain('Noch kein Text')
  })

  it('eigene Eingaben in B gehoeren B; kehrt A (gleicher Inhalt) zurueck, sind die Antworten zu A wieder da und nur dort', async () => {
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'ANSWER A')
    await leave(wrapper)
    await load(wrapper, libraryB(2), 'b.json')
    await openUnit(wrapper, 'listen-1'); expect(fieldValue(wrapper)).toBe('')
    await type(wrapper, 'ANSWER B')
    await leave(wrapper)
    await load(wrapper, { ...libraryA(), libraryVersion: 3 }, 'a3.json') // A-Inhalt, hoehere Version
    await openUnit(wrapper, 'listen-1')
    expect(wrapper.text()).toContain('Demo question one?')
    expect(fieldValue(wrapper)).toBe('ANSWER A')
    await leave(wrapper)
    await load(wrapper, libraryB(4), 'b4.json')
    await openUnit(wrapper, 'listen-1')
    expect(fieldValue(wrapper)).toBe('ANSWER B')
  })

  it('Konflikt bei gleichen IDs und anderem Inhalt: keine Uebungen sichtbar; die spaetere Aktivierung von B zeigt nichts aus A', async () => {
    const wrapper = await app()
    const a = await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'ANSWER A')
    await leave(wrapper)
    const conflictB = { ...libraryB(1) } // gleiche libraryVersion, anderer Inhalt -> Konflikt
    const conflict = await load(wrapper, conflictB, 'b-same-version.json')
    expect(conflict.entry).toBeNull()
    expect(conflict.report.conflicts).toHaveLength(1)
    await navigator(wrapper).vm.$emit('open-area', 'test-area'); await navigator(wrapper).vm.$emit('open-lesson', 'l1')
    expect(wrapper.find('.practice-card').exists()).toBe(false)
    await navigator(wrapper).vm.$emit('back-to-areas')
    await load(wrapper, libraryB(5), 'b5.json')
    await openUnit(wrapper, 'listen-1')
    expect(wrapper.text()).toContain('Completely different question?')
    expect(fieldValue(wrapper)).toBe('')
    expect(a.entry).not.toBeNull()
  })

  it('identischer Reimport und Upgrade mit unveraenderten Einheiten behalten die Antworten', async () => {
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'KEEP ME')
    await leave(wrapper)
    const duplicate = await load(wrapper, libraryA(), 'a-copy.json')
    expect(duplicate.report.duplicates).toHaveLength(1)
    await openUnit(wrapper, 'listen-1'); expect(fieldValue(wrapper)).toBe('KEEP ME')
    await leave(wrapper)
    const upgrade = await load(wrapper, { ...libraryA(), libraryVersion: 2 }, 'a2.json') // Einheiten inhaltlich gleich
    expect(upgrade.report.upgrades).toHaveLength(1)
    await openUnit(wrapper, 'listen-1'); expect(fieldValue(wrapper)).toBe('KEEP ME')
  })

  it('fehlgeschlagener Import und reiner MP3-Import loeschen vorhandene Antworten nicht', async () => {
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'STILL HERE')
    await leave(wrapper)
    const bad = await load(wrapper, withUnit(libraryB(9), 0, { questions: [] }), 'kaputt.json')
    expect(bad.report.errors).toHaveLength(1)
    expect(bad.entry).not.toBeNull()
    await importerOf(wrapper).vm.$emit('practice-audio-loaded', await registerTracks([fakeMp3('demo-track.mp3')], {}, () => 'blob:demo', vi.fn(), async () => 'ok'))
    await flushPromises()
    await openUnit(wrapper, 'listen-1')
    expect(fieldValue(wrapper)).toBe('STILL HERE')
    expect(wrapper.get('audio').attributes('src')).toBe('blob:demo')
  })

  it('Listening und Writing haben getrennte Zustaende; keine Vermischung beim Wechsel', async () => {
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'LISTENING TEXT')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    expect(fieldValue(wrapper)).toBe('')
    await type(wrapper, 'WRITING TEXT')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'listen-1'); await flushPromises()
    expect(fieldValue(wrapper)).toBe('LISTENING TEXT')
  })

  it('stellt Listening- und Writing-Freitext nach einem vollstaendigen App-Reload wieder her', async () => {
    let wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'LISTENING AFTER RELOAD')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    await type(wrapper, 'WRITING AFTER RELOAD')
    wrapper.findAll('input[type="checkbox"]')[0].setValue(true)
    wrapper.unmount()

    wrapper = await app()
    await load(wrapper, libraryA(), 'a-reloaded.json')
    await openUnit(wrapper, 'listen-1')
    expect(fieldValue(wrapper)).toBe('LISTENING AFTER RELOAD')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    expect(fieldValue(wrapper)).toBe('WRITING AFTER RELOAD')
    expect(wrapper.findAll('input[type="checkbox"]')[0].element.checked).toBe(false) // kein Freitextentwurf
  })

  it('ordnet gespeicherte Entwuerfe keiner geaenderten Aufgabenrevision zu', async () => {
    let wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'ONLY REVISION A')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    await type(wrapper, 'WRITING REVISION A')
    wrapper.unmount()

    wrapper = await app()
    await load(wrapper, libraryB(), 'b.json')
    await openUnit(wrapper, 'listen-1'); expect(fieldValue(wrapper)).toBe('')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    expect(fieldValue(wrapper)).toBe('')
  })

  it('verschwindet die geoeffnete Einheit durch einen akzeptierten Wechsel, geht die App sicher zur Startansicht', async () => {
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'write-1')
    expect(wrapper.find('.practice-view').exists()).toBe(true)
    // Der Dateiwaehler existiert nur in der Startansicht; der Handler wird daher direkt mit dem Importergebnis aufgerufen.
    const withoutWriting = { ...libraryB(2), units: [libraryB(2).units[0]] }
    const result = await importPracticeFiles([jsonFile(withoutWriting, 'b-no-writing.json')], wrapper.__registry)
    wrapper.vm.onPracticeLoaded(result)
    await flushPromises()
    expect(wrapper.find('.practice-view').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'PrivateContentImporter' }).exists()).toBe(true)
  })

  it('Entwurfspeicher bleibt vom Lernfortschritt getrennt', async () => {
    window.localStorage.clear()
    const wrapper = await app()
    await load(wrapper, libraryA(), 'a.json')
    await openUnit(wrapper, 'listen-1'); await type(wrapper, 'x')
    await leave(wrapper)
    await load(wrapper, libraryB(2), 'b.json')
    expect(window.localStorage.length).toBe(1)
    expect(window.localStorage.getItem(PRACTICE_DRAFT_STORAGE_KEY)).toContain('x')
    expect(getItemStatus('test-area', 'item-a')).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
  })
})

describe('Importer: Auswahlen werden nacheinander verarbeitet (075)', () => {
  it('eine langsame aeltere Auswahl ueberschreibt keine neuere: Ergebnis entspricht der Auswahlreihenfolge', async () => {
    const wrapper = shallowMount(App, { global: { stubs: { PrivateContentImporter: false } } })
    const input = wrapper.get('input[type="file"]')
    const setFiles = (files) => Object.defineProperty(input.element, 'files', { value: files, configurable: true })
    const slow = jsonFile(practiceData(), 'v1.json')
    const originalText = slow.text.bind(slow)
    slow.text = () => new Promise((resolve) => setTimeout(() => resolve(originalText()), 80)) // erste Auswahl ist langsam
    const fast = jsonFile({ ...practiceData(), libraryVersion: 2 }, 'v2.json')
    setFiles([slow]); await input.trigger('change')
    setFiles([fast]); await input.trigger('change') // zweite Auswahl, bevor die erste fertig ist
    await vi.waitFor(() => expect(wrapper.text()).toContain('aktualisiert auf Version 2'), { timeout: 3000 })
    const report = wrapper.get('[aria-label="Übungs-Bericht"]').text()
    expect(report).not.toContain('Übungen geladen: v2.json') // v2 war nie "frisch geladen": es lief nach v1 als Upgrade
    expect(report).toContain('aktualisiert auf Version 2')
  })
})
