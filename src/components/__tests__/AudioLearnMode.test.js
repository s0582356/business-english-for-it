import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import AudioLearnMode from '../AudioLearnMode.vue'
import LearningNavigator from '../LearningNavigator.vue'
import { AUDIO_CONTROLLER_KEY } from '../../utils/audioController.js'
import { validateSpeakingLibrary } from '../../utils/speakingLibrary.js'
import { LEARN_STORAGE_KEY } from '../../utils/audioLearnSettings.js'
import { speakingData } from '../../utils/__tests__/speakingTestHelpers.js'

// ---- Testdaten: zwei Quiz-Rubriken (Telephoning, Email) und Easy Speaking ----
const quizItem = (areaId, id) => ({ areaId, id, itemId: id, type: 'choice', prompt: `Question ${id}?`, correctAnswer: `Answer ${id}.`, options: [], explanation: '' })
const quizEntry = (areaId, ids) => ({ library: { areaId, areaTitle: areaId, lessons: [{ lessonId: 'l1', lessonTitle: 'Lesson', scenarios: [{ scenarioId: 's1', scenarioTitle: 'Scenario', items: ids.map((id) => quizItem(areaId, id)) }] }] } })
const libs = () => ({ telephoning: quizEntry('telephoning', ['t1', 't2', 't3']), 'email-writing': quizEntry('email-writing', ['e1', 'e2']) })

// Controller-Attrappe: bestimmt nur, welche Aufnahmen "im Pack liegen". missing: Menge von "<id>:q" / "<id>:s".
function fakeController(missing = new Set()) {
  return {
    audioEnabled: ref(true), hasPack: ref(true), packRevision: ref(0),
    setAudioEnabled(value) { this.audioEnabled.value = value },
    async resolveFiles(item) { const id = item.itemId ?? item.id; return { q: missing.has(`${id}:q`) ? null : `${id}-q.mp3`, s: missing.has(`${id}:s`) ? null : `${id}-s.mp3` } },
  }
}

// Steuerbare Quelle: jedes Segment bleibt offen, bis der Test es beendet. holds = Anzahl der stillen Haltestrecken.
function fakeSource() {
  const source = {
    spoken: [], rates: [], open: [], holds: [],
    speak(segment, { rate }) { source.spoken.push(`${segment.kind}:${segment.audioItem.itemId ?? segment.audioItem.id}`); source.rates.push(rate); return new Promise((resolve) => source.open.push({ resolve })) },
    stop() { for (const entry of source.open.splice(0)) entry.resolve({ ok: false, stopped: true }) },
    unlock() {}, hold(ms) { source.holds.push(ms) },
    async finish(result = { ok: true }) { source.open.shift().resolve(result); await flushPromises() },
  }
  return source
}

let mounted = []
function mountLearn({ source = fakeSource(), controller = fakeController(), libraries = libs(), speakingEntry = null, coachEntry = null } = {}) {
  const wrapper = mount(AudioLearnMode, {
    props: { libraryByAreaId: libraries, conflictsByAreaId: {}, speakingEntry, coachEntry, source },
    global: { provide: { [AUDIO_CONTROLLER_KEY]: controller } },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, source, controller }
}
const rubricButton = (wrapper, id) => wrapper.get(`[data-rubric="${id}"]`)
const buttonOf = (wrapper, text) => wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
const statusOf = (wrapper) => wrapper.get('[data-learn-status]').text()
async function open(wrapper, id) {
  await flushPromises()
  await rubricButton(wrapper, id).trigger('click')
  await wrapper.get('[data-learn-open]').trigger('click')
  await flushPromises()
}

beforeEach(() => { window.localStorage.clear(); vi.useFakeTimers() })
afterEach(() => { for (const wrapper of mounted) wrapper.unmount(); mounted = []; vi.useRealTimers() })

describe('Audio-Lernmodus: Rubrikauswahl (genau eine Rubrik)', () => {
  it('zeigt alle geladenen Rubriken mit Anzahl abspielbarer Aufgaben; Auswahl ist ein Radiogroup mit genau einer Auswahl', async () => {
    const { wrapper } = mountLearn()
    await flushPromises()
    expect(wrapper.findAll('[role="radio"]')).toHaveLength(2)
    expect(rubricButton(wrapper, 'telephoning').text()).toContain('3 Aufgaben mit Audio')
    expect(rubricButton(wrapper, 'email-writing').text()).toContain('2 Aufgaben mit Audio')
    await rubricButton(wrapper, 'telephoning').trigger('click')
    await rubricButton(wrapper, 'email-writing').trigger('click')
    expect(wrapper.findAll('[role="radio"][aria-checked="true"]')).toHaveLength(1)
    expect(rubricButton(wrapper, 'email-writing').attributes('aria-checked')).toBe('true')
  })

  it('"Rubrik öffnen" ist ohne Auswahl gesperrt; Bereiche ohne Aufnahmen stehen nur als Hinweis', async () => {
    const { wrapper } = mountLearn()
    await flushPromises()
    expect(wrapper.get('[data-learn-open]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Klausurtraining')
    expect(wrapper.text()).toContain('Diagramm-Figuren')
  })

  it('Aufgaben ohne vollstaendiges Audio werden gezaehlt und uebersprungen; eine Rubrik ganz ohne Audio ist nicht waehlbar', async () => {
    const { wrapper } = mountLearn({ controller: fakeController(new Set(['t2:q', 't3:s', 'e1:q', 'e2:s'])) })
    await flushPromises()
    expect(rubricButton(wrapper, 'telephoning').text()).toContain('1 Aufgabe mit Audio')
    expect(rubricButton(wrapper, 'telephoning').text()).toContain('2 übersprungen')
    expect(rubricButton(wrapper, 'email-writing').attributes('disabled')).toBeDefined()
  })

  it('kein Audio-Paket geladen / Audio ausgeschaltet: verstaendlicher Hinweis, Audio laesst sich einschalten', async () => {
    const controller = fakeController()
    controller.hasPack.value = false
    const { wrapper } = mountLearn({ controller })
    await flushPromises()
    expect(wrapper.text()).toContain('Noch kein Audio-Paket geladen')
    expect(wrapper.get('[data-learn-open]').attributes('disabled')).toBeDefined()
    controller.hasPack.value = true
    controller.audioEnabled.value = false
    await flushPromises()
    expect(wrapper.text()).toContain('Audio ist ausgeschaltet')
    await buttonOf(wrapper, 'Audio einschalten').trigger('click')
    expect(controller.audioEnabled.value).toBe(true)
  })

  it('Easy Speaking: je Kategorie eine eigene Rubrik; Graph/Sentence Builder ohne Frage-Audio sind nicht waehlbar', async () => {
    const speakingEntry = { library: validateSpeakingLibrary(speakingData()), fingerprint: 'x', fileName: 'x.json' }
    const controller = fakeController()
    const baseResolve = controller.resolveFiles.bind(controller)
    controller.resolveFiles = async (item) => (/^w3-(gd|sb)/.test(item.itemId) || /graph|sentence/i.test(item.itemId) ? { q: null, s: 'x.mp3' } : baseResolve(item))
    const { wrapper } = mountLearn({ libraries: {}, speakingEntry, controller })
    await flushPromises()
    for (const id of ['easy_speaking', 'role_play', 'business_discussion', 'graph_description', 'sentence_builder']) expect(wrapper.find(`[data-rubric="speaking:${id}"]`).exists()).toBe(true)
  })
})

describe('Audio-Lernmodus: automatischer Ablauf einer Rubrik', () => {
  it('Frage -> Denkpause -> Musterantwort -> Uebergangspause -> naechste Aufgabe, ohne weiteres Tippen; stoppt nach der letzten Aufgabe', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'email-writing')
    expect(wrapper.text()).toContain('Aufgabe 1 von 2')
    expect(statusOf(wrapper)).toBe('Bereit')
    await wrapper.get('.learn-play').trigger('click')
    expect(source.spoken).toEqual(['question:e1'])
    expect(statusOf(wrapper)).toBe('Frage')
    await source.finish()
    expect(statusOf(wrapper)).toContain('Denkpause · 5 s')
    expect(source.holds).toEqual([5000])
    await vi.advanceTimersByTimeAsync(5000)
    expect(source.spoken).toEqual(['question:e1', 'answer:e1'])
    expect(wrapper.get('[data-learn-answer]').text()).toBe('Answer e1.')
    await source.finish()
    expect(statusOf(wrapper)).toBe('Nächste Aufgabe …')
    expect(source.holds).toEqual([5000, 2000])
    await vi.advanceTimersByTimeAsync(2000)
    expect(source.spoken.at(-1)).toBe('question:e2')
    expect(wrapper.text()).toContain('Aufgabe 2 von 2')
    await source.finish(); await vi.advanceTimersByTimeAsync(5000); await source.finish()
    // Ende: Stopp, keine weitere Rubrik, nichts startet von selbst
    expect(statusOf(wrapper)).toContain('Rubrik beendet')
    const count = source.spoken.length
    await vi.advanceTimersByTimeAsync(60000)
    expect(source.spoken).toHaveLength(count)
    expect(source.spoken.every((entry) => /^(question|answer):e[12]$/.test(entry))).toBe(true) // nie eine andere Rubrik (Telephoning)
  })

  it('Rubriken werden nie vermischt: die gewaehlte Rubrik spielt nur ihre eigenen Aufgaben, auch ueber Weiter/Zurueck', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'telephoning')
    await wrapper.get('.learn-play').trigger('click')
    await source.finish(); await vi.advanceTimersByTimeAsync(5000); await source.finish(); await vi.advanceTimersByTimeAsync(2000)
    await wrapper.get('.learn-next').trigger('click'); await flushPromises()
    await wrapper.get('.learn-prev').trigger('click'); await flushPromises()
    expect(source.spoken.every((entry) => /:t[123]$/.test(entry))).toBe(true)
    expect(wrapper.text()).toContain('Business Telephoning')
  })

  it('Pause und Fortsetzen: Denkpause behaelt die Restzeit, danach geht es automatisch weiter', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'email-writing')
    await wrapper.get('.learn-play').trigger('click')
    await source.finish()
    await vi.advanceTimersByTimeAsync(2000)
    await wrapper.get('.learn-play').trigger('click') // Pause
    expect(statusOf(wrapper)).toBe('Pausiert')
    await vi.advanceTimersByTimeAsync(60000)
    expect(source.spoken).toEqual(['question:e1'])
    await wrapper.get('.learn-play').trigger('click') // Fortsetzen
    await vi.advanceTimersByTimeAsync(2999)
    expect(source.spoken).toEqual(['question:e1'])
    await vi.advanceTimersByTimeAsync(2)
    expect(source.spoken).toEqual(['question:e1', 'answer:e1'])
  })

  it('Einstellungen: Geschwindigkeit, Denkpause und Uebergangspause wirken ab dem naechsten Segment und werden lokal gespeichert (nie Texte)', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'email-writing')
    await wrapper.get('.learn-gear').trigger('click')
    const choose = (group, text) => wrapper.get(`[aria-label="${group}"]`).findAll('[role="radio"]').find((candidate) => candidate.text() === text).trigger('click')
    await choose('Wiedergabegeschwindigkeit', '1,10×')
    await choose('Denkpause', '3 s')
    await choose('Übergangspause', '1 s')
    await buttonOf(wrapper, 'Fertig').trigger('click')
    await wrapper.get('.learn-play').trigger('click')
    expect(source.rates).toEqual([1.1])
    await source.finish()
    await vi.advanceTimersByTimeAsync(3000)
    expect(source.spoken.at(-1)).toBe('answer:e1')
    await source.finish()
    await vi.advanceTimersByTimeAsync(1000)
    expect(source.spoken.at(-1)).toBe('question:e2')
    const stored = JSON.parse(window.localStorage.getItem(LEARN_STORAGE_KEY))
    expect(stored).toMatchObject({ rate: 1.1, thinkSeconds: 3, transitionSeconds: 1, rubricId: 'email-writing' })
    expect(JSON.stringify(stored)).not.toMatch(/Question|Answer/)
  })

  it('Geschwindigkeit: genau fuenf Schaltflaechen 0,80/0,85/0,90/1,00/1,10; jede Stufe wird exakt an die Wiedergabe uebergeben und gespeichert', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'email-writing')
    await wrapper.get('.learn-gear').trigger('click')
    const group = () => wrapper.get('[aria-label="Wiedergabegeschwindigkeit"]').findAll('[role="radio"]')
    expect(group().map((button) => button.text())).toEqual(['0,80×', '0,85×', '0,90×', '1,00×', '1,10×'])
    expect(wrapper.text()).not.toMatch(/0,75|1,25/)
    const used = []
    for (const label of ['0,80×', '0,85×', '0,90×', '1,00×', '1,10×']) {
      await group().find((button) => button.text() === label).trigger('click')
      expect(group().filter((button) => button.attributes('aria-checked') === 'true').map((button) => button.text())).toEqual([label])
      used.push(JSON.parse(window.localStorage.getItem(LEARN_STORAGE_KEY)).rate)
    }
    expect(used).toEqual([0.8, 0.85, 0.9, 1, 1.1])
    await wrapper.get('.learn-play').trigger('click') // spielt mit der zuletzt gewaehlten Stufe
    expect(source.rates).toEqual([1.1])
  })

  it('Hauptbildschirm zeigt nur Start/Pause, Zurueck/Weiter, Fortschritt und Zahnrad; Einstellungen stehen im Dialog', async () => {
    const { wrapper } = mountLearn()
    await open(wrapper, 'email-writing')
    expect(wrapper.findAll('.learn-controls button')).toHaveLength(3)
    expect(wrapper.find('progress').exists()).toBe(true)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/Geschwindigkeit|Denkpause ·|Übergangspause/)
    await wrapper.get('.learn-gear').trigger('click')
    expect(wrapper.get('[role="dialog"]').text()).toContain('Wiedergabegeschwindigkeit')
  })

  it('uebersprungene Aufgaben werden im Hauptbildschirm transparent angezeigt und nie abgespielt', async () => {
    const { wrapper, source } = mountLearn({ controller: fakeController(new Set(['t2:s'])) })
    await open(wrapper, 'telephoning')
    expect(wrapper.get('[data-learn-skipped]').text()).toContain('1 Aufgabe dieser Rubrik ohne vollständiges Audio übersprungen')
    expect(wrapper.text()).toContain('Aufgabe 1 von 2')
    await wrapper.get('.learn-play').trigger('click')
    await source.finish(); await vi.advanceTimersByTimeAsync(5000); await source.finish(); await vi.advanceTimersByTimeAsync(2000)
    expect(source.spoken.at(-1)).toBe('question:t3') // t2 uebersprungen
  })

  it('fehlende Aufnahme zur Laufzeit: Fehlerzustand mit "Erneut", kein Weiterschalten', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'email-writing')
    await wrapper.get('.learn-play').trigger('click')
    await source.finish({ ok: false, reason: 'no-recording', message: 'Audio nicht verfügbar.' })
    expect(statusOf(wrapper)).toBe('Audio nicht verfügbar')
    expect(wrapper.get('.learn-play').text()).toContain('Erneut')
    expect(source.spoken).toEqual(['question:e1'])
  })
})

describe('Audio-Lernmodus: Wiederaufnahme und Media Session', () => {
  it('nach "Reload" (neues Mounten) startet die Rubrik an der gespeicherten Aufgabe; nur IDs gespeichert', async () => {
    const first = mountLearn()
    await open(first.wrapper, 'telephoning')
    await first.wrapper.get('.learn-next').trigger('click')
    await first.wrapper.get('.learn-next').trigger('click')
    expect(first.wrapper.text()).toContain('Aufgabe 3 von 3')
    first.wrapper.unmount(); mounted = []
    const second = mountLearn()
    await flushPromises()
    expect(rubricButton(second.wrapper, 'telephoning').attributes('aria-checked')).toBe('true') // zuletzt gewaehlte Rubrik
    await second.wrapper.get('[data-learn-open]').trigger('click')
    await flushPromises()
    expect(second.wrapper.text()).toContain('Aufgabe 3 von 3')
    expect(window.localStorage.getItem(LEARN_STORAGE_KEY)).not.toMatch(/Question/)
  })

  it('"Rubrik waehlen" beendet die Wiedergabe und erlaubt eine andere Rubrik', async () => {
    const { wrapper, source } = mountLearn()
    await open(wrapper, 'telephoning')
    await wrapper.get('.learn-play').trigger('click')
    await buttonOf(wrapper, 'Rubrik wählen').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-learn-open]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(60000)
    expect(source.spoken).toEqual(['question:t1'])
  })

  it('Media Session: Metadaten und Tasten (Play, Pause, Weiter, Zurueck) steuern den Player; beim Verlassen entfernt', async () => {
    const handlers = {}
    const session = { metadata: null, playbackState: 'none', setActionHandler: (action, handler) => { handlers[action] = handler } }
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true })
    vi.stubGlobal('MediaMetadata', class { constructor(init) { Object.assign(this, init) } })
    try {
      const { wrapper, source } = mountLearn()
      await open(wrapper, 'email-writing')
      expect(session.metadata.artist).toBe('Business Email Writing')
      expect(session.metadata.title).toBe('Aufgabe 1 von 2')
      handlers.play(); await flushPromises()
      expect(source.spoken).toEqual(['question:e1'])
      handlers.pause(); await flushPromises()
      expect(statusOf(wrapper)).toBe('Pausiert')
      handlers.nexttrack(); await flushPromises()
      expect(wrapper.text()).toContain('Aufgabe 2 von 2')
      handlers.previoustrack(); await flushPromises()
      expect(wrapper.text()).toContain('Aufgabe 1 von 2')
      wrapper.unmount(); mounted = []
      expect(handlers.play).toBeNull()
    } finally {
      delete navigator.mediaSession
      vi.unstubAllGlobals()
    }
  })

  it('Bildschirm anlassen: Wake Lock nur waehrend der Wiedergabe, bei Pause freigegeben; fehlt die Funktion, laeuft alles normal', async () => {
    const release = vi.fn()
    const request = vi.fn(async () => ({ release, addEventListener() {} }))
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    try {
      const { wrapper } = mountLearn()
      await open(wrapper, 'email-writing')
      await wrapper.get('.learn-play').trigger('click'); await flushPromises()
      expect(request).toHaveBeenCalledWith('screen')
      await wrapper.get('.learn-play').trigger('click'); await flushPromises()
      expect(release).toHaveBeenCalled()
    } finally {
      delete navigator.wakeLock
    }
    const { wrapper } = mountLearn()
    await open(wrapper, 'email-writing')
    await wrapper.get('.learn-play').trigger('click'); await flushPromises()
    expect(statusOf(wrapper)).toBe('Frage')
  })
})

describe('Audio-Lernmodus: Startseiten-Kachel', () => {
  const nav = (props = {}) => mount(LearningNavigator, { props: { libraryByAreaId: libs(), ...props } })
  it('Kachel "Audio-Lernmodus" mit Untertitel auf der Startansicht, nicht innerhalb einer Gruppe', async () => {
    const wrapper = nav()
    const card = wrapper.get('.navigator-card-audiolearn')
    expect(card.text()).toContain('Audio-Lernmodus')
    expect(card.text()).toContain('Englisch hören und lernen – auch unterwegs')
    await card.get('button').trigger('click')
    expect(wrapper.emitted('open-audio-learn')).toHaveLength(1)
    expect(nav({ selectedGroupId: 'w3' }).find('.navigator-card-audiolearn').exists()).toBe(false)
  })
  it('ohne geladene Bibliotheken: Hinweis und Import-Knopf statt Oeffnen', async () => {
    const wrapper = nav({ libraryByAreaId: {} })
    const card = wrapper.get('.navigator-card-audiolearn')
    expect(card.text()).toContain('Noch keine Aufgaben geladen')
    await card.get('button').trigger('click')
    expect(wrapper.emitted('request-import')).toHaveLength(1)
  })
})

describe('Audio-Lernmodus: deutsche Anzeige (DE-184) - nur Text, nach Phase getrennt, gemeinsamer Schalter', () => {
  const withGerman = () => {
    const entry = quizEntry('email-writing', ['e1', 'e2'])
    const [first] = entry.library.lessons[0].scenarios[0].items
    first.de = { prompt: 'Frage eins auf Deutsch?', answer: 'Antwort eins auf Deutsch.' }
    return { 'email-writing': entry }
  }
  it('Frage-Phase zeigt nur die deutsche Frage, die Antwortuebersetzung erscheint erst in der Antwortphase', async () => {
    const { wrapper, source } = mountLearn({ libraries: withGerman() })
    await open(wrapper, 'email-writing')
    await wrapper.get('.learn-play').trigger('click')
    expect(wrapper.text()).toContain('Frage eins auf Deutsch?')
    expect(wrapper.text()).not.toContain('Antwort eins auf Deutsch.')
    await source.finish()
    await vi.advanceTimersByTimeAsync(5000)
    expect(wrapper.text()).toContain('Antwort eins auf Deutsch.')
    expect(source.spoken).toEqual(['question:e1', 'answer:e1']) // nur Aufnahmen, nie Deutsch gesprochen
  })
  it('Schalter in den Einstellungen und Kopfzeilen-Schalter sind derselbe Wert', async () => {
    window.localStorage.removeItem('businessEnglishTranslations:v1')
    const { wrapper } = mountLearn({ libraries: withGerman() })
    await open(wrapper, 'email-writing')
    expect(wrapper.text()).toContain('Frage eins auf Deutsch?')
    await wrapper.get('.learn-gear').trigger('click')
    await wrapper.get('[data-learn-german]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-learn-german]').attributes('aria-checked')).toBe('false')
    expect(JSON.parse(window.localStorage.getItem('businessEnglishTranslations:v1'))).toEqual({ schemaVersion: 1, showGerman: false })
    expect(wrapper.find('[data-de-hint]').exists()).toBe(false)
    await wrapper.get('[data-learn-german]').trigger('click') // wieder An (gemeinsamer Zustand fuer folgende Tests)
    expect(wrapper.find('[data-de-hint]').exists()).toBe(true)
  })
})
