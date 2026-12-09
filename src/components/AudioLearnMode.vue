<script setup>
// Audio-Lernmodus (AUDIO-182): Englisch hoeren und lernen - auch unterwegs.
// Der Nutzer waehlt VOR der Hoersession genau EINE Rubrik. Danach laeuft ausschliesslich deren Liste in Lernreihenfolge:
//   Frage -> Denkpause -> Musterantwort -> Uebergangspause -> naechste Aufgabe ... bis zur letzten Aufgabe; dann Stopp (kein Wechsel der Rubrik).
// Gesprochen werden nur vorproduzierte Aufnahmen aus dem lokal geladenen Audio-Pack. Aufgaben ohne passende Frage- UND Antwort-Aufnahme
// werden uebersprungen und gezaehlt. Hauptbildschirm: Start/Pause, Vor/Zurueck, Fortschritt, Zahnrad; alles Weitere im Einstellungsmenue.
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import GermanHint from './GermanHint.vue'
import { useGermanHints } from '../utils/germanHints.js'
import { AUDIO_CONTROLLER_KEY } from '../utils/audioController.js'
import { NO_AUDIO_AREAS, buildRubrics, resolveRubricItems } from '../utils/audioLearnItems.js'
import { LEARN_STATUS, createAudioLearnPlayer } from '../utils/audioLearnPlayer.js'
import { LEARN_RATES, LEARN_THINK_SECONDS, LEARN_TRANSITION_SECONDS, formatLearnRate, loadAudioLearnState, saveAudioLearnState } from '../utils/audioLearnSettings.js'
import { createRecordingSource } from '../utils/audioLearnSources.js'

const props = defineProps({
  libraryByAreaId: { type: Object, default: () => ({}) },
  conflictsByAreaId: { type: Object, default: () => ({}) },
  speakingEntry: { type: Object, default: null },
  coachEntry: { type: Object, default: null },
  source: { type: Object, default: null }, // optionale Audio-Quelle (Tests)
})
const emit = defineEmits(['back'])

const audio = inject(AUDIO_CONTROLLER_KEY, null)
const source = props.source ?? createRecordingSource(audio)
const saved = loadAudioLearnState()
const settings = reactive({ rate: saved.rate, thinkSeconds: saved.thinkSeconds, transitionSeconds: saved.transitionSeconds, showText: saved.showText, keepScreenOn: saved.keepScreenOn })

// ---- Rubrikauswahl ----
const rubrics = computed(() => buildRubrics(props))
const resolved = reactive({}) // rubricId -> { items, skipped } (nach dem Aufloesen)
const loading = ref(true)
const selectedId = ref(saved.rubricId)
const audioOn = computed(() => (audio ? audio.audioEnabled.value : true))
const { showGerman, toggleGerman } = useGermanHints()
const hasPack = computed(() => (audio ? audio.hasPack.value : true))

async function resolveAll() {
  loading.value = true
  for (const rubric of rubrics.value) resolved[rubric.id] = await resolveRubricItems(rubric, audio)
  loading.value = false
  if (!rubrics.value.some((rubric) => rubric.id === selectedId.value)) selectedId.value = null
}
onMounted(resolveAll)
if (audio) watch(() => audio.packRevision.value, resolveAll)

const selectedRubric = computed(() => rubrics.value.find((rubric) => rubric.id === selectedId.value) ?? null)
const selectedInfo = computed(() => (selectedRubric.value ? resolved[selectedRubric.value.id] ?? null : null))
const canOpen = computed(() => Boolean(selectedInfo.value && selectedInfo.value.items.length > 0))

// ---- Player fuer die gewaehlte Rubrik ----
const stage = ref('select') // 'select' | 'play'
const items = shallowRef([])
const skipped = ref({ total: 0, noQuestion: 0, noAnswer: 0, noText: 0 })
const activeRubric = ref(null)
const view = ref(null)
let player = null

const item = computed(() => items.value[view.value?.index ?? 0] ?? null)
const status = computed(() => view.value?.status ?? LEARN_STATUS.READY)
const isPlaying = computed(() => [LEARN_STATUS.QUESTION, LEARN_STATUS.THINKING, LEARN_STATUS.ANSWER, LEARN_STATUS.ADVANCING].includes(status.value))
const answerVisible = computed(() => view.value?.phase === 'answer' || status.value === LEARN_STATUS.FINISHED)
const finished = computed(() => status.value === LEARN_STATUS.FINISHED)
const statusText = computed(() => {
  switch (status.value) {
    case LEARN_STATUS.QUESTION: return 'Frage'
    case LEARN_STATUS.THINKING: return `Denkpause · ${settings.thinkSeconds} s`
    case LEARN_STATUS.ANSWER: return 'Musterantwort'
    case LEARN_STATUS.ADVANCING: return 'Nächste Aufgabe …'
    case LEARN_STATUS.PAUSED: return 'Pausiert'
    case LEARN_STATUS.ERROR: return 'Audio nicht verfügbar'
    case LEARN_STATUS.FINISHED: return `Rubrik beendet – alle ${items.value.length} Aufgaben gehört`
    default: return 'Bereit'
  }
})
const playLabel = computed(() => (isPlaying.value ? 'Pause' : status.value === LEARN_STATUS.ERROR ? 'Erneut' : finished.value ? 'Nochmal' : 'Start'))

function persist() {
  saveAudioLearnState({ ...settings, rubricId: activeRubric.value?.id ?? selectedId.value, position: item.value ? { rubricId: activeRubric.value.id, key: item.value.key } : null })
}

function openRubric() {
  const rubric = selectedRubric.value
  const info = selectedInfo.value
  if (!rubric || !info || info.items.length === 0) return
  player?.dispose()
  activeRubric.value = rubric
  items.value = info.items
  skipped.value = info.skipped
  const restored = saved.position?.rubricId === rubric.id ? info.items.findIndex((candidate) => candidate.key === saved.position.key) : -1
  player = createAudioLearnPlayer({
    items: info.items,
    source,
    startIndex: Math.max(restored, 0),
    rate: settings.rate,
    thinkSeconds: settings.thinkSeconds,
    transitionSeconds: settings.transitionSeconds,
    onChange: (snapshot) => { view.value = snapshot },
  })
  view.value = player.state
  stage.value = 'play'
  persist()
  syncMediaSession()
}

function backToSelection() {
  player?.dispose()
  player = null
  releaseWakeLock()
  clearMediaSession()
  stage.value = 'select'
  persist()
}

watch(() => view.value?.index, () => { if (stage.value === 'play') { persist(); syncMediaSession() } })

function chooseRate(rate) { settings.rate = rate; player?.setRate(rate); persist() }
function chooseThink(seconds) { settings.thinkSeconds = seconds; player?.setThinkSeconds(seconds); persist() }
function chooseTransition(seconds) { settings.transitionSeconds = seconds; player?.setTransitionSeconds(seconds); persist() }
function toggleText() { settings.showText = !settings.showText; persist() }
function toggleKeepScreen() { settings.keepScreenOn = !settings.keepScreenOn; if (!settings.keepScreenOn) releaseWakeLock(); else syncWakeLock(); persist() }
function enableAudio() { audio?.setAudioEnabled(true) }

// ---- Einstellungsmenue ----
const settingsOpen = ref(false)
const gearButton = ref(null)
const closeButton = ref(null)
async function openSettings() { settingsOpen.value = true; await nextTick(); closeButton.value?.focus() }
async function closeSettings() { settingsOpen.value = false; await nextTick(); gearButton.value?.focus() }
function onKeydown(event) { if (event.key === 'Escape' && settingsOpen.value) closeSettings() }

// ---- Media Session (Sperrbildschirm-/Bluetooth-Tasten), nur wenn der Browser sie anbietet ----
const mediaSession = typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null
function setHandler(action, handler) {
  try { mediaSession?.setActionHandler(action, handler) } catch { /* Aktion in diesem Browser nicht unterstuetzt */ }
}
function syncMediaSession() {
  if (!mediaSession || !activeRubric.value) return
  try {
    if (typeof MediaMetadata === 'function') {
      mediaSession.metadata = new MediaMetadata({ title: item.value ? `Aufgabe ${item.value.number} von ${item.value.count}` : 'Audio-Lernmodus', artist: activeRubric.value.title, album: 'Business English' })
    }
    setHandler('play', () => player?.play())
    setHandler('pause', () => player?.pause())
    setHandler('nexttrack', () => player?.next())
    setHandler('previoustrack', () => player?.previous())
    mediaSession.playbackState = isPlaying.value ? 'playing' : 'paused'
  } catch { /* nur Zusatz */ }
}
function clearMediaSession() {
  if (!mediaSession) return
  for (const action of ['play', 'pause', 'nexttrack', 'previoustrack']) setHandler(action, null)
  try { mediaSession.playbackState = 'none' } catch { /* ignorieren */ }
}
watch(isPlaying, () => { if (stage.value === 'play') { syncMediaSession(); syncWakeLock() } })

// ---- Bildschirm anlassen (Screen Wake Lock), nur waehrend der Wiedergabe und nur wenn eingeschaltet; best effort ----
let wakeLock = null
async function syncWakeLock() {
  if (!settings.keepScreenOn || !isPlaying.value) return releaseWakeLock()
  if (wakeLock || typeof navigator === 'undefined' || !navigator.wakeLock?.request) return
  try {
    wakeLock = await navigator.wakeLock.request('screen')
    wakeLock.addEventListener?.('release', () => { wakeLock = null })
  } catch { wakeLock = null }
}
function releaseWakeLock() {
  const current = wakeLock
  wakeLock = null
  try { current?.release?.() } catch { /* ignorieren */ }
}
function onVisibility() {
  // Aufnahmen laufen im Hintergrund weiter (Audio-Element); nur der Bildschirm-Lock muss nach der Rueckkehr neu angefordert werden.
  if (!document.hidden && stage.value === 'play') syncWakeLock()
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  document.removeEventListener('keydown', onKeydown)
  player?.dispose()
  releaseWakeLock()
  clearMediaSession()
})
</script>

<template>
  <section class="learn-view" aria-label="Audio-Lernmodus">
    <!-- ================= Rubrik waehlen ================= -->
    <template v-if="stage === 'select'">
      <header class="learn-top">
        <button type="button" class="learn-back" @click="emit('back')">← Zurück</button>
      </header>
      <div class="learn-intro">
        <h2>Audio-Lernmodus</h2>
        <p>Wähle <strong>eine</strong> Rubrik. Sie läuft von der ersten bis zur letzten Aufgabe automatisch (Frage, Denkpause, Musterantwort) und stoppt dann.</p>
      </div>

      <p v-if="!hasPack" class="learn-error" role="status">Noch kein Audio-Paket geladen. Bitte zuerst die Audio-ZIP-Dateien importieren.</p>
      <p v-else-if="!audioOn" class="learn-error" role="status">Audio ist ausgeschaltet. <button type="button" class="learn-inline" @click="enableAudio">Audio einschalten</button></p>
      <p v-if="loading" class="learn-note" role="status">Aufgaben werden geprüft …</p>

      <div class="learn-rubrics" role="radiogroup" aria-label="Rubrik">
        <button
          v-for="rubric in rubrics"
          :key="rubric.id"
          type="button"
          role="radio"
          class="learn-rubric"
          :aria-checked="selectedId === rubric.id"
          :disabled="resolved[rubric.id] && resolved[rubric.id].items.length === 0"
          :data-rubric="rubric.id"
          @click="selectedId = rubric.id"
        >
          <span class="learn-rubric-icon" aria-hidden="true">{{ rubric.icon }}</span>
          <span class="learn-rubric-body">
            <strong>{{ rubric.title }}</strong>
            <small v-if="resolved[rubric.id]">
              {{ resolved[rubric.id].items.length }} {{ resolved[rubric.id].items.length === 1 ? 'Aufgabe' : 'Aufgaben' }} mit Audio<template v-if="resolved[rubric.id].skipped.total > 0"> · {{ resolved[rubric.id].skipped.total }} übersprungen (kein vollständiges Audio)</template>
            </small>
            <small v-else>wird geprüft …</small>
          </span>
        </button>
      </div>
      <p v-if="rubrics.length === 0 && !loading" class="learn-empty" role="status">Keine Lernbibliothek geladen. Bitte zuerst die Bibliotheken importieren.</p>

      <p class="learn-note">Ohne Frage-/Antwort-Aufnahmen und deshalb nicht dabei: {{ NO_AUDIO_AREAS.join(', ') }}.</p>

      <button type="button" class="primary-button learn-open" :disabled="!canOpen || !hasPack" data-learn-open @click="openRubric">Rubrik öffnen</button>
    </template>

    <!-- ================= Wiedergabe ================= -->
    <template v-else>
      <header class="learn-top">
        <button type="button" class="learn-back" data-learn-change @click="backToSelection">← Rubrik wählen</button>
        <button ref="gearButton" type="button" class="learn-gear" aria-label="Einstellungen" aria-haspopup="dialog" @click="openSettings">
          <span aria-hidden="true">⚙</span>
        </button>
      </header>

      <div v-if="item" class="learn-meta">
        <p class="learn-area">{{ activeRubric.title }}</p>
        <p class="learn-number" data-learn-number>Aufgabe {{ item.number }} von {{ item.count }}</p>
      </div>
      <progress v-if="item" class="learn-progress" :max="items.length" :value="(view.index ?? 0) + (finished ? 1 : 0)" aria-label="Fortschritt" />
      <p v-if="skipped.total > 0" class="learn-skipped" data-learn-skipped>{{ skipped.total }} {{ skipped.total === 1 ? 'Aufgabe' : 'Aufgaben' }} dieser Rubrik ohne vollständiges Audio übersprungen.</p>
      <p class="learn-status" :class="`learn-status-${status}`" role="status" aria-live="polite" data-learn-status>{{ statusText }}</p>

      <template v-if="item && settings.showText">
        <article class="learn-card learn-question" aria-label="Frage">
          <p class="learn-label">Frage</p>
          <p class="learn-text" lang="en" data-learn-question>{{ item.question }}</p>
          <GermanHint class="de-hint--learn" :text="item.german?.question" />
        </article>
        <article class="learn-card learn-answer" :class="{ 'learn-answer-hidden': !answerVisible }" aria-label="Musterantwort">
          <p class="learn-label">Musterantwort</p>
          <template v-if="answerVisible">
            <ul v-if="item.answerLines" class="learn-dialog" data-learn-answer>
              <li v-for="(line, position) in item.answerLines" :key="position">
                <span v-if="line.speaker" class="learn-speaker">{{ line.speaker }}</span>
                <span class="learn-text" lang="en">{{ line.text ?? line }}</span>
                <GermanHint class="de-hint--learn" :text="line.de" />
              </li>
            </ul>
            <p v-else class="learn-text" lang="en" data-learn-answer>{{ item.answer }}</p>
            <GermanHint class="de-hint--learn" :text="item.german?.answer" />
          </template>
          <p v-else class="learn-placeholder" aria-hidden="true">…</p>
        </article>
      </template>

      <p v-if="status === 'error'" class="learn-error" role="alert">{{ view.error }} Tippe auf „Erneut“, um es noch einmal zu versuchen.</p>
      <p v-if="!audioOn" class="learn-error" role="status">Audio ist ausgeschaltet. <button type="button" class="learn-inline" @click="enableAudio">Audio einschalten</button></p>

      <div class="learn-controls" role="group" aria-label="Wiedergabe">
        <button type="button" class="learn-button learn-prev" :disabled="(view.index ?? 0) === 0" @click="player.previous()">
          <span aria-hidden="true">⏮</span><span>Zurück</span>
        </button>
        <button type="button" class="learn-button learn-play" :aria-pressed="isPlaying" @click="player.toggle()">
          <span aria-hidden="true">{{ isPlaying ? '⏸' : '▶' }}</span><span>{{ playLabel }}</span>
        </button>
        <button type="button" class="learn-button learn-next" :disabled="(view.index ?? 0) >= items.length - 1" @click="player.next()">
          <span aria-hidden="true">⏭</span><span>Weiter</span>
        </button>
      </div>
    </template>

    <div v-if="settingsOpen" class="learn-backdrop" @click.self="closeSettings">
      <div class="learn-sheet" role="dialog" aria-modal="true" aria-labelledby="learn-settings-title">
        <div class="learn-sheet-head">
          <h2 id="learn-settings-title">Einstellungen</h2>
          <button ref="closeButton" type="button" class="learn-sheet-close" aria-label="Einstellungen schließen" @click="closeSettings">✕</button>
        </div>

        <fieldset class="learn-group">
          <legend>Wiedergabegeschwindigkeit</legend>
          <div class="learn-choices" role="radiogroup" aria-label="Wiedergabegeschwindigkeit">
            <button v-for="rate in LEARN_RATES" :key="rate" type="button" role="radio" class="learn-choice" :aria-checked="settings.rate === rate" @click="chooseRate(rate)">{{ formatLearnRate(rate) }}</button>
          </div>
        </fieldset>

        <fieldset class="learn-group">
          <legend>Denkpause (nach der Frage)</legend>
          <div class="learn-choices" role="radiogroup" aria-label="Denkpause">
            <button v-for="seconds in LEARN_THINK_SECONDS" :key="seconds" type="button" role="radio" class="learn-choice" :aria-checked="settings.thinkSeconds === seconds" @click="chooseThink(seconds)">{{ seconds }} s</button>
          </div>
        </fieldset>

        <fieldset class="learn-group">
          <legend>Übergangspause (nach der Antwort)</legend>
          <div class="learn-choices" role="radiogroup" aria-label="Übergangspause">
            <button v-for="seconds in LEARN_TRANSITION_SECONDS" :key="seconds" type="button" role="radio" class="learn-choice" :aria-checked="settings.transitionSeconds === seconds" @click="chooseTransition(seconds)">{{ seconds }} s</button>
          </div>
        </fieldset>

        <fieldset class="learn-group">
          <legend>Anzeige</legend>
          <button type="button" role="switch" class="learn-switch" :aria-checked="settings.showText" @click="toggleText">
            <span class="learn-switch-track" aria-hidden="true"><span class="learn-switch-thumb" /></span>
            <span>Fragen und Antworten als Text zeigen</span>
          </button>
          <button type="button" role="switch" class="learn-switch" data-learn-german :aria-checked="showGerman" @click="toggleGerman">
            <span class="learn-switch-track" aria-hidden="true"><span class="learn-switch-thumb" /></span>
            <span>Deutsche Übersetzung anzeigen (nur Text, keine Sprachausgabe)</span>
          </button>
          <button type="button" role="switch" class="learn-switch" :aria-checked="settings.keepScreenOn" @click="toggleKeepScreen">
            <span class="learn-switch-track" aria-hidden="true"><span class="learn-switch-thumb" /></span>
            <span>Bildschirm während der Wiedergabe anlassen</span>
          </button>
        </fieldset>

        <p class="learn-note">
          Auswahl und Start vor der Fahrt. Gesprochen werden nur die vorhandenen Aufnahmen aus deinem lokal geladenen Audio-Paket; es wird nichts hochgeladen.
          Ob die Wiedergabe auf dem iPhone bei gesperrtem Bildschirm weiterläuft, hängt von iOS ab und muss auf dem Gerät geprüft werden.
        </p>
        <button type="button" class="primary-button learn-done" @click="closeSettings">Fertig</button>
      </div>
    </div>
  </section>
</template>
