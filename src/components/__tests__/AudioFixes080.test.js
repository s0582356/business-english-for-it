import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import App from '../../App.vue'
import ListeningPractice from '../ListeningPractice.vue'
import LearningNavigator from '../LearningNavigator.vue'
import { importLibraryFiles } from '../../utils/libraryImport.js'
import { importPracticeFiles } from '../../utils/practiceImport.js'
import { registerTracks } from '../../utils/practiceAudio.js'
import { validatePracticeLibrary } from '../../utils/practiceLibrary.js'
import { jsonFile } from '../../utils/__tests__/coachTestHelpers.js'
import { demoModelAnswer, fakeMp3, practiceData, practiceDataWithKey, practiceDataWithModelAnswers } from '../../utils/__tests__/practiceTestHelpers.js'

const unitOf = (data = practiceDataWithModelAnswers()) => validatePracticeLibrary(data).units[0]
const TRACK = { fileName: 'demo-track.mp3', url: 'blob:demo' }
const mountL = (props = {}) => mount(ListeningPractice, { props: { unit: unitOf(), track: TRACK, answers: {}, ...props } })
const button = (wrapper, text) => wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
const alertText = (wrapper) => wrapper.find('[role="alert"]').exists() ? wrapper.get('[role="alert"]').text() : null
const setReady = (audio, readyState) => Object.defineProperty(audio, 'readyState', { value: readyState, configurable: true })
const PLAY_MSG = 'Die Wiedergabe konnte nicht gestartet werden'
const settle = async (wrapper) => { await flushPromises(); await wrapper.vm.$nextTick() }

// Modellantworten mit eigener Zeitmarke (Frage 1: ab Sekunde 10 bzw. 80).
const withStart = (start, extra = {}) => {
  const data = practiceDataWithModelAnswers()
  data.units[0].questions[0].modelAnswer = demoModelAnswer(1, { audioRange: { startSeconds: start, endSeconds: start + 7 }, ...extra })
  return data
}

beforeEach(() => {
  window.localStorage.clear()
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
})

describe('B-01: Wiedergabefehler und loadedmetadata', () => {
  it('Reproduktion: play() schlaegt ohne Metadaten fehl -> Meldung -> loadedmetadata -> Meldung bleibt', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('NotAllowedError')))
    const wrapper = mountL()
    const audio = wrapper.get('audio').element
    setReady(audio, 0)
    await button(wrapper, 'Von vorn').trigger('click')
    await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG)
    audio.dispatchEvent(new Event('loadedmetadata'))
    await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG)
    audio.dispatchEvent(new Event('loadedmetadata'))
    await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG) // auch wiederholte Metadatenereignisse loeschen ihn nicht
  })

  it('der Wiedergabefehler verschwindet nach einem erfolgreichen play()', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const wrapper = mountL()
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG)
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    expect(alertText(wrapper)).toBeNull()
  })

  it('der Wiedergabefehler verschwindet, wenn die Wiedergabe ueber die Abspielleiste tatsaechlich laeuft (playing)', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const wrapper = mountL()
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG)
    wrapper.get('audio').element.dispatchEvent(new Event('playing'))
    await settle(wrapper)
    expect(alertText(wrapper)).toBeNull()
  })

  it('Lade- und Wiedergabefehler sind getrennt: loadedmetadata loescht nur den Ladefehler', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const wrapper = mountL()
    const audio = wrapper.get('audio').element
    audio.dispatchEvent(new Event('error')); await settle(wrapper)
    expect(alertText(wrapper)).toContain('konnte nicht geladen oder abgespielt werden')
    audio.dispatchEvent(new Event('loadedmetadata')); await settle(wrapper)
    expect(alertText(wrapper)).toBeNull() // Ladefehler erledigt
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    audio.dispatchEvent(new Event('error')); await settle(wrapper)
    audio.dispatchEvent(new Event('loadedmetadata')); await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG) // Wiedergabefehler bleibt
  })

  it('echter Austausch der Aufnahme (neue URL) loescht Lade- und Wiedergabefehler; derselbe Wert nicht', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const wrapper = mountL()
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    wrapper.get('audio').element.dispatchEvent(new Event('error')); await settle(wrapper)
    await wrapper.setProps({ track: { ...TRACK } }) // gleiche URL, neues Objekt: kein Austausch
    expect(alertText(wrapper)).not.toBeNull() // Meldung bleibt (der Ladefehler steht vor dem Wiedergabefehler)
    await wrapper.setProps({ track: { fileName: 'demo-track.mp3', url: 'blob:replaced' } })
    await settle(wrapper)
    expect(alertText(wrapper)).toBeNull()
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    expect(alertText(wrapper)).toContain(PLAY_MSG) // ein neuer Fehler mit der neuen Aufnahme wird wieder gemeldet
  })

  it('ein spaet eintreffendes Ergebnis eines alten Versuchs setzt oder loescht nichts (nur der letzte Versuch zaehlt)', async () => {
    let rejectFirst
    HTMLMediaElement.prototype.play = vi.fn()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject }))
      .mockImplementation(() => Promise.resolve())
    const wrapper = mountL()
    await button(wrapper, 'Von vorn').trigger('click') // Versuch 1 haengt
    await button(wrapper, 'Von vorn').trigger('click') // Versuch 2 gelingt
    await settle(wrapper)
    rejectFirst(new Error('late'))
    await settle(wrapper)
    expect(alertText(wrapper)).toBeNull()
    // und nach Austausch der Aufnahme darf ein altes Ergebnis nichts mehr setzen
    let rejectOld
    HTMLMediaElement.prototype.play = vi.fn(() => new Promise((_resolve, reject) => { rejectOld = reject }))
    await button(wrapper, 'Von vorn').trigger('click')
    await wrapper.setProps({ track: { fileName: 'demo-track.mp3', url: 'blob:other' } })
    rejectOld(new Error('late'))
    await settle(wrapper)
    expect(alertText(wrapper)).toBeNull()
  })

  it('erfolgreiche Wiedergabe bleibt ohne Meldung; Von vorn und 10 s zurueck funktionieren unveraendert', async () => {
    const wrapper = mountL()
    const audio = wrapper.get('audio').element
    audio.currentTime = 40
    await button(wrapper, 'Von vorn').trigger('click'); await settle(wrapper)
    expect(audio.currentTime).toBe(0)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    audio.currentTime = 40
    await button(wrapper, '10 s zurück').trigger('click')
    expect(audio.currentTime).toBe(30)
    expect(alertText(wrapper)).toBeNull()
  })
})

describe('B-02: vorgemerkter Sprung zur Hoerstelle', () => {
  const openSolution = async (wrapper) => { await button(wrapper, 'Musterlösung anzeigen').trigger('click') }
  const pending = async (wrapper) => {
    await openSolution(wrapper)
    const audio = wrapper.get('audio').element
    setReady(audio, 0)
    audio.currentTime = 0
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    return audio
  }

  it('Reproduktion: Hoerstelle ab 10 s vorgemerkt, Upgrade mit Zeitmarke 80 s, loadedmetadata -> KEIN Sprung auf 10', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    const audio = await pending(wrapper)
    await wrapper.setProps({ unit: unitOf({ ...withStart(80), libraryVersion: 2 }) })
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(0)
    expect(audio.currentTime).not.toBe(10)
  })

  it('Positivprobe: ohne Aenderung wird der vorgemerkte Sprung nach loadedmetadata genau einmal ausgefuehrt', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    const audio = await pending(wrapper)
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(10)
    audio.currentTime = 55
    audio.dispatchEvent(new Event('loadedmetadata')) // Listener ist weg: kein zweiter Sprung
    expect(audio.currentTime).toBe(55)
  })

  it('Austausch der MP3 vor loadedmetadata verwirft den Sprung', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    const audio = await pending(wrapper)
    await wrapper.setProps({ track: { fileName: 'demo-track.mp3', url: 'blob:replaced' } })
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(0)
  })

  it('Bibliothekswechsel (andere Fragen/Musterantworten) verwirft den Sprung; die eigene Antwort wird nicht angefasst', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    const audio = await pending(wrapper)
    const other = withStart(10); other.libraryVersion = 3; other.units[0].questions[0].text = 'A completely different question?'
    await wrapper.setProps({ unit: unitOf(other) })
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(0)
    expect(wrapper.emitted('answer')).toBeUndefined()
  })

  it('gleiche Zeitmarke in einer neuen Einheit (unveraenderter Inhalt, nur neues Objekt): der gueltige Sprung bleibt erhalten (Auftrag 082)', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    const audio = await pending(wrapper)
    await wrapper.setProps({ unit: unitOf({ ...withStart(10), libraryVersion: 2 }) })
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(10)
  })

  it('Fragewechsel verwirft den Sprung; mehrere schnelle Klicks: nur die zuletzt gueltige Aktion wirkt', async () => {
    const wrapper = mountL({ unit: unitOf(practiceDataWithModelAnswers()) }) // Starts 10 / 20 / 30
    const audio = await pending(wrapper) // Frage 1: vorgemerkt
    await button(wrapper, 'Nächste Frage').trigger('click') // Frage 2
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(0) // Sprung von Frage 1 verworfen
    // schnelle Klicks: Frage 2, dann Frage 3
    setReady(audio, 0)
    await openSolution(wrapper)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    await button(wrapper, 'Zur Hörstelle').trigger('click') // zweiter Klick auf derselben Frage ersetzt den ersten
    await button(wrapper, 'Nächste Frage').trigger('click') // Frage 3 -> verwirft die Vormerkung
    await openSolution(wrapper)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(30)
  })

  it('pro Klick genau ein Listener: keine dauerhaft aktiven oder angesammelten Listener', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    await openSolution(wrapper)
    const audio = wrapper.get('audio').element
    setReady(audio, 0)
    const add = vi.spyOn(audio, 'addEventListener')
    const remove = vi.spyOn(audio, 'removeEventListener')
    for (let i = 0; i < 4; i++) await button(wrapper, 'Zur Hörstelle').trigger('click')
    const adds = add.mock.calls.filter(([type]) => type === 'loadedmetadata').length
    const removes = remove.mock.calls.filter(([type]) => type === 'loadedmetadata').length
    expect(adds).toBe(4)
    expect(removes).toBe(3) // jeder neue Klick entfernt den vorherigen Listener
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(10)
    expect(remove.mock.calls.filter(([type]) => type === 'loadedmetadata').length).toBe(4)
  })

  it('Komponente wird vor loadedmetadata entfernt: der Listener wird abgebaut, kein spaeter Sprung', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    const audio = await pending(wrapper)
    const remove = vi.spyOn(audio, 'removeEventListener')
    wrapper.unmount()
    expect(remove.mock.calls.some(([type]) => type === 'loadedmetadata')).toBe(true)
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(0)
  })

  it('ist die Aufnahme bereits geladen, springt der Klick sofort (keine Vormerkung)', async () => {
    const wrapper = mountL({ unit: unitOf(withStart(10)) })
    await openSolution(wrapper)
    const audio = wrapper.get('audio').element
    setReady(audio, 4)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    expect(audio.currentTime).toBe(10)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
  })
})

describe('B-02 im App-Ablauf: reine Musterloesungsaenderung behaelt die eigene Antwort', () => {
  let quizRegistry
  const quizData = () => ({ type: 'businessEnglishLibrary', schemaVersion: 1, libraryId: 'q', libraryVersion: 1, areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S', items: [{ itemId: 'a', type: 'choice', prompt: 'Q?', options: ['A', 'B'], correctAnswer: 'A', explanation: 'E' }] }] }] })
  beforeAll(async () => { quizRegistry = await importLibraryFiles([jsonFile(quizData(), 'q.json')]) })
  const REAL = { ListeningPractice: false, WritingPractice: false, LearningNavigator: false }
  const importerOf = (wrapper) => wrapper.findComponent({ name: 'PrivateContentImporter' })
  const navigator = (wrapper) => wrapper.findComponent({ name: 'LearningNavigator' })

  it('vorgemerkter Sprung, dann Upgrade nur der Musterloesung (neue Zeitmarke): Antwort bleibt, alter Sprung findet nie statt', async () => {
    const wrapper = shallowMount(App, { global: { stubs: REAL } })
    await importerOf(wrapper).vm.$emit('libraries-loaded', quizRegistry)
    let registry = { entry: null, conflict: null }
    const load = async (data, name) => { const result = await importPracticeFiles([jsonFile(data, name)], registry); registry = { entry: result.entry, conflict: result.conflict }; await importerOf(wrapper).vm.$emit('practice-loaded', result); await flushPromises(); return result }
    await load(withStart(10), 'a.json')
    await importerOf(wrapper).vm.$emit('practice-audio-loaded', await registerTracks([fakeMp3('demo-track.mp3')], {}, () => 'blob:demo', vi.fn(), async () => 'ok'))
    await navigator(wrapper).vm.$emit('open-area', 'test-area'); await navigator(wrapper).vm.$emit('open-lesson', 'l1'); await navigator(wrapper).vm.$emit('open-practice', 'listen-1'); await flushPromises()
    await wrapper.get('textarea').setValue('MY ENGLISH ANSWER')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const audio = wrapper.get('audio').element
    setReady(audio, 0); audio.currentTime = 0
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    const remove = vi.spyOn(audio, 'removeEventListener')
    await button(wrapper, 'Zurück zur Lektion').trigger('click') // der Dateiwaehler liegt in der Startansicht
    expect(remove.mock.calls.some(([type]) => type === 'loadedmetadata')).toBe(true) // Listener beim Verlassen abgebaut
    await navigator(wrapper).vm.$emit('back-to-areas')
    const upgrade = await load({ ...withStart(80), libraryVersion: 2 }, 'a2.json')
    expect(upgrade.report.upgrades).toHaveLength(1)
    audio.dispatchEvent(new Event('loadedmetadata')) // altes Audio-Element: nichts darf mehr springen
    expect(audio.currentTime).toBe(0)
    await navigator(wrapper).vm.$emit('open-area', 'test-area'); await navigator(wrapper).vm.$emit('open-lesson', 'l1'); await navigator(wrapper).vm.$emit('open-practice', 'listen-1'); await flushPromises()
    expect(wrapper.get('textarea').element.value).toBe('MY ENGLISH ANSWER') // Antwort bleibt (Revision unveraendert)
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-listen-point strong').text()).toBe('1:20–1:27') // neue Zeitmarke gilt
  })
})

describe('B-05: Sammelhinweis beschreibt nur, was tatsaechlich geladen ist', () => {
  const header = (data, extra) => mountL({ unit: unitOf(data), ...extra }).get('.navigator-heading .practice-badge').text()
  const many = (count, statusOf = () => 'machine-transcript', has = () => true) => {
    const data = practiceData()
    data.units[0].questions = Array.from({ length: count }, (_, index) => ({ questionId: `q${index + 1}`, text: `Demo question ${index + 1}?`, ...(has(index) ? { modelAnswer: demoModelAnswer(index + 1, { status: statusOf(index) }) } : {}) }))
    return data
  }
  const SOURCE_HINT = 'Quelle und Prüfstatus stehen direkt bei der jeweiligen Antwort.'

  it('alle elf Fragen mit Musterantwort (maschinelle Transkription): zaehlt korrekt, ohne Pauschalaussage ueber die Herkunft', () => {
    const text = header(many(11))
    expect(text).toContain('Für 11 von 11 Fragen gibt es eine Lernmusterantwort, die du freiwillig anzeigen kannst.')
    expect(text).toContain(SOURCE_HINT)
    expect(text).toContain('ohne verifizierten Lösungsschlüssel')
    expect(text).not.toMatch(/maschinellen Transkription|Zu jeder Frage|offiziell|Lehrer|Verlag/i)
  })

  it('nur eine von mehreren Fragen besitzt eine Musterantwort', () => {
    const text = header(many(4, () => 'machine-transcript', (index) => index === 2))
    expect(text).toContain('Für 1 von 4 Fragen gibt es eine Lernmusterantwort')
    expect(text).not.toContain('Zu jeder Frage')
  })

  it('gemischte Status: keine pauschale Aussage ueber Maschine oder Pruefung', () => {
    const text = header(many(3, (index) => (index === 1 ? 'verified' : 'machine-transcript')))
    expect(text).toContain('Für 3 von 3 Fragen')
    expect(text).not.toMatch(/maschinellen Transkription|als geprüft markierte/)
    expect(text).toContain(SOURCE_HINT)
  })

  it('alle Lernmusterantworten mit Status "verified": eigene Aussage zu den Lernmusterantworten, der fehlende Schluessel bleibt benannt (Auftrag 082)', () => {
    const text = header(many(3, () => 'verified'))
    expect(text).toContain('Für alle 3 Fragen gibt es eine als geprüft markierte Lernmusterantwort')
    expect(text).toContain('Eine Lernmusterantwort ist kein Lösungsschlüssel.')
    expect(text).toContain('Übung ohne verifizierten Lösungsschlüssel')
    expect(text).toContain('es gibt keine automatische Bewertung')
    expect(text).not.toMatch(/maschinellen Transkription/)
  })

  it('"verified" nur bei einem Teil der Fragen gilt nicht als "alle geprueft"', () => {
    const text = header(many(3, (index) => (index === 0 ? 'verified' : 'machine-transcript')))
    expect(text).not.toContain('Für alle')
    expect(text).toContain('ohne verifizierten Lösungsschlüssel')
  })

  it('keine Musterantwort vorhanden: kein Hinweis auf Lernmusterantworten', () => {
    const text = header(practiceData())
    expect(text).toContain('Übung ohne verifizierten Lösungsschlüssel')
    expect(text).not.toMatch(/Lernmusterantwort|Für \d+ von/)
  })

  it('verifizierter Schluessel (reference) bleibt wie bisher; die Pro-Frage-Kennzeichnung nennt weiter den konkreten Status', async () => {
    expect(header(practiceDataWithKey())).toContain('Mit Musterlösung (Quelle: Demo key source)')
    const wrapper = mountL({ unit: unitOf(many(2, (index) => (index === 0 ? 'machine-transcript' : 'verified'))) })
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('maschinellen Transkription')
    await button(wrapper, 'Nächste Frage').trigger('click')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toContain('als geprüft markiert')
  })

  it('Uebungskarte: auch bei vollstaendig als geprueft markierten Lernmusterantworten steht weiter "ohne Loesungsschluessel" (Auftrag 082)', () => {
    const props = (data) => ({ libraryByAreaId: { 'test-area': { library: { areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L1', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S1', items: [] }] }] } } }, selectedAreaId: 'test-area', selectedLessonId: 'l1', practiceEntry: { library: validatePracticeLibrary(data) } })
    expect(mount(LearningNavigator, { props: props(many(2)) }).findAll('.practice-card')[0].text()).toContain('ohne Lösungsschlüssel · mit Lernmusterantworten')
    expect(mount(LearningNavigator, { props: props(many(2, () => 'verified')) }).findAll('.practice-card')[0].text()).toContain('ohne Lösungsschlüssel · mit Lernmusterantworten')
  })
})
