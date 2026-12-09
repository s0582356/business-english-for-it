<script setup>
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import PrivateContentImporter from './components/PrivateContentImporter.vue'
import ScoreBox from './components/ScoreBox.vue'
import ChoiceCard from './components/ChoiceCard.vue'
import OrderedStepsTrainer from './components/OrderedStepsTrainer.vue'
import GapInputTrainer from './components/GapInputTrainer.vue'
import LearningNavigator from './components/LearningNavigator.vue'
import CoachUnitList from './components/CoachUnitList.vue'
import CoachRunner from './components/CoachRunner.vue'
import ChartFigure from './components/ChartFigure.vue'
import ListeningPractice from './components/ListeningPractice.vue'
import WritingPractice from './components/WritingPractice.vue'
import EasySpeaking from './components/EasySpeaking.vue'
import AudioLearnMode from './components/AudioLearnMode.vue'
import { AUDIO_CONTROLLER_KEY, createAudioController } from './utils/audioController.js'
import { PLAYBACK_RATE_MAX, PLAYBACK_RATE_MIN, PLAYBACK_RATE_STEP, formatPlaybackRate } from './utils/audioSettings.js'
import { recordItemResult, saveLastPosition, getAreaItemStatuses, getLastPosition, resolveNextOpenTarget } from './utils/progressStorage.js'
import { coachConflictMessage } from './utils/coachConflictMessage.js'
import { findUnmatchedBindings, getFigureForItem } from './utils/figureLibrary.js'
import { findPracticeUnit, writingKey } from './utils/practiceLibrary.js'
import { releaseTracks } from './utils/practiceAudio.js'
import { loadPracticeDrafts, saveListeningDraft, saveWritingDraft } from './utils/practiceDraftStorage.js'
import { createPrivateLibraryController } from './utils/privateLibraryController.js'
import { loadAudioPacks } from './utils/audioPack.js'
import { createAudioPackStorage } from './utils/audioPackStore.js'
import { BUNDLED_W3_V4_ENTRY } from './utils/w3BundledContent.js'
import { AUDIO_NOTICE } from './utils/audioAttribution.js'
import { useGermanHints } from './utils/germanHints.js'


const { showGerman, toggleGerman } = useGermanHints()
const THEME_STORAGE_KEY = 'businessEnglishTheme'

function getInitialTheme() {
  if (typeof window === 'undefined') return 'light'
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
  if (stored === 'light' || stored === 'dark') return stored
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark'
  return 'light'
}

function applyTheme(value) {
  if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', value)
}

const theme = ref(getInitialTheme())
applyTheme(theme.value)
const isDarkMode = computed(() => theme.value === 'dark')

function toggleTheme() {
  theme.value = isDarkMode.value ? 'light' : 'dark'
  applyTheme(theme.value)
  window.localStorage.setItem(THEME_STORAGE_KEY, theme.value)
}

// Audio ist reine Zusatzfunktion: Controller wird bereitgestellt, die Renderer
// nutzen ihn per inject (ohne Audio-Pack bleiben sie komplett unveraendert).
const audio = createAudioController()
provide(AUDIO_CONTROLLER_KEY, audio)
// Audio-Importstatus - immer identisch mit dem tatsaechlich aktiven Pack:
// audioLoaded = aktive(r) Pack(s), audioErrors = Fehler des letzten Imports (+ Hinweis, was weiter gilt).
const audioLoaded = ref([])
const audioErrors = ref([])
const audioErrorNote = ref('')
// Pilot-Packs (nur ein Teil des Profils) werden nie als vollstaendig geprueftes Profil dargestellt.
const audioPackStatusText = (entry) => {
  if (!entry.verified) return ''
  if (entry.pilot) return ` – PILOT: ${entry.files} von ${entry.expectedTotal} Aufnahmen geprüft (Profil ${entry.profile}, unvollständig, nur lokale Hörprobe)`
  return ` – vollständig geprüft, Profil ${entry.profile}`
}

// Audio-Packs werden ergaenzt (z. B. W2-Audio + Lerncoach-Audio), nicht ersetzt. Ein erneut gewaehltes
// ZIP mit demselben Dateinamen ersetzt sein altes Gegenstueck; kollidieren Audio-Dateinamen mit einem
// anderen geladenen Pack, bleibt der bisherige Zustand aktiv und die Kollision wird gemeldet.
function onAudioPackLoaded({ pack, report }) {
  if (pack) {
    // Jedes neue ZIP wird einzeln gegen das aktive Pack geprueft: ein kollidierendes ZIP wird abgelehnt,
    // unabhaengige gueltige ZIPs desselben Imports werden trotzdem ergaenzt.
    const added = audio.addPack(pack)
    const accepted = new Set(added.accepted)
    const loadedNow = report.loaded.filter((entry) => accepted.has(entry.fileName))
    audioLoaded.value = [...audioLoaded.value.filter((entry) => !accepted.has(entry.fileName)), ...loadedNow]
    audioErrors.value = [
      ...report.errors,
      ...added.rejected.map((entry) => ({ fileName: entry.fileName, reason: 'Audio-Pack ungültig: Audio-Dateinamen kommen auch in einem bereits geladenen Pack vor.' })),
    ]
    audioErrorNote.value = loadedNow.length > 0 ? 'Dieses ZIP wird nicht verwendet.' : 'Der bisher geladene Audio-Pack bleibt aktiv.'
    return added.accepted
  }
  // Kein gueltiger neuer Pack: ein bisher gueltiger Pack bleibt aktiv (und wird weiter angezeigt).
  audioErrorNote.value = audio.hasPack.value
    ? 'Der bisher geladene Audio-Pack bleibt aktiv.'
    : 'Die Lernbibliotheken funktionieren trotzdem, nur ohne Audio.'
  audioErrors.value = report.errors
  return []
}

// Importierte Audio-Packs (.zip) lokal speichern (IndexedDB, nur auf diesem Geraet) und beim Start ueber denselben
// Importpfad wiederherstellen. Gespeichert werden nur ZIPs, die der Import tatsaechlich aktiviert hat; ungueltige
// ZIPs veraendern den Speicher nie. Beim Wiederherstellen wird nichts abgespielt.
const audioStorage = createAudioPackStorage()
function onAudioPackImported(payload) {
  const accepted = onAudioPackLoaded(payload)
  audioStorage.save((payload.files ?? []).filter((file) => accepted.includes(file.name)))
}
// Jedes gespeicherte ZIP einzeln: ein defektes blockiert die anderen nicht.
const restoreAudioPack = async (file) => onAudioPackLoaded(await loadAudioPacks([file])).includes(file.name)

// iOS/Safari erlaubt programmatisches Abspielen erst, nachdem das (eine,
// wiederverwendete) Audio-Element per Nutzergeste entsperrt wurde.
function unlockAudio() {
  audio.unlock()
}

onMounted(() => {
  document.addEventListener('click', unlockAudio, true)
  document.addEventListener('touchend', unlockAudio, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', unlockAudio, true)
  document.removeEventListener('touchend', unlockAudio, true)
  audio.dispose()
  releaseTracks(practiceTracks.value)
})

const view = ref('home') // 'home' | 'lessons' | 'scenarios' | 'run' | 'result' | 'coach' | 'coach-run' | 'practice' | 'speaking' | 'audio-learn'

// Lerncoach: eigene Bibliothek (nur im Speicher), eigener Fortschritt (coachStorage.js).
const coachRegistry = ref({ entry: null, conflict: null })
const coachReport = ref(null)
const coachHadLibraryBefore = ref(false) // war vor dem letzten Coach-Import eine Bibliothek geladen? (nur fuer die Konfliktmeldung)
const coachSession = ref(null) // { unitId, mode } waehrend 'coach-run'
const coachUnit = computed(() => coachRegistry.value.entry?.library.units.find((unit) => unit.unitId === coachSession.value?.unitId) ?? null)

function onCoachLoaded(result) {
  coachHadLibraryBefore.value = Boolean(coachRegistry.value.entry)
  coachRegistry.value = { entry: result.entry, conflict: result.conflict }
  coachReport.value = result.report
}

// Diagramm-Figuren: optionale private Datei (nur im Speicher). Ohne sie bleibt jede Aufgabe unveraendert.
const figureRegistry = ref({ entry: null, conflict: null })
const figureReport = ref(null)

function onFiguresLoaded(result) {
  figureRegistry.value = { entry: result.entry, conflict: result.conflict }
  figureReport.value = result.report
}

const currentFigure = computed(() => {
  const item = currentItem.value
  if (!item || figureRegistry.value.conflict) return null
  return getFigureForItem(figureRegistry.value.entry, item.areaId, item.id)
})

// Bindungen auf Aufgaben, die in der geladenen Bibliothek des Bereichs nicht vorkommen (unabhaengig von der Importreihenfolge).
const unmatchedFigureItems = computed(() => {
  const entry = figureRegistry.value.entry
  if (!entry) return []
  return findUnmatchedBindings(entry, libraryRegistry.value.libraryByAreaId[entry.library.areaId])
})

// Uebungseinheiten (Hoerverstehen, Schreiben): optionale private Datei plus einzelne MP3-Aufnahmen.
// Freitextentwuerfe liegen lokal und revisionsgebunden im Browser; sie beruehren den Lernfortschritt nicht.
const practiceRegistry = ref({ entry: null, conflict: null })
const practiceReport = ref(null)
const practiceTracks = ref({}) // { [dateiname]: { fileName, size, url } }
const practiceAudioReport = ref(null)
// Antworten werden unter der Inhaltsidentitaet der Einheit abgelegt (unitId@revision), nicht unter der ID allein:
// Eine inhaltlich andere Bibliothek mit gleichen IDs sieht nie die Antworten einer anderen Uebung.
const storedPracticeDrafts = loadPracticeDrafts()
const practiceAnswers = ref(storedPracticeDrafts.answers) // { 'unitId@revision:questionId': text }
const writingStates = ref(Object.fromEntries(Object.entries(storedPracticeDrafts.writing).map(([key, text]) => [key, { text }]))) // { 'unitId@revision': { text, checks } }
const practiceUnitId = ref(null)

function onPracticeLoaded(result) {
  practiceRegistry.value = { entry: result.entry, conflict: result.conflict }
  practiceReport.value = result.report
  // Gibt es die geoeffnete Einheit nach einem akzeptierten Wechsel nicht mehr, zurueck zur Startansicht.
  if (view.value === 'practice' && (result.conflict || !findPracticeUnit(result.entry, practiceUnitId.value))) view.value = 'home'
}

function onPracticeAudioLoaded(result) {
  practiceTracks.value = result.tracks
  practiceAudioReport.value = result.report
}

const currentPracticeUnit = computed(() => (practiceRegistry.value.conflict ? null : findPracticeUnit(practiceRegistry.value.entry, practiceUnitId.value)))
const practiceTrack = computed(() => (currentPracticeUnit.value?.kind === 'listening' ? practiceTracks.value[currentPracticeUnit.value.audioFile] ?? null : null))

function openPractice(unitId) {
  if (practiceRegistry.value.conflict || !findPracticeUnit(practiceRegistry.value.entry, unitId)) return
  practiceUnitId.value = unitId
  view.value = 'practice'
}

function updatePracticeAnswer({ key, value }) {
  practiceAnswers.value = { ...practiceAnswers.value, [key]: value }
  saveListeningDraft(key, value)
}

function updateWriting(unit, patch) {
  const key = writingKey(unit)
  const current = writingStates.value[key] ?? {}
  writingStates.value = {
    ...writingStates.value,
    [key]: { ...current, ...(patch.text === undefined ? {} : { text: patch.text }), checks: { ...(current.checks ?? {}), ...(patch.checks ?? {}) } },
  }
  if (patch.text !== undefined) saveWritingDraft(key, patch.text)
}

function backFromPractice() {
  view.value = 'scenarios'
}

// W3 Easy Speaking & Discussion V4 ist in dieser isolierten App fest integriert. Der gemeinsame
// private Controller kann weiterhin eine echte spaetere Version einspielen; dieselben V4-Bytes
// werden als Duplikat erkannt und ersetzen den freigegebenen Standard nicht.
// Der Lernstatus liegt separat im localStorage (speakingProgress.js); Aufnahmen kommen aus dem gemeinsamen,
// hashbasiert aufgeloesten Audio-Pack ueber den bereitgestellten Audio-Controller.
const speakingRegistry = ref({ entry: BUNDLED_W3_V4_ENTRY, conflict: null })
const speakingReport = ref(null)

function onSpeakingLoaded(result) {
  const entry = result.entry ?? (result.conflict ? null : BUNDLED_W3_V4_ENTRY)
  speakingRegistry.value = { entry, conflict: result.conflict }
  speakingReport.value = result.report
  // Verschwindet die Bibliothek (Konflikt, Entfernen) waehrend sie offen ist, zurueck zur Startansicht.
  if (view.value === 'speaking' && (result.conflict || !entry)) view.value = 'home'
}

function openSpeaking() {
  if (!speakingRegistry.value.entry || speakingRegistry.value.conflict) return
  view.value = 'speaking'
}

function openAudioLearn() {
  view.value = 'audio-learn'
}

function openCoach() {
  if (!coachRegistry.value.entry || coachRegistry.value.conflict) return
  view.value = 'coach'
}

function backFromCoach() {
  view.value = 'home' // selectedGroupId bleibt: zurueck in die W3-Gruppe
}

function startCoachUnit({ unitId, mode }) {
  if (!coachRegistry.value.entry?.library.units.some((unit) => unit.unitId === unitId)) return
  coachSession.value = { unitId, mode: mode === 'review' ? 'review' : 'learn' }
  view.value = 'coach-run'
}

const libraryRegistry = ref({ libraryByAreaId: {}, conflictsByAreaId: {} })
const importReport = ref(null)
const importer = ref(null)
const selectedGroupId = ref(null) // geoeffnete Hauptkachel (z. B. 'w3'); bleibt beim Wechsel in Lektionen erhalten
const selectedAreaId = ref(null)
const selectedLessonId = ref(null)
const activeAreaId = ref(null)
const allItems = ref([])
const itemStatuses = ref({})
const progressTick = ref(0)

// Neu berechnet, sobald sich die geladenen Libraries aendern oder eine neue
// Antwort gespeichert wird (progressTick). Nur Bereiche mit geladener,
// konfliktfreier Library und mindestens einer noch offenen Aufgabe tauchen
// hier auf - siehe resolveNextOpenTarget. Der echte Fortschritt (itemStatus)
// bestimmt das Ziel, lastPosition dient nur als Startpunkt.
function resolveAreaResume(areaId, library) {
  return resolveNextOpenTarget(library, getAreaItemStatuses(areaId), getLastPosition(areaId))
}

const resumeByAreaId = computed(() => {
  progressTick.value
  const result = {}
  for (const [areaId, entry] of Object.entries(libraryRegistry.value.libraryByAreaId)) {
    if (libraryRegistry.value.conflictsByAreaId[areaId]) continue
    const target = resolveAreaResume(areaId, entry.library)
    if (target) result[areaId] = target
  }
  return result
})

const runItems = ref([])
const isReviewMode = ref(false)
const currentIndex = ref(0)
const selectedAnswer = ref(null)
const isAnswered = ref(false)
const score = ref(0)
const answeredLog = ref([]) // [{ id, correct }]
// Sprechhilfe zum Diagramm: frei, sobald die aktuelle Aufgabe tatsaechlich beantwortet wurde (richtig oder falsch).
// Abgeleitet aus dem Antwortablauf (recordAnswer), nicht gespeichert; gilt nur fuer genau diese Aufgabe.
const answeredItemId = ref(null)
const speakingUnlocked = computed(() => Boolean(currentItem.value) && answeredItemId.value === currentItem.value.id)

const currentItem = computed(() => runItems.value[currentIndex.value])
const upcomingItem = computed(() => (view.value === 'run' ? runItems.value[currentIndex.value + 1] ?? null : null))
const totalRunItems = computed(() => runItems.value.length)
const isLastItem = computed(() => currentIndex.value === totalRunItems.value - 1)
const wrongCount = computed(() => totalRunItems.value - score.value)
const scorePercentage = computed(() =>
  totalRunItems.value === 0 ? 0 : Math.round((score.value / totalRunItems.value) * 100),
)
const incorrectItemIds = computed(() => [...new Set(answeredLog.value.filter((entry) => !entry.correct).map((entry) => entry.id))])

const resultMessage = computed(() => {
  if (scorePercentage.value >= 90) return 'Sehr gut gemacht! Du hast die Aufgaben sicher gelöst.'
  if (scorePercentage.value >= 75) return 'Solide Basis – ein paar Punkte noch festigen.'
  if (scorePercentage.value >= 60) return 'Guter Start – wiederhole die offenen Punkte.'
  return 'Noch unsicher – lohnt sich, die Fehler zu wiederholen.'
})

// Navigation/Ansichtswechsel beendet laufendes Audio. Die naechste Frage wird
// leicht vorgeladen (nur Vorbereitung, kein Abspielen).
watch(view, () => audio.stop())
watch(upcomingItem, (item) => {
  if (item) audio.prefetchQuestion(item)
})

function startRun(items, { reviewMode = false } = {}) {
  runItems.value = items
  isReviewMode.value = reviewMode
  currentIndex.value = 0
  selectedAnswer.value = null
  isAnswered.value = false
  answeredItemId.value = null
  score.value = 0
  answeredLog.value = []
  view.value = 'run'
}

function onLibrariesLoaded(result) {
  libraryRegistry.value = { libraryByAreaId: result.libraryByAreaId, conflictsByAreaId: result.conflictsByAreaId }
  importReport.value = result.report
  itemStatuses.value = selectedAreaId.value ? getAreaItemStatuses(selectedAreaId.value) : {}
  view.value = 'home'
}

// Lokal gespeicherte private JSON-Bibliotheken (IndexedDB, nur auf diesem Geraet): beim Start wiederherstellen und
// ueber denselben Importpfad wie eine frisch gewaehlte Datei aktivieren. Der Controller gehoert der App (nicht dem
// Importer), weil der Importer nur in der Startansicht eingehaengt ist und nicht bei jeder Rueckkehr neu laden darf.
const privateLibraries = createPrivateLibraryController({
  getRegistries: () => ({ quiz: libraryRegistry.value, coach: coachRegistry.value, figures: figureRegistry.value, practice: practiceRegistry.value, speaking: speakingRegistry.value }),
  apply: { quiz: onLibrariesLoaded, coach: onCoachLoaded, figures: onFiguresLoaded, practice: onPracticeLoaded, speaking: onSpeakingLoaded },
})
onMounted(() => {
  privateLibraries.restore()
  audioStorage.restore(restoreAudioPack)
})
onBeforeUnmount(() => {
  privateLibraries.dispose()
})

function openGroup(groupId) {
  selectedGroupId.value = groupId
}

function backToGroups() {
  selectedGroupId.value = null
}

function openArea(areaId) {
  if (!libraryRegistry.value.libraryByAreaId[areaId] || libraryRegistry.value.conflictsByAreaId[areaId]) return
  selectedAreaId.value = areaId
  selectedLessonId.value = null
  itemStatuses.value = getAreaItemStatuses(areaId)
  view.value = 'lessons'
}

// Springt direkt zur naechsten noch offenen Aufgabe eines Bereichs (siehe
// resolveNextOpenTarget). Gibt es kein Ziel (nichts begonnen, alles erledigt),
// faellt es auf den normalen Bereichseinstieg zurueck - kein Crash.
function resumeArea(areaId) {
  const entry = libraryRegistry.value.libraryByAreaId[areaId]
  if (!entry || libraryRegistry.value.conflictsByAreaId[areaId]) return

  const target = resolveAreaResume(areaId, entry.library)
  if (!target) {
    openArea(areaId)
    return
  }

  selectedAreaId.value = areaId
  selectedLessonId.value = target.lessonId
  itemStatuses.value = getAreaItemStatuses(areaId)

  const lesson = entry.library.lessons.find((candidate) => candidate.lessonId === target.lessonId)
  const scenario = lesson.scenarios.find((candidate) => candidate.scenarioId === target.scenarioId)
  activeAreaId.value = areaId
  allItems.value = scenario.items
  // Resume-Run: ab dem Ziel nur noch Aufgaben ohne Progress-Eintrag (richtig
  // oder falsch zaehlt als bearbeitet), das Ziel selbst bleibt enthalten.
  // Der normale Szenario-Start (startScenario) bleibt linear.
  const statuses = itemStatuses.value
  const startIndex = Math.max(0, scenario.items.findIndex((item) => item.id === target.itemId))
  startRun(scenario.items.filter((item, index) => index >= startIndex && (item.id === target.itemId || !statuses[item.id])))
}

function openLesson(lessonId) {
  selectedLessonId.value = lessonId
  view.value = 'scenarios'
}

function startScenario(scenarioId) {
  const lesson = libraryRegistry.value.libraryByAreaId[selectedAreaId.value]?.library.lessons.find((candidate) => candidate.lessonId === selectedLessonId.value)
  const scenario = lesson?.scenarios.find((candidate) => candidate.scenarioId === scenarioId)
  if (!scenario) return
  activeAreaId.value = selectedAreaId.value
  allItems.value = scenario.items
  startRun(scenario.items)
}

function backToAreas() {
  selectedAreaId.value = null
  selectedLessonId.value = null
  view.value = 'home'
}

function backToLessons() {
  selectedLessonId.value = null
  view.value = 'lessons'
}

function recordAnswer(id, correct) {
  answeredItemId.value = id
  answeredLog.value.push({ id, correct })
  if (correct) score.value++

  recordItemResult(activeAreaId.value, id, correct)
  itemStatuses.value = { ...itemStatuses.value, [id]: { status: correct ? 'correct' : 'incorrect' } }
  const item = currentItem.value
  if (item?.lessonId && item?.scenarioId) {
    saveLastPosition(activeAreaId.value, { lessonId: item.lessonId, scenarioId: item.scenarioId, itemId: item.id })
  }
  progressTick.value++
}

function selectAnswer(option) {
  if (isAnswered.value) return
  selectedAnswer.value = option
  isAnswered.value = true
  recordAnswer(currentItem.value.id, option === currentItem.value.correctAnswer)
}

function onOrderedCompleted({ id, correct }) {
  recordAnswer(id, correct)
}

function onGapCompleted({ id, correct }) {
  recordAnswer(id, correct)
}

function nextItem() {
  currentIndex.value++
  selectedAnswer.value = null
  isAnswered.value = false
  answeredItemId.value = null
}

function finishRun() {
  view.value = 'result'
}

function repeatIncorrect() {
  const idsToRepeat = new Set(incorrectItemIds.value)
  const items = allItems.value.filter((item) => idsToRepeat.has(item.id))
  if (items.length === 0) return
  startRun(items, { reviewMode: true })
}

function restartFullRun() {
  startRun(allItems.value)
}

function backToHome() {
  view.value = selectedLessonId.value ? 'scenarios' : 'home'
}
</script>

<template>
  <main class="app-shell">
    <header class="app-header">
      <button
        type="button"
        class="theme-toggle"
        :aria-label="isDarkMode ? 'Light Mode aktivieren' : 'Dark Mode aktivieren'"
        :aria-pressed="isDarkMode"
        @click="toggleTheme"
      >
        <span aria-hidden="true">{{ isDarkMode ? '☀️' : '🌙' }}</span>
      </button>

      <p class="eyebrow">Business English</p>
      <h1>Deine persönliche Business-English-Lernplattform</h1>
      <p class="intro">Vokabular, Socialising, Telefonate und E-Mails für Studium, Praktikum und IT-Beruf.</p>

      <div class="german-settings" role="group" aria-label="Deutsche Übersetzungen">
        <button
          type="button"
          class="german-toggle"
          data-german-toggle
          :aria-pressed="showGerman"
          @click="toggleGerman"
        >
          <span aria-hidden="true">🇩🇪</span> Deutsch: {{ showGerman ? 'An' : 'Aus' }}
        </button>
      </div>

      <div v-if="audio.hasPack.value" class="audio-settings" role="group" aria-label="Audio-Einstellungen">
        <button
          type="button"
          class="audio-toggle"
          :aria-pressed="audio.audioEnabled.value"
          @click="audio.setAudioEnabled(!audio.audioEnabled.value)"
        >
          <span aria-hidden="true">🔊</span> Audio: {{ audio.audioEnabled.value ? 'An' : 'Aus' }}
        </button>
        <button
          type="button"
          class="audio-toggle"
          :aria-pressed="audio.autoPlay.value"
          :disabled="!audio.audioEnabled.value"
          @click="audio.setAutoPlay(!audio.autoPlay.value)"
        >
          Auto-Vorlesen: {{ audio.autoPlay.value ? 'An' : 'Aus' }}
        </button>
        <div class="audio-rate">
          <label class="audio-rate-label" for="audio-playback-rate">Sprechtempo: <strong>{{ formatPlaybackRate(audio.playbackRate.value) }}</strong></label>
          <div class="audio-rate-control">
            <span aria-hidden="true">{{ formatPlaybackRate(PLAYBACK_RATE_MIN) }}</span>
            <input
              id="audio-playback-rate"
              class="audio-rate-slider"
              type="range"
              :min="PLAYBACK_RATE_MIN"
              :max="PLAYBACK_RATE_MAX"
              :step="PLAYBACK_RATE_STEP"
              :value="audio.playbackRate.value"
              :aria-valuetext="formatPlaybackRate(audio.playbackRate.value)"
              @input="audio.setPlaybackRate($event.target.value)"
            />
            <span aria-hidden="true">{{ formatPlaybackRate(PLAYBACK_RATE_MAX) }}</span>
          </div>
        </div>
      </div>
    </header>

    <section v-if="view === 'home'" class="home-view">
      <LearningNavigator
        :library-by-area-id="libraryRegistry.libraryByAreaId"
        :conflicts-by-area-id="libraryRegistry.conflictsByAreaId"
        :item-statuses="itemStatuses"
        :resume-by-area-id="resumeByAreaId"
        :selected-group-id="selectedGroupId"
        :coach-entry="coachRegistry.entry"
        :coach-conflict="coachRegistry.conflict"
        :speaking-entry="speakingRegistry.entry"
        :speaking-conflict="speakingRegistry.conflict"
        @open-coach="openCoach"
        @open-speaking="openSpeaking"
        @open-audio-learn="openAudioLearn"
        @open-area="openArea"
        @resume-area="resumeArea"
        @open-group="openGroup"
        @back-to-groups="backToGroups"
        @request-import="importer?.openFilePicker()"
      />
      <PrivateContentImporter
        ref="importer"
        :controller="privateLibraries"
        :current-registry="libraryRegistry"
        :current-coach="coachRegistry"
        :current-figures="figureRegistry"
        :current-practice="practiceRegistry"
        :current-speaking="speakingRegistry"
        :current-tracks="practiceTracks"
        @coach-loaded="onCoachLoaded"
        @figures-loaded="onFiguresLoaded"
        @practice-loaded="onPracticeLoaded"
        @speaking-loaded="onSpeakingLoaded"
        @practice-audio-loaded="onPracticeAudioLoaded"
        @libraries-loaded="onLibrariesLoaded"
        @audio-pack-loaded="onAudioPackImported"
      />
      <section class="import-report" aria-label="Audio-Packs auf diesem Gerät" data-audio-storage>
        <p v-if="audioStorage.state.status === 'restoring'" class="explanation" role="status">Gespeicherte Audio-Packs werden wiederhergestellt …</p>
        <p v-else-if="audioStorage.state.status === 'unavailable'" class="explanation">Audio-Packs können in diesem Browser nicht gespeichert werden. Sie gelten nur für diese Sitzung.</p>
        <p v-else-if="audioStorage.state.status === 'error'" class="feedback-wrong">Der lokale Audio-Speicher konnte nicht gelesen werden.</p>
        <p v-else-if="audioStorage.state.stored.length === 0" class="explanation">Auf diesem Gerät sind noch keine Audio-Packs gespeichert.</p>
        <template v-else>
          <p v-for="entry in audioStorage.state.stored" :key="'stored-audio-' + entry.fileName" class="explanation">
            ✓ Audio-Pack gespeichert: {{ entry.fileName }} ({{ (entry.size / (1024 * 1024)).toFixed(1) }} MB){{ audioStorage.state.restored.includes(entry.fileName) ? ', beim Start wiederhergestellt' : '' }}
          </p>
        </template>
        <p v-if="audioStorage.state.problem" class="feedback-wrong" role="alert">{{ audioStorage.state.problem }}</p>
      </section>
      <section v-if="audioLoaded.length || audioErrors.length" class="import-report" aria-label="Audio-Pack-Bericht">
        <p v-for="entry in audioLoaded" :key="'audio-' + entry.fileName" class="explanation" :data-audio-pilot="entry.pilot ? 'true' : undefined" :data-audio-verified="entry.verified ? 'true' : undefined">
          Audio-Pack geladen: {{ entry.fileName }} ({{ entry.fileCount }} Audio-Dateien){{ audioPackStatusText(entry) }}
        </p>
        <p v-for="entry in audioErrors" :key="'audio-error-' + entry.fileName" class="feedback-wrong">Audio-Pack {{ entry.fileName }}: {{ entry.reason }} {{ audioErrorNote }}</p>
      </section>
      <section v-if="importReport" class="import-report" aria-label="Importbericht">
        <p v-for="entry in importReport.loaded" :key="'loaded-' + entry.fileName" class="explanation">Geladen: {{ entry.areaId }} ({{ entry.fileName }})</p>
        <p v-for="entry in importReport.upgrades" :key="'upgrade-' + entry.fileName" class="explanation">Aktualisiert auf Version {{ entry.libraryVersion }}: {{ entry.areaId }}</p>
        <p v-for="entry in importReport.duplicates" :key="'dup-' + entry.fileName" class="explanation">Duplikat übersprungen: {{ entry.fileName }}</p>
        <p v-for="entry in importReport.ignored" :key="'ignored-' + entry.fileName" class="explanation">Ignoriert (ältere Version als bereits geladen): {{ entry.fileName }}</p>
        <p v-for="entry in importReport.conflicts" :key="'conflict-' + entry.fileName" class="feedback-wrong">Konflikt bei „{{ entry.areaId }}": mehrere unterschiedliche Lernbibliotheken erkannt.</p>
        <p v-for="entry in importReport.errors" :key="'error-' + entry.fileName" class="feedback-wrong">Fehler in {{ entry.fileName }}: {{ entry.reason }}</p>
      </section>
      <section v-if="coachReport" class="import-report" aria-label="Lerncoach-Bericht">
        <p v-for="entry in coachReport.loaded" :key="'coach-loaded-' + entry.fileName" class="explanation">Lerncoach geladen: {{ entry.fileName }}</p>
        <p v-for="entry in coachReport.upgrades" :key="'coach-upgrade-' + entry.fileName" class="explanation">Lerncoach aktualisiert auf Version {{ entry.libraryVersion }} (gespeicherter Lernstand bleibt erhalten)</p>
        <p v-for="entry in coachReport.duplicates" :key="'coach-dup-' + entry.fileName" class="explanation">Lerncoach-Duplikat übersprungen: {{ entry.fileName }}</p>
        <p v-for="entry in coachReport.ignored" :key="'coach-ignored-' + entry.fileName" class="explanation">Lerncoach ignoriert (ältere Version als die geladene oder eine andere gewählte Datei): {{ entry.fileName }}</p>
        <p v-for="entry in coachReport.conflicts" :key="'coach-conflict-' + entry.fileName" class="feedback-wrong">{{ coachConflictMessage(entry, coachHadLibraryBefore) }}</p>
        <p v-for="entry in coachReport.errors" :key="'coach-error-' + entry.fileName" class="feedback-wrong">Fehler in {{ entry.fileName }}: {{ entry.reason }}</p>
      </section>
      <section v-if="figureReport || figureRegistry.conflict" class="import-report" aria-label="Figuren-Bericht">
        <p v-for="entry in figureReport?.loaded ?? []" :key="'figure-loaded-' + entry.fileName" class="explanation">Figuren geladen: {{ entry.fileName }}</p>
        <p v-for="entry in figureReport?.upgrades ?? []" :key="'figure-upgrade-' + entry.fileName" class="explanation">Figuren aktualisiert auf Version {{ entry.libraryVersion }}</p>
        <p v-for="entry in figureReport?.duplicates ?? []" :key="'figure-dup-' + entry.fileName" class="explanation">Figuren-Duplikat übersprungen: {{ entry.fileName }}</p>
        <p v-for="entry in figureReport?.ignored ?? []" :key="'figure-ignored-' + entry.fileName" class="explanation">Figuren ignoriert (ältere Version als die geladene oder eine andere gewählte Datei): {{ entry.fileName }}</p>
        <p v-for="entry in figureReport?.conflicts ?? []" :key="'figure-conflict-' + entry.fileName" class="feedback-wrong">Konflikt bei den Figuren: „{{ entry.fileName }}" widerspricht einer anderen Figuren-Datei. Es werden keine Figuren angezeigt; die Aufgaben selbst bleiben unverändert nutzbar.</p>
        <p v-for="entry in figureReport?.errors ?? []" :key="'figure-error-' + entry.fileName" class="feedback-wrong">Fehler in {{ entry.fileName }}: {{ entry.reason }} Die Aufgaben bleiben unverändert nutzbar.</p>
        <p v-if="unmatchedFigureItems.length" class="feedback-wrong">Hinweis: {{ unmatchedFigureItems.length }} Figur-Bindung(en) passen zu keiner geladenen Aufgabe ({{ unmatchedFigureItems.join(', ') }}).</p>
      </section>
      <section v-if="practiceReport || practiceAudioReport || practiceRegistry.conflict" class="import-report" aria-label="Übungs-Bericht">
        <p v-for="entry in practiceReport?.loaded ?? []" :key="'practice-loaded-' + entry.fileName" class="explanation">Übungen geladen: {{ entry.fileName }}</p>
        <p v-for="entry in practiceReport?.upgrades ?? []" :key="'practice-upgrade-' + entry.fileName" class="explanation">Übungen aktualisiert auf Version {{ entry.libraryVersion }}</p>
        <p v-for="entry in practiceReport?.duplicates ?? []" :key="'practice-dup-' + entry.fileName" class="explanation">Übungs-Duplikat übersprungen: {{ entry.fileName }}</p>
        <p v-for="entry in practiceReport?.ignored ?? []" :key="'practice-ignored-' + entry.fileName" class="explanation">Übungen ignoriert (ältere Version als die geladene oder eine andere gewählte Datei): {{ entry.fileName }}</p>
        <p v-for="entry in practiceReport?.conflicts ?? []" :key="'practice-conflict-' + entry.fileName" class="feedback-wrong">Konflikt bei den Übungen: „{{ entry.fileName }}" widerspricht einer anderen Übungs-Datei. Es werden keine Übungen angeboten; die Aufgaben selbst bleiben unverändert nutzbar.</p>
        <p v-for="entry in practiceReport?.errors ?? []" :key="'practice-error-' + entry.fileName" class="feedback-wrong">Fehler in {{ entry.fileName }}: {{ entry.reason }} Die Aufgaben bleiben unverändert nutzbar.</p>
        <p v-for="entry in practiceAudioReport?.loaded ?? []" :key="'track-loaded-' + entry.fileName" class="explanation">Aufnahme geladen: {{ entry.fileName }}</p>
        <p v-for="entry in practiceAudioReport?.errors ?? []" :key="'track-error-' + entry.fileName" class="feedback-wrong">Fehler in {{ entry.fileName }}: {{ entry.reason }}</p>
      </section>
      <section v-if="speakingReport || speakingRegistry.conflict" class="import-report" aria-label="Sprechübungs-Bericht">
        <p v-for="entry in speakingReport?.loaded ?? []" :key="'speaking-loaded-' + entry.fileName" class="explanation">Easy Speaking geladen: {{ entry.fileName }}</p>
        <p v-for="entry in speakingReport?.upgrades ?? []" :key="'speaking-upgrade-' + entry.fileName" class="explanation">Easy Speaking aktualisiert auf Version {{ entry.libraryVersion }} (Lernstatus bleibt erhalten)</p>
        <p v-for="entry in speakingReport?.duplicates ?? []" :key="'speaking-dup-' + entry.fileName" class="explanation">Easy-Speaking-Duplikat übersprungen: {{ entry.fileName }}</p>
        <p v-for="entry in speakingReport?.ignored ?? []" :key="'speaking-ignored-' + entry.fileName" class="explanation">Easy Speaking ignoriert (ältere Version als die geladene oder eine andere gewählte Datei): {{ entry.fileName }}</p>
        <p v-for="entry in speakingReport?.conflicts ?? []" :key="'speaking-conflict-' + entry.fileName" class="feedback-wrong">Konflikt bei Easy Speaking: „{{ entry.fileName }}" widerspricht einer anderen Sprech-Datei. Es werden keine Sprechübungen angeboten.</p>
        <p v-for="entry in speakingReport?.errors ?? []" :key="'speaking-error-' + entry.fileName" class="feedback-wrong">Fehler in {{ entry.fileName }}: {{ entry.reason }}</p>
      </section>
    </section>

    <CoachUnitList
      v-else-if="view === 'coach'"
      :coach-entry="coachRegistry.entry"
      @back="backFromCoach"
      @start-unit="startCoachUnit"
    />

    <CoachRunner
      v-else-if="view === 'coach-run' && coachUnit"
      :key="`${coachUnit.unitId}:${coachSession.mode}`"
      :unit="coachUnit"
      :mode="coachSession.mode"
      @back="view = 'coach'"
    />

    <LearningNavigator
      v-else-if="view === 'lessons' || view === 'scenarios'"
      :library-by-area-id="libraryRegistry.libraryByAreaId"
      :conflicts-by-area-id="libraryRegistry.conflictsByAreaId"
      :item-statuses="itemStatuses"
      :selected-area-id="selectedAreaId"
      :selected-lesson-id="view === 'scenarios' ? selectedLessonId : null"
      :practice-entry="practiceRegistry.conflict ? null : practiceRegistry.entry"
      :practice-tracks="practiceTracks"
      @open-lesson="openLesson"
      @start-scenario="startScenario"
      @open-practice="openPractice"
      @back-to-areas="backToAreas"
      @back-to-lessons="backToLessons"
    />

    <AudioLearnMode
      v-else-if="view === 'audio-learn'"
      :library-by-area-id="libraryRegistry.libraryByAreaId"
      :conflicts-by-area-id="libraryRegistry.conflictsByAreaId"
      :speaking-entry="speakingRegistry.conflict ? null : speakingRegistry.entry"
      :coach-entry="coachRegistry.conflict ? null : coachRegistry.entry"
      @back="view = 'home'"
    />

    <EasySpeaking
      v-else-if="view === 'speaking' && speakingRegistry.entry && !speakingRegistry.conflict"
      :key="`${speakingRegistry.entry.library.libraryId}@${speakingRegistry.entry.library.libraryVersion}`"
      :entry="speakingRegistry.entry"
      @back="view = 'home'"
    />

    <ListeningPractice
      v-else-if="view === 'practice' && currentPracticeUnit?.kind === 'listening'"
      :key="`${currentPracticeUnit.unitId}@${currentPracticeUnit.revision}`"
      :unit="currentPracticeUnit"
      :library-id="practiceRegistry.entry?.library.libraryId ?? ''"
      :track="practiceTrack"
      :answers="practiceAnswers"
      @answer="updatePracticeAnswer"
      @back="backFromPractice"
    />

    <WritingPractice
      v-else-if="view === 'practice' && currentPracticeUnit?.kind === 'writing'"
      :key="`${currentPracticeUnit.unitId}@${currentPracticeUnit.revision}`"
      :unit="currentPracticeUnit"
      :state="writingStates[writingKey(currentPracticeUnit)] ?? {}"
      @update="(patch) => updateWriting(currentPracticeUnit, patch)"
      @back="backFromPractice"
    />

    <section v-else-if="view === 'run' && currentItem" class="quiz-layout">
      <button type="button" class="back-button quiz-back-button" @click="backToHome">← Zur Szenarioübersicht</button>
      <ScoreBox :current-item-index="currentIndex" :total-items="totalRunItems" :score="score" />
      <p v-if="audio.autoplayBlocked.value" class="audio-hint" role="status">
        Automatisches Vorlesen wurde vom Browser blockiert – tippe auf 🔊, um die Frage zu hören.
      </p>

      <div class="quiz-main">
        <ChartFigure v-if="currentFigure" :key="`${currentItem.areaId}:${currentItem.id}`" :figure="currentFigure" :speaking-unlocked="speakingUnlocked" />

        <ChoiceCard
          v-if="currentItem.type === 'choice'"
          :item="currentItem"
          :selected-answer="selectedAnswer"
          :is-answered="isAnswered"
          :is-last-item="isLastItem"
          @select-answer="selectAnswer"
          @next-item="nextItem"
          @finish="finishRun"
        />

        <OrderedStepsTrainer
          v-else-if="currentItem.type === 'ordered'"
          :item="currentItem"
          :is-last-item="isLastItem"
          @completed="onOrderedCompleted"
          @next-item="nextItem"
          @finish="finishRun"
        />

        <GapInputTrainer
          v-else-if="currentItem.type === 'gap'"
          :item="currentItem"
          :is-last-item="isLastItem"
          @completed="onGapCompleted"
          @next-item="nextItem"
          @finish="finishRun"
        />

        <section v-else class="question-card unsupported-item" role="alert">
          <h2>Dieser Aufgabentyp wird nicht unterstützt.</h2>
          <p class="explanation">Die Aufgabe kann nicht sicher angezeigt werden. Bitte kehre zur Szenarioübersicht zurück.</p>
        </section>
      </div>
    </section>

    <section v-else-if="view === 'result'" class="result-card">
      <p class="eyebrow">{{ isReviewMode ? 'Wiederholung abgeschlossen' : 'Runde abgeschlossen' }}</p>
      <h2>Ergebnis</h2>

      <div class="result-grid" aria-label="Ergebnisübersicht">
        <div>
          <span>Items</span>
          <strong>{{ totalRunItems }}</strong>
        </div>
        <div>
          <span>Richtig</span>
          <strong>{{ score }}</strong>
        </div>
        <div>
          <span>Falsch</span>
          <strong>{{ wrongCount }}</strong>
        </div>
        <div>
          <span>Prozentwert</span>
          <strong>{{ scorePercentage }}%</strong>
        </div>
      </div>

      <p class="result-message">{{ resultMessage }}</p>
      <p v-if="incorrectItemIds.length === 0" class="perfect-message">
        Alle Items richtig gelöst – keine Wiederholung nötig.
      </p>

      <div class="result-actions">
        <button v-if="incorrectItemIds.length > 0" class="primary-button" type="button" @click="repeatIncorrect">
          Fehler wiederholen
        </button>
        <button class="secondary-button" type="button" @click="restartFullRun">Neu starten</button>
        <button class="secondary-button" type="button" @click="backToHome">Zur Startseite</button>
      </div>
    </section>

    <footer class="app-footer">
      <p class="audio-notice">{{ AUDIO_NOTICE }}</p>
      <span>Business English · V2</span>
    </footer>
  </main>
</template>
