import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import App from '../../App.vue'
import ListeningPractice from '../ListeningPractice.vue'
import LearningNavigator from '../LearningNavigator.vue'
import { getItemStatus } from '../../utils/progressStorage.js'
import { importLibraryFiles } from '../../utils/libraryImport.js'
import { importPracticeFiles } from '../../utils/practiceImport.js'
import { registerTracks } from '../../utils/practiceAudio.js'
import { PRACTICE_DRAFT_STORAGE_KEY } from '../../utils/practiceDraftStorage.js'
import { answerKey, validatePracticeLibrary } from '../../utils/practiceLibrary.js'
import { jsonFile } from '../../utils/__tests__/coachTestHelpers.js'
import { demoModelAnswer, fakeMp3, practiceData, practiceDataWithKey, practiceDataWithModelAnswers, withUnit } from '../../utils/__tests__/practiceTestHelpers.js'

const unitsOf = (data = practiceDataWithModelAnswers()) => validatePracticeLibrary(data).units
const button = (wrapper, text) => wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
const NOTICE = 'Lernmusterantwort auf Grundlage einer maschinellen Transkription – noch kein offiziell geprüfter Lösungsschlüssel.'

beforeEach(() => {
  window.localStorage.clear()
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
})

function mountListening(props = {}) {
  return mount(ListeningPractice, { props: { unit: unitsOf()[0], track: { fileName: 'demo-track.mp3', url: 'blob:demo' }, answers: {}, ...props } })
}

describe('Lern-Musterantwort: verborgen und freiwillig aufklappbar', () => {
  it('ist standardmaessig verborgen: Button "Musterloesung anzeigen", kein Inhalt im DOM', () => {
    const wrapper = mountListening()
    const toggle = button(wrapper, 'Musterlösung anzeigen')
    expect(toggle).toBeTruthy()
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('disabled')).toBeUndefined() // keine vorherige Antwort noetig
    expect(wrapper.find('.practice-solution-body').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('Demo model answer')
    expect(wrapper.html()).not.toContain('Demo-Musterantwort')
    expect(wrapper.html()).not.toContain('Demo term')
    expect(wrapper.html()).not.toContain('Demo uncertainty')
  })

  it('oeffnet ohne eigene Antwort und zeigt alle fuenf Teile; schliesst wieder', async () => {
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const body = wrapper.get('.practice-solution-body')
    expect(button(wrapper, 'Musterlösung ausblenden').attributes('aria-expanded')).toBe('true')
    expect(body.attributes('id')).toBe(button(wrapper, 'Musterlösung ausblenden').attributes('aria-controls'))
    const headings = body.findAll('h4').map((node) => node.text())
    expect(headings).toEqual(['Englisch – Musterantwort', 'Deutsch – Übersetzung', 'Wichtige Vokabeln und Formulierungen', 'Audiozeitbereich', 'Quelle und Unsicherheiten'])
    expect(body.get('.practice-solution-en').text()).toBe('Demo model answer 1 in English.')
    expect(body.get('.practice-solution-en').attributes('lang')).toBe('en')
    expect(body.text()).toContain('Demo-Musterantwort 1 auf Deutsch.')
    expect(body.findAll('dl dt').map((node) => node.text())).toEqual(['demo term 1a', 'demo term 1b'])
    expect(body.findAll('dl dd').map((node) => node.text())).toEqual(['Demo-Begriff 1a', 'Demo-Begriff 1b'])
    expect(body.get('.practice-listen-point strong').text()).toBe('0:10–0:17')
    expect(body.text()).toContain('Demo source 1')
    expect(body.findAll('.practice-uncertainties li').map((node) => node.text())).toEqual(['Demo uncertainty 1'])
    await button(wrapper, 'Musterlösung ausblenden').trigger('click')
    expect(wrapper.find('.practice-solution-body').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('Demo model answer')
  })

  it('kennzeichnet ehrlich: maschinelle Transkription, noch kein offiziell geprueftes Loesungsschluessel', async () => {
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-body .practice-badge').text()).toBe(NOTICE)
    expect(wrapper.get('.practice-view > .navigator-heading .practice-badge').text()).toContain('ohne verifizierten Lösungsschlüssel')
    expect(wrapper.get('.practice-view > .navigator-heading .practice-badge').text()).toContain('Lernmusterantwort')
  })

  it('jede der Fragen hat die richtige Musterantwort (Zuordnung) und ist zunaechst verborgen', async () => {
    const wrapper = mountListening()
    for (let n = 1; n <= 3; n++) {
      expect(wrapper.get('.practice-question-text').text()).toBe(`Demo question ${['one', 'two', 'three'][n - 1]}?`)
      expect(wrapper.find('.practice-solution-body').exists()).toBe(false) // jede neue Frage startet verborgen
      await button(wrapper, 'Musterlösung anzeigen').trigger('click')
      expect(wrapper.get('.practice-solution-en').text()).toBe(`Demo model answer ${n} in English.`)
      expect(wrapper.get('.practice-listen-point strong').text()).toBe(['0:10–0:17', '0:20–0:27', '0:30–0:37'][n - 1])
      expect(wrapper.html()).not.toContain(`Demo model answer ${n === 1 ? 2 : 1} `)
      if (n < 3) await button(wrapper, 'Nächste Frage').trigger('click')
    }
  })

  it('der Zustand "offen" gehoert zur jeweiligen Frage: beim Zurueckblaettern bleibt sie offen, die anderen bleiben zu', async () => {
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    await button(wrapper, 'Nächste Frage').trigger('click')
    expect(wrapper.find('.practice-solution-body').exists()).toBe(false)
    await button(wrapper, 'Vorherige Frage').trigger('click')
    expect(wrapper.get('.practice-solution-en').text()).toContain('model answer 1')
  })

  it('Fragen ohne Musterantwort zeigen keinen Button (gemischte Einheit)', async () => {
    const data = practiceDataWithModelAnswers()
    delete data.units[0].questions[1].modelAnswer
    const wrapper = mountListening({ unit: unitsOf(data)[0] })
    expect(button(wrapper, 'Musterlösung')).toBeTruthy()
    await button(wrapper, 'Nächste Frage').trigger('click')
    expect(button(wrapper, 'Musterlösung')).toBeFalsy()
  })

  it('ohne Musterantworten bleibt die Ansicht wie vorher (kein Button, kein Zusatzhinweis)', () => {
    const wrapper = mountListening({ unit: unitsOf(practiceData())[0] })
    expect(button(wrapper, 'Musterlösung')).toBeFalsy()
    expect(wrapper.get('.practice-badge').text()).not.toContain('Lernmusterantwort')
  })

  it('optionale Teile fehlen sauber: ohne Vokabeln, Zeitbereich oder Unsicherheiten gibt es diese Abschnitte nicht', async () => {
    const data = practiceDataWithModelAnswers()
    data.units[0].questions[0].modelAnswer = demoModelAnswer(1, { vocabulary: [], uncertainties: [] })
    delete data.units[0].questions[0].modelAnswer.audioRange
    const wrapper = mountListening({ unit: unitsOf(data)[0] })
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.findAll('.practice-solution-body h4').map((node) => node.text())).toEqual(['Englisch – Musterantwort', 'Deutsch – Übersetzung', 'Quelle und Unsicherheiten'])
    expect(wrapper.find('.practice-uncertainties').exists()).toBe(false)
  })

  it('Status "verified" nutzt eine andere, ebenfalls ehrliche Kennzeichnung', async () => {
    const data = practiceDataWithModelAnswers()
    data.units[0].questions[0].modelAnswer.status = 'verified'
    const wrapper = mountListening({ unit: unitsOf(data)[0] })
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const notice = wrapper.get('.practice-solution-body .practice-badge').text()
    expect(notice).toContain('als geprüft markiert')
    expect(notice).toContain('kein automatischer Bewertungsmaßstab')
    expect(notice).not.toContain('maschinellen Transkription')
  })

  it('stellt Texte der Musterantwort nur als Text dar (kein HTML)', async () => {
    const data = practiceDataWithModelAnswers()
    data.units[0].questions[0].modelAnswer.en = '<img src=x onerror="window.__pwnedModel=1">'
    data.units[0].questions[0].modelAnswer.vocabulary[0].term = '<script>window.__pwnedModel=1</script>'
    const wrapper = mountListening({ unit: unitsOf(data)[0] })
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.get('.practice-solution-en').text()).toBe('<img src=x onerror="window.__pwnedModel=1">')
    expect(window.__pwnedModel).toBeUndefined()
  })
})

describe('Eigene Antwort bleibt unberuehrt', () => {
  it('Oeffnen, Schliessen und Fragewechsel loeschen den Text nicht und senden kein Antwort-Ereignis', async () => {
    const unit = unitsOf()[0]
    const answers = { [answerKey(unit, 'q1')]: 'my own answer', [answerKey(unit, 'q2')]: 'second answer' }
    const wrapper = mountListening({ unit, answers })
    const field = () => wrapper.get('textarea').element.value
    expect(field()).toBe('my own answer')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(field()).toBe('my own answer')
    await button(wrapper, 'Musterlösung ausblenden').trigger('click')
    expect(field()).toBe('my own answer')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    await button(wrapper, 'Nächste Frage').trigger('click')
    expect(field()).toBe('second answer')
    await button(wrapper, 'Vorherige Frage').trigger('click')
    expect(field()).toBe('my own answer')
    expect(wrapper.emitted('answer')).toBeUndefined()
    expect(wrapper.get('.practice-progress').text()).toBe('2 von 3 Fragen bearbeitet')
  })

  it('das Aufklappen einer Musterloesung zaehlt nicht als Antwort und erzeugt keine Bewertung', async () => {
    const wrapper = mountListening()
    expect(wrapper.get('.practice-progress').text()).toBe('0 von 3 Fragen bearbeitet')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-progress').text()).toBe('0 von 3 Fragen bearbeitet')
    expect(wrapper.findAll('.practice-chip-done')).toHaveLength(0)
    expect(wrapper.text()).not.toMatch(/richtig|falsch|korrekt|bewertet|Ergebnis|Punkte/i)
    expect(wrapper.find('.feedback-correct, .feedback-wrong, .answer-correct, .answer-wrong').exists()).toBe(false)
    expect(button(wrapper, 'prüfen')).toBeFalsy()
  })
})

describe('Zur Hoerstelle', () => {
  it('springt in der vorhandenen Abspielleiste zur Startzeit und startet die Wiedergabe', async () => {
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const audio = wrapper.get('audio').element
    Object.defineProperty(audio, 'readyState', { value: 4, configurable: true })
    audio.currentTime = 99
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    expect(audio.currentTime).toBe(10)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    await button(wrapper, 'Von vorn').trigger('click')
    expect(audio.currentTime).toBe(0) // bestehende Funktionen bleiben unveraendert
  })

  it('sind die Metadaten noch nicht geladen, wird der Sprung nach dem Laden ausgefuehrt', async () => {
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const audio = wrapper.get('audio').element
    Object.defineProperty(audio, 'readyState', { value: 0, configurable: true })
    audio.currentTime = 0
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    expect(audio.currentTime).toBe(0)
    audio.dispatchEvent(new Event('loadedmetadata'))
    expect(audio.currentTime).toBe(10)
  })

  it('begrenzt den Sprung auf die Dauer der Aufnahme', async () => {
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const audio = wrapper.get('audio').element
    Object.defineProperty(audio, 'readyState', { value: 4, configurable: true })
    Object.defineProperty(audio, 'duration', { value: 8, configurable: true })
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    expect(audio.currentTime).toBe(8)
  })

  it('schlaegt play() fehl, erscheint die bekannte Meldung statt eines Fehlers', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const wrapper = mountListening()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    Object.defineProperty(wrapper.get('audio').element, 'readyState', { value: 4, configurable: true })
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Wiedergabe konnte nicht gestartet werden')
  })

  it('ohne geladene Aufnahme: nur die sichtbare Zeitmarke mit Hinweis, kein Sprung-Button', async () => {
    const wrapper = mountListening({ track: null })
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(button(wrapper, 'Zur Hörstelle')).toBeFalsy()
    expect(wrapper.get('.practice-listen-point').text()).toContain('0:10–0:17')
    expect(wrapper.get('.practice-listen-point').text()).toContain('Aufnahme nicht geladen')
  })
})

describe('Navigator und Verhalten neben verifiziertem Schluessel', () => {
  it('die Uebungskarte nennt die Lernmusterantworten und weiterhin den fehlenden Loesungsschluessel', () => {
    const entry = { library: validatePracticeLibrary(practiceDataWithModelAnswers()) }
    const wrapper = mount(LearningNavigator, { props: { libraryByAreaId: { 'test-area': { library: { areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L1', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S1', items: [] }] }] } } }, selectedAreaId: 'test-area', selectedLessonId: 'l1', practiceEntry: entry } })
    expect(wrapper.findAll('.practice-card')[0].text()).toContain('ohne Lösungsschlüssel · mit Lernmusterantworten')
    expect(wrapper.findAll('.practice-card')[1].text()).not.toContain('Lernmusterantworten')
  })

  it('ein verifizierter Schluessel (reference) und eine Lern-Musterantwort koennen nebeneinander stehen, jede mit ihrer Regel', async () => {
    const data = practiceDataWithKey()
    data.units[0].questions[0].modelAnswer = demoModelAnswer(1)
    const wrapper = mountListening({ unit: unitsOf(data)[0] })
    const buttons = wrapper.findAll('button').filter((candidate) => candidate.text().includes('Musterlösung anzeigen'))
    expect(buttons).toHaveLength(2)
    expect(buttons[0].attributes('disabled')).toBeUndefined() // Lern-Musterantwort: frei
    expect(buttons[1].attributes('disabled')).toBeDefined() // verifizierter Schluessel: erst nach eigener Antwort
  })
})

describe('App: Musterantworten bei Wechsel, Reimport und Upgrade', () => {
  let quizRegistry
  const quizData = () => ({ type: 'businessEnglishLibrary', schemaVersion: 1, libraryId: 'q', libraryVersion: 1, areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S', items: [{ itemId: 'a', type: 'choice', prompt: 'Q?', options: ['A', 'B'], correctAnswer: 'A', explanation: 'E' }] }] }] })
  beforeAll(async () => { quizRegistry = await importLibraryFiles([jsonFile(quizData(), 'q.json')]) })
  const REAL = { ListeningPractice: false, WritingPractice: false, LearningNavigator: false }
  const importerOf = (wrapper) => wrapper.findComponent({ name: 'PrivateContentImporter' })
  const navigator = (wrapper) => wrapper.findComponent({ name: 'LearningNavigator' })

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
  async function openListening(wrapper) {
    await navigator(wrapper).vm.$emit('open-area', 'test-area')
    await navigator(wrapper).vm.$emit('open-lesson', 'l1')
    await navigator(wrapper).vm.$emit('open-practice', 'listen-1')
    await flushPromises()
  }
  const leave = async (wrapper) => { await button(wrapper, 'Zurück zur Lektion').trigger('click'); await navigator(wrapper).vm.$emit('back-to-areas'); await flushPromises() }

  it('Upgrade mit anderer/ergaenzter Musterantwort behaelt die getippten Antworten; die neue Musterantwort startet verborgen', async () => {
    const wrapper = await app()
    await load(wrapper, practiceData(), 'a.json') // zunaechst ohne Musterantworten
    await openListening(wrapper)
    expect(button(wrapper, 'Musterlösung')).toBeFalsy()
    await wrapper.get('textarea').setValue('KEEP MY ANSWER')
    await leave(wrapper)
    const upgrade = await load(wrapper, { ...practiceDataWithModelAnswers(), libraryVersion: 2 }, 'a2.json')
    expect(upgrade.report.upgrades).toHaveLength(1)
    await openListening(wrapper)
    expect(wrapper.get('textarea').element.value).toBe('KEEP MY ANSWER')
    expect(wrapper.find('.practice-solution-body').exists()).toBe(false)
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-en').text()).toContain('model answer 1')
    await leave(wrapper)
    await load(wrapper, withUnit({ ...practiceDataWithModelAnswers(), libraryVersion: 3 }, 0, { questions: practiceDataWithModelAnswers().units[0].questions.map((q, i) => ({ ...q, modelAnswer: demoModelAnswer(i + 1, { en: `Improved answer ${i + 1}.` }) })) }), 'a3.json')
    await openListening(wrapper)
    expect(wrapper.get('textarea').element.value).toBe('KEEP MY ANSWER') // verbesserte Musterantwort entwertet nichts
    expect(wrapper.find('.practice-solution-body').exists()).toBe(false) // und startet wieder verborgen
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-en').text()).toBe('Improved answer 1.')
  })

  it('andere Fragen (gleiche IDs) isolieren die Antworten weiterhin; die Musterantwort der anderen Fassung erscheint nicht mit', async () => {
    const wrapper = await app()
    await load(wrapper, practiceDataWithModelAnswers(), 'a.json')
    await openListening(wrapper)
    await wrapper.get('textarea').setValue('A-ANSWER')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    await leave(wrapper)
    const changed = practiceDataWithModelAnswers()
    changed.units[0].questions[0].text = 'A completely different question?'
    changed.libraryVersion = 2
    await load(wrapper, changed, 'b.json')
    await openListening(wrapper)
    expect(wrapper.get('textarea').element.value).toBe('')
    expect(wrapper.find('.practice-solution-body').exists()).toBe(false)
    expect(wrapper.get('.practice-question-text').text()).toBe('A completely different question?')
  })

  it('identischer Reimport und fehlgeschlagener Import aendern weder Antwort noch Musterantwort', async () => {
    const wrapper = await app()
    await load(wrapper, practiceDataWithModelAnswers(), 'a.json')
    await openListening(wrapper)
    await wrapper.get('textarea').setValue('STAY')
    await leave(wrapper)
    expect((await load(wrapper, practiceDataWithModelAnswers(), 'copy.json')).report.duplicates).toHaveLength(1)
    const bad = practiceDataWithModelAnswers(); bad.libraryVersion = 9; bad.units[0].questions[0].modelAnswer.audioRange = { startSeconds: 9, endSeconds: 1 }
    const failed = await load(wrapper, bad, 'bad.json')
    expect(failed.report.errors[0].reason).toContain('audioRange')
    await openListening(wrapper)
    expect(wrapper.get('textarea').element.value).toBe('STAY')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    expect(wrapper.get('.practice-solution-en').text()).toContain('model answer 1')
  })

  it('MP3-Import und Wiedergabe bleiben unveraendert; nur der Writing-Entwurf wird gespeichert', async () => {
    window.localStorage.clear()
    const wrapper = await app()
    await load(wrapper, practiceDataWithModelAnswers(), 'a.json')
    await importerOf(wrapper).vm.$emit('practice-audio-loaded', await registerTracks([fakeMp3('demo-track.mp3')], {}, () => 'blob:demo', vi.fn(), async () => 'ok'))
    await flushPromises()
    await openListening(wrapper)
    expect(wrapper.get('audio').attributes('src')).toBe('blob:demo')
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    await button(wrapper, 'Von vorn').trigger('click')
    await button(wrapper, 'Zurück zur Lektion').trigger('click')
    await navigator(wrapper).vm.$emit('open-practice', 'write-1'); await flushPromises()
    await wrapper.get('textarea').setValue('one two three')
    expect(wrapper.get('.practice-words').text()).toContain('3 Wörter')
    expect(wrapper.findAll('.practice-check')).toHaveLength(2)
    expect(Object.keys(window.localStorage)).toEqual([PRACTICE_DRAFT_STORAGE_KEY])
    expect(window.localStorage.getItem(PRACTICE_DRAFT_STORAGE_KEY)).toContain('one two three')
    expect(window.sessionStorage.length).toBe(0)
    expect(getItemStatus('test-area', 'a')).toBeFalsy()
  })
})
