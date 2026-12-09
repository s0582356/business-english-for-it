// DE-184: Darstellung der deutschen Verstaendnishilfen in den Lernansichten.
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import App from '../../App.vue'
import ChoiceCard from '../ChoiceCard.vue'
import GapInputTrainer from '../GapInputTrainer.vue'
import OrderedStepsTrainer from '../OrderedStepsTrainer.vue'
import ListeningPractice from '../ListeningPractice.vue'
import WritingPractice from '../WritingPractice.vue'
import CoachExampleRow from '../CoachExampleRow.vue'
import { GERMAN_STORAGE_KEY, reloadGermanVisible, useGermanHints } from '../../utils/germanHints.js'
import { validateItem } from '../../utils/contentValidation.js'
import { validatePracticeLibrary } from '../../utils/practiceLibrary.js'

const base = { intent: 'x', category: 'Cat', explanation: 'Erklärung bleibt.' }
const choice = validateItem({ id: 'c1', type: 'choice', ...base, prompt: 'Which is polite?', options: ['Could you help me?', 'Help me, now.'], correctAnswer: 'Could you help me?', de: { prompt: 'Welche ist höflich?', answer: 'Könnten Sie mir helfen?' } }, 0)
const cloze = validateItem({ id: 'c2', type: 'choice', ...base, prompt: 'Choose: "My manager was very ___ today."', options: ['supportive', 'support'], correctAnswer: 'supportive', de: { prompt: 'Mein Chef war heute sehr hilfsbereit.', answer: 'unterstützend' } }, 0)
const gap = validateItem({ id: 'g1', type: 'gap', ...base, prompt: 'Complete: "Could you ___ me?"', acceptedAnswers: ['help'], de: { answer: 'Könnten Sie mir helfen?' } }, 0)
const ordered = validateItem({ id: 'o1', type: 'ordered', ...base, prompt: 'Order the call.', steps: [{ id: 'a', label: 'Hello.' }, { id: 'b', label: 'Goodbye.' }], correctOrder: ['a', 'b'], de: { prompt: 'Bringe das Gespräch in Reihenfolge.', steps: { a: 'Hallo.', b: 'Auf Wiederhören.' } } }, 0)
const plain = validateItem({ id: 'p1', type: 'choice', ...base, prompt: 'Plain?', options: ['Yes', 'No'], correctAnswer: 'Yes' }, 0)
const texts = (wrapper) => wrapper.findAll('[data-de-hint]').map((node) => node.text())

beforeEach(() => { window.localStorage.clear(); reloadGermanVisible() })

describe('ChoiceCard', () => {
  const mountChoice = (item, answered, selected = null) => mount(ChoiceCard, { props: { item, isAnswered: answered, selectedAnswer: selected, isLastItem: false } })
  it('vor der Antwort nur der unkritische Aufgabentext, nie Antwort oder Optionen', () => {
    const wrapper = mountChoice(choice, false)
    expect(texts(wrapper)).toEqual(['Welche ist höflich?'])
    expect(wrapper.html()).not.toContain('Könnten Sie mir helfen?')
    expect(wrapper.get('[data-de-hint]').attributes('lang')).toBe('de')
  })
  it('Aufgaben mit Luecke/Zitat haben vor der Antwort gar keine deutsche Zeile', () => {
    const wrapper = mountChoice(cloze, false)
    expect(texts(wrapper)).toEqual([])
    expect(wrapper.html()).not.toContain('hilfsbereit')
    expect(wrapper.html()).not.toContain('unterstützend')
  })
  it('nach der Antwort erscheinen Loesungsuebersetzung (und bei Luecken auch der Aufgabentext)', () => {
    expect(texts(mountChoice(choice, true, 'Help me, now.')).join('|')).toContain('Könnten Sie mir helfen?')
    const wrapper = mountChoice(cloze, true, 'support')
    expect(texts(wrapper).join('|')).toContain('Mein Chef war heute sehr hilfsbereit.')
    expect(texts(wrapper).join('|')).toContain('unterstützend')
  })
  it('falsche Optionen werden nie uebersetzt; ohne "de" bleibt alles wie bisher', () => {
    const wrapper = mountChoice(choice, true, 'Help me, now.')
    expect(wrapper.html()).not.toMatch(/Hilf mir/)
    expect(texts(mountChoice(plain, true, 'No'))).toEqual([])
  })
  it('Schalter Aus blendet alle deutschen Zeilen aus, Erklaerung bleibt', async () => {
    const wrapper = mountChoice(choice, true, 'Help me, now.')
    useGermanHints().setShowGerman(false)
    await nextTick()
    expect(texts(wrapper)).toEqual([])
    expect(wrapper.text()).toContain('Erklärung bleibt.')
    useGermanHints().setShowGerman(true)
    await nextTick()
    expect(texts(wrapper).length).toBeGreaterThan(0)
  })
})

describe('GapInputTrainer', () => {
  it('keine deutsche Zeile vor "Antwort pruefen", danach der vollstaendige Satz', async () => {
    const wrapper = mount(GapInputTrainer, { props: { item: gap, isLastItem: false } })
    expect(texts(wrapper)).toEqual([])
    expect(wrapper.html()).not.toContain('Könnten Sie mir helfen?')
    await wrapper.find('.gap-answer-input').setValue('wrong')
    await wrapper.find('.primary-button').trigger('click')
    expect(texts(wrapper).join('|')).toContain('Könnten Sie mir helfen?')
  })
})

describe('OrderedStepsTrainer', () => {
  it('vorab nur der Aufgabentext; Schritt-Uebersetzungen erst nach "Reihenfolge pruefen", in richtiger Reihenfolge', async () => {
    const wrapper = mount(OrderedStepsTrainer, { props: { item: ordered, isLastItem: false } })
    expect(texts(wrapper)).toEqual(['Bringe das Gespräch in Reihenfolge.'])
    expect(wrapper.html()).not.toContain('Hallo.')
    await wrapper.find('.primary-button').trigger('click')
    const steps = wrapper.findAll('[data-de-steps] li').map((node) => node.text())
    expect(steps).toEqual(['1. Hallo.', '2. Auf Wiederhören.'])
  })
})

describe('Uebungen (Hoeren/Schreiben)', () => {
  const unit = validatePracticeLibrary({
    type: 'businessEnglishPractice', schemaVersion: 1, libraryId: 'p', libraryVersion: 1, areaId: 'w3-unterricht',
    units: [{ unitId: 'u1', kind: 'listening', lessonId: 'l1', title: 'T', instruction: 'Listen.', source: 'S', audioFile: 'a.mp3', keySource: 'K', terms: ['hands-on', 'to delegate'],
      de: { instruction: 'Hör zu.', glossary: { 'hands-on': 'praxisnah' } },
      questions: [{ questionId: 'q1', text: 'What happened?', reference: 'Nothing.', de: { text: 'Was ist passiert?', reference: 'Nichts.' },
        modelAnswer: { status: 'machine-transcript', en: 'Nothing.', de: 'Nichts (vorhanden).', source: 'S', vocabulary: [{ term: 'nothing', de: 'nichts' }] } }] },
    { unitId: 'u2', kind: 'writing', lessonId: 'l1', title: 'W', instruction: 'Write.', source: 'S', targetWords: 30, checklist: ['ok'], de: { instruction: 'Schreibe.' } }],
  }).units
  it('Hoerfrage, Anweisung und Glossar folgen dem Schalter; Referenz-Deutsch nur im geoeffneten Loesungsfeld', async () => {
    const wrapper = mount(ListeningPractice, { props: { unit: unit[0], libraryId: 'p', track: null, answers: {} } })
    expect(texts(wrapper)).toContain('Hör zu.')
    expect(texts(wrapper)).toContain('Was ist passiert?')
    expect(wrapper.html()).not.toContain('Nichts.')
    expect(wrapper.find('.practice-terms').text()).toContain('hands-on – praxisnah')
    expect(wrapper.find('.practice-terms').text()).not.toMatch(/delegate –/)
    useGermanHints().setShowGerman(false)
    await nextTick()
    expect(texts(wrapper)).toEqual([])
    expect(wrapper.find('.practice-terms').text()).not.toContain('praxisnah')
    expect(wrapper.find('.practice-terms').text()).toContain('hands-on')
  })
  it('Musterantwort-Deutsch (bestehend) folgt ebenfalls dem Schalter', async () => {
    const wrapper = mount(ListeningPractice, { props: { unit: unit[0], libraryId: 'p', track: null, answers: {} } })
    await wrapper.find('.practice-solution-toggle').trigger('click')
    expect(wrapper.text()).toContain('Nichts (vorhanden).')
    useGermanHints().setShowGerman(false)
    await nextTick()
    expect(wrapper.text()).not.toContain('Nichts (vorhanden).')
    expect(wrapper.text()).not.toContain('Deutsch – Übersetzung')
    expect(wrapper.text()).toContain('Nothing.')
  })
  it('Schreibuebung zeigt die deutsche Anweisung', () => {
    expect(texts(mount(WritingPractice, { props: { unit: unit[1], state: {} } }))).toEqual(['Schreibe.'])
  })
})

describe('bestehende Uebersetzungen im Lerncoach', () => {
  it('Beispielsatz-Deutsch folgt dem Schalter', async () => {
    const wrapper = mount(CoachExampleRow, { props: { example: { id: 'e', itemId: 'e', type: 'example', en: 'It works.', de: 'Es funktioniert.', level: null, note: null } } })
    expect(wrapper.text()).toContain('Es funktioniert.')
    useGermanHints().setShowGerman(false)
    await nextTick()
    expect(wrapper.text()).not.toContain('Es funktioniert.')
    expect(wrapper.text()).toContain('It works.')
  })
})

describe('Kopfzeilen-Schalter in der App', () => {
  it('zeigt "Deutsch: An", schaltet um und speichert dauerhaft', async () => {
    const wrapper = mount(App)
    const toggle = wrapper.get('[data-german-toggle]')
    expect(toggle.text()).toContain('Deutsch: An')
    expect(toggle.attributes('aria-pressed')).toBe('true')
    await toggle.trigger('click')
    expect(wrapper.get('[data-german-toggle]').text()).toContain('Deutsch: Aus')
    expect(JSON.parse(window.localStorage.getItem(GERMAN_STORAGE_KEY))).toEqual({ schemaVersion: 1, showGerman: false })
    expect(reloadGermanVisible()).toBe(false)
    wrapper.unmount()
  })
})
