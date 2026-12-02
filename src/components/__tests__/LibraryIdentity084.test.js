import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import App from '../../App.vue'
import ListeningPractice from '../ListeningPractice.vue'
import { importLibraryFiles } from '../../utils/libraryImport.js'
import { importPracticeFiles } from '../../utils/practiceImport.js'
import { registerTracks } from '../../utils/practiceAudio.js'
import { validatePracticeLibrary } from '../../utils/practiceLibrary.js'
import { jsonFile } from '../../utils/__tests__/coachTestHelpers.js'
import { demoModelAnswer, fakeMp3, practiceDataWithModelAnswers } from '../../utils/__tests__/practiceTestHelpers.js'

const TRACK = { fileName: 'demo-track.mp3', url: 'blob:demo' }
const button = (wrapper, text) => wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
const setReady = (audio, readyState) => Object.defineProperty(audio, 'readyState', { value: readyState, configurable: true })
const metadata = (audio) => audio.dispatchEvent(new Event('loadedmetadata'))

// Bibliotheksdaten mit Kennung und Hoerstelle; alles andere (Einheit, Fragen, Texte) bleibt gleich.
const library = (libraryId, { start = 10, end = start + 7, version = 1 } = {}) => {
  const data = practiceDataWithModelAnswers()
  data.libraryId = libraryId
  data.libraryVersion = version
  data.units[0].questions[0].modelAnswer = demoModelAnswer(1, { audioRange: { startSeconds: start, endSeconds: end } })
  return data
}
const unitOf = (data) => validatePracticeLibrary(data).units[0]
const mountL = (data, props = {}) => mount(ListeningPractice, { props: { unit: unitOf(data), libraryId: data.libraryId, track: TRACK, answers: {}, ...props } })
const swap = (wrapper, data, props = {}) => wrapper.setProps({ unit: unitOf(data), libraryId: data.libraryId, ...props })

beforeEach(() => { HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve()) })

async function pending(data = library('library-a')) {
  const wrapper = mountL(data)
  await button(wrapper, 'Musterlösung anzeigen').trigger('click')
  const audio = wrapper.get('audio').element
  setReady(audio, 0)
  audio.currentTime = 0
  await button(wrapper, 'Zur Hörstelle').trigger('click')
  return { wrapper, audio }
}

describe('N-083-01: Bibliotheksidentitaet in der Pending-Seek-Bindung', () => {
  it('A. Bibliothek wechselt isoliert (library-a -> library-b, alles andere identisch): alter Sprung wird verworfen', async () => {
    const a = library('library-a'); const b = library('library-b')
    expect(unitOf(a)).toEqual(unitOf(b)) // die Einheiten sind bis auf die Bibliothek wirklich identisch (inkl. Revision)
    const { wrapper, audio } = await pending(a)
    await swap(wrapper, b)
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('A2. nur die libraryId-Prop aendert sich (Unit-Objekt bleibt dasselbe): Sprung wird ebenfalls verworfen', async () => {
    const a = library('library-a')
    const { wrapper, audio } = await pending(a)
    await wrapper.setProps({ libraryId: 'library-b' })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('B. semantisch gleiches Unit-Objekt derselben Bibliothek (neue Referenz): gueltiger Sprung bleibt', async () => {
    const { wrapper, audio } = await pending()
    await swap(wrapper, library('library-a'))
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })

  it('C. reines Musterloesungs-Upgrade derselben Bibliothek (neue Version, gleiche Zeitmarke): Sprung und eigene Antwort bleiben', async () => {
    const a = library('library-a')
    const answers = {}
    const first = mountL(a, { answers })
    await first.setProps({ answers: { [`listen-1@${unitOf(a).revision}:q1`]: 'MY ENGLISH ANSWER' } })
    await button(first, 'Musterlösung anzeigen').trigger('click')
    const audio = first.get('audio').element
    setReady(audio, 0); audio.currentTime = 0
    await button(first, 'Zur Hörstelle').trigger('click')
    const upgrade = library('library-a', { version: 2 }); upgrade.units[0].questions[0].modelAnswer.en = 'Improved model answer.'
    await swap(first, upgrade)
    expect(first.get('textarea').element.value).toBe('MY ENGLISH ANSWER')
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })

  it('D. Start oder Ende der Zeitmarke aendert sich (gleiche Bibliothek): alter Sprung wird verworfen', async () => {
    for (const changed of [{ start: 80 }, { start: 10, end: 40 }]) {
      const { wrapper, audio } = await pending()
      await swap(wrapper, library('library-a', { ...changed, version: 2 }))
      metadata(audio)
      expect(audio.currentTime).toBe(0)
    }
  })

  it('E. Audioquelle wechselt: alter Sprung wird verworfen', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ track: { fileName: 'demo-track.mp3', url: 'blob:replaced' } })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('F. Frage wechselt: alter Sprung wird verworfen', async () => {
    const { wrapper, audio } = await pending()
    await button(wrapper, 'Nächste Frage').trigger('click')
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('G. Mehrfachklick und Unmount: nur die letzte gueltige Aktion wirkt, keine Listener bleiben uebrig', async () => {
    const { wrapper, audio } = await pending()
    const add = vi.spyOn(audio, 'addEventListener')
    const remove = vi.spyOn(audio, 'removeEventListener')
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    await swap(wrapper, library('library-a', { version: 2 })) // bedeutungsgleich: bleibt gueltig
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    expect(add.mock.calls.filter(([type]) => type === 'loadedmetadata')).toHaveLength(2)
    expect(remove.mock.calls.filter(([type]) => type === 'loadedmetadata')).toHaveLength(2)
    metadata(audio)
    expect(audio.currentTime).toBe(10)
    // Unmount mit neu vorgemerktem Sprung
    audio.currentTime = 0
    setReady(audio, 0)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    const before = remove.mock.calls.filter(([type]) => type === 'loadedmetadata').length
    wrapper.unmount()
    expect(remove.mock.calls.filter(([type]) => type === 'loadedmetadata').length).toBe(before + 1)
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('H. a -> b -> a vor loadedmetadata: ein Sprung aus Bibliothek A wird nicht wiederbelebt', async () => {
    const a = library('library-a'); const b = library('library-b')
    const { wrapper, audio } = await pending(a)
    await swap(wrapper, b)
    await swap(wrapper, library('library-a'))
    metadata(audio)
    expect(audio.currentTime).toBe(0)
    // ein neuer Klick in Bibliothek A wirkt dagegen normal
    setReady(audio, 0)
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })

  it('H2. derselbe Wechsel ueber die Prop allein (a -> b -> a, Unit-Objekt unveraendert)', async () => {
    const { wrapper, audio } = await pending()
    await wrapper.setProps({ libraryId: 'library-b' })
    await wrapper.setProps({ libraryId: 'library-a' })
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('B-01 aus Auftrag 080 bleibt geschlossen (Wiedergabefehler ueberlebt loadedmetadata)', async () => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(new Error('blocked')))
    const { wrapper, audio } = await pending()
    await wrapper.vm.$nextTick(); await new Promise((resolve) => setTimeout(resolve, 0)); await wrapper.vm.$nextTick()
    expect(wrapper.get('[role="alert"]').text()).toContain('Wiedergabe konnte nicht gestartet werden')
    metadata(audio)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[role="alert"]').text()).toContain('Wiedergabe konnte nicht gestartet werden')
  })
})

describe('N-083-01 im App-Ablauf (echte Datenfluss-Verdrahtung)', () => {
  let quizRegistry
  const quizData = () => ({ type: 'businessEnglishLibrary', schemaVersion: 1, libraryId: 'q', libraryVersion: 1, areaId: 'test-area', areaTitle: 'T', lessons: [{ lessonId: 'l1', lessonTitle: 'L', scenarios: [{ scenarioId: 's1', scenarioTitle: 'S', items: [{ itemId: 'a', type: 'choice', prompt: 'Q?', options: ['A', 'B'], correctAnswer: 'A', explanation: 'E' }] }] }] })
  beforeAll(async () => { quizRegistry = await importLibraryFiles([jsonFile(quizData(), 'q.json')]) })
  const REAL = { ListeningPractice: false, WritingPractice: false, LearningNavigator: false }
  const importerOf = (wrapper) => wrapper.findComponent({ name: 'PrivateContentImporter' })
  const navigator = (wrapper) => wrapper.findComponent({ name: 'LearningNavigator' })

  async function openWithPending(libraryData) {
    const wrapper = shallowMount(App, { global: { stubs: REAL } })
    await importerOf(wrapper).vm.$emit('libraries-loaded', quizRegistry)
    const resultA = await importPracticeFiles([jsonFile(libraryData, 'a.json')])
    await importerOf(wrapper).vm.$emit('practice-loaded', resultA)
    await importerOf(wrapper).vm.$emit('practice-audio-loaded', await registerTracks([fakeMp3('demo-track.mp3')], {}, () => 'blob:demo', vi.fn(), async () => 'ok'))
    await navigator(wrapper).vm.$emit('open-area', 'test-area'); await navigator(wrapper).vm.$emit('open-lesson', 'l1'); await navigator(wrapper).vm.$emit('open-practice', 'listen-1'); await flushPromises()
    await button(wrapper, 'Musterlösung anzeigen').trigger('click')
    const audio = wrapper.get('audio').element
    setReady(audio, 0); audio.currentTime = 0
    await button(wrapper, 'Zur Hörstelle').trigger('click')
    return { wrapper, audio }
  }

  it('Reproduktion Codex 083: Wechsel library-a -> library-b (alles andere identisch) vor loadedmetadata: kein Sprung', async () => {
    const { wrapper, audio } = await openWithPending(library('library-a'))
    // akzeptierter Wechsel (Handler direkt, denn der Dateiwaehler liegt nur in der Startansicht)
    const resultB = await importPracticeFiles([jsonFile(library('library-b'), 'b.json')])
    wrapper.vm.onPracticeLoaded(resultB)
    await flushPromises()
    expect(wrapper.find('.practice-view').exists()).toBe(true) // gleiche Einheit/Revision: Komponente bleibt bestehen
    metadata(audio)
    expect(audio.currentTime).toBe(0)
  })

  it('gleiche Bibliothek, neue Version, unveraenderte Hoerstelle (App-Handler): der Sprung bleibt gueltig', async () => {
    const { wrapper, audio } = await openWithPending(library('library-a'))
    const upgrade = await importPracticeFiles([jsonFile(library('library-a', { version: 2 }), 'a2.json')])
    wrapper.vm.onPracticeLoaded(upgrade)
    await flushPromises()
    metadata(audio)
    expect(audio.currentTime).toBe(10)
  })
})
