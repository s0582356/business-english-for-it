<script setup>
// Hoerverstehen mit offenen, selbst formulierten Antworten. Es gibt KEINE automatische Bewertung:
// Nur wenn die Einheit eine verifizierte Musterloesung mitbringt (reference + keySource), kann sie nach dem eigenen
// Antwortversuch in einer getrennten Lernansicht eingeblendet werden. Antworten werden revisionsgebunden in App.vue verwaltet.
//
// Daneben kann jede Frage eine freiwillig aufklappbare Lern-Musterantwort tragen (modelAnswer): ohne vorherige Antwort,
// ohne Bewertung, standardmaessig verborgen. Sie ist ausdruecklich gekennzeichnet (maschinelle Transkription, noch kein
// offiziell geprueftes Loesungsschluessel) und nennt Quelle, Audiozeitbereich und Unsicherheiten. Das Auf- und Zuklappen
// beruehrt die eigene Antwort nicht (sie liegt revisionsgebunden in App.vue).
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import GermanHint from './GermanHint.vue'
import { useGermanHints } from '../utils/germanHints.js'
import { allModelAnswersVerified, answerKey, formatAudioTime, hasVerifiedKey } from '../utils/practiceLibrary.js'

const MODEL_NOTICES = {
  'machine-transcript': 'Lernmusterantwort auf Grundlage einer maschinellen Transkription – noch kein offiziell geprüfter Lösungsschlüssel.',
  verified: 'Lernmusterantwort, als geprüft markiert (Quelle siehe unten) – kein automatischer Bewertungsmaßstab.',
}

const props = defineProps({
  unit: { type: Object, required: true },
  // Echte, validierte libraryId der geladenen Uebungs-Bibliothek (aus App.vue). Sie gehoert zur Bindung eines vorgemerkten
  // Sprungs: Eine Einheit aus einer anderen Bibliothek ist nie dieselbe Uebung, auch wenn alle Inhalte gleich sind.
  libraryId: { type: String, default: '' },
  track: { type: Object, default: null }, // { fileName, url } oder null, wenn die MP3 nicht geladen ist
  answers: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['back', 'answer'])

const { showGerman } = useGermanHints()
const audioEl = ref(null)
const current = ref(0)
const revealed = ref({}) // questionId -> true (nur wenn ein eigener Antwortversuch vorliegt)
// Zwei getrennte Fehlerquellen: Laden/Dekodieren der Aufnahme (error-Ereignis) und Starten der Wiedergabe (play()).
// Ein spaeteres loadedmetadata beweist nur, dass die Metadaten da sind, NICHT dass die Wiedergabe funktioniert: Es
// loescht deshalb nur den Ladefehler. Ein Wiedergabefehler verschwindet erst nach einem erfolgreichen play()/playing
// oder wenn die Aufnahme tatsaechlich ausgetauscht wird.
const loadError = ref('')
const playError = ref('')
const audioError = computed(() => loadError.value || playError.value)
const solutionOpen = ref({}) // questionId -> true (freiwillig aufgeklappte Lern-Musterantwort)

const questions = computed(() => props.unit.questions)
const question = computed(() => questions.value[current.value])
const verified = computed(() => hasVerifiedKey(props.unit))
const modelCount = computed(() => props.unit.questions.filter((item) => item.modelAnswer !== undefined).length)
const modelSentence = computed(() => {
  const total = props.unit.questions.length
  // Die Kennzeichnung der Lernmusterantworten (alle "verified" oder nicht) betrifft nur diese, nie den Loesungsschluessel.
  if (allModelAnswersVerified(props.unit)) {
    return `Für alle ${total} Fragen gibt es eine als geprüft markierte Lernmusterantwort, die du freiwillig anzeigen kannst. Quelle und Prüfstatus stehen direkt bei der jeweiligen Antwort. Eine Lernmusterantwort ist kein Lösungsschlüssel.`
  }
  return `Für ${modelCount.value} von ${total} Fragen gibt es eine Lernmusterantwort, die du freiwillig anzeigen kannst. Quelle und Prüfstatus stehen direkt bei der jeweiligen Antwort.`
})
const modelAnswer = computed(() => question.value.modelAnswer ?? null)
const isSolutionOpen = computed(() => Boolean(solutionOpen.value[question.value.questionId]))
const solutionId = computed(() => `solution-${props.unit.unitId}-${question.value.questionId}`)
const audioRangeText = computed(() => (modelAnswer.value?.audioRange ? `${formatAudioTime(modelAnswer.value.audioRange.startSeconds)}–${formatAudioTime(modelAnswer.value.audioRange.endSeconds)}` : ''))
const keyOf = (item) => answerKey(props.unit, item.questionId)
const answerOf = (item) => props.answers[keyOf(item)] ?? ''
const isDone = (item) => answerOf(item).trim() !== ''
const doneCount = computed(() => questions.value.filter(isDone).length)
const text = computed({
  get: () => answerOf(question.value),
  set: (value) => emit('answer', { key: keyOf(question.value), value }),
})
const canReveal = computed(() => verified.value && question.value.reference !== undefined && isDone(question.value))

function go(index) {
  if (index >= 0 && index < questions.value.length) current.value = index
}

const PLAY_ERROR = 'Die Wiedergabe konnte nicht gestartet werden. Nutze die Abspielleiste.'
let playSeq = 0 // nur der zuletzt gestartete Wiedergabeversuch darf die Meldung setzen oder loeschen

async function startPlayback(el) {
  const attempt = ++playSeq
  try {
    await el.play()
    if (attempt === playSeq) playError.value = ''
  } catch {
    if (attempt === playSeq) playError.value = PLAY_ERROR
  }
}

async function play(fromStart = false) {
  const el = audioEl.value
  if (!el) return
  if (fromStart) el.currentTime = 0
  await startPlayback(el)
}

function toggleSolution() {
  const id = question.value.questionId
  solutionOpen.value = { ...solutionOpen.value, [id]: !solutionOpen.value[id] }
}

// Ein vorgemerkter Sprung ("Zur Hoerstelle", solange die Metadaten fehlen) gehoert zu genau einer Bindung: Bibliothek
// (libraryId), Uebung (Kennung + Inhaltsidentitaet), Frage, Audioquelle und Hoerstellen-Zeitbereich (Start und Ende). Er wird verworfen, wenn
// sich EINE dieser Angaben aendert, sowie bei neuem Klick, Fragewechsel und beim Entfernen der Komponente. Eine neue
// JavaScript-Objektreferenz der Einheit allein verwirft ihn nicht: Ist die Bindung unveraendert, bleibt die gueltige
// Nutzeraktion erhalten. Sein Listener bleibt nie dauerhaft haengen. (Ein Aenderung nur des Endes gilt bewusst auch als
// geaenderte Hoerstelle: der angezeigte Zeitbereich ist dann ein anderer als beim Klick.)
let pendingSeek = null

function cancelPendingSeek() {
  if (!pendingSeek) return
  pendingSeek.el.removeEventListener('loadedmetadata', pendingSeek.handler)
  pendingSeek = null
}

function currentRange(questionId) {
  return props.unit.questions.find((item) => item.questionId === questionId)?.modelAnswer?.audioRange ?? null
}

const unitIdentity = () => `${props.unit.unitId}@${props.unit.revision}`

function isStillValid(target) {
  const range = currentRange(target.questionId)
  return props.libraryId === target.library
    && unitIdentity() === target.unit
    && props.track?.url === target.url
    && range !== null && range.startSeconds === target.start && range.endSeconds === target.end
}

// Springt in der vorhandenen Abspielleiste zur Hoerstelle der aktuellen Frage und startet die Wiedergabe. Sind die
// Metadaten noch nicht geladen, wird der Sprung nach dem Laden ausgefuehrt (sofern er dann noch gueltig ist); ohne
// geladene Aufnahme gibt es nur die sichtbare Zeitmarke.
async function jumpTo() {
  const el = audioEl.value
  const range = modelAnswer.value?.audioRange
  if (!el || !range || !props.track) return
  cancelPendingSeek()
  const target = { library: props.libraryId, unit: unitIdentity(), questionId: question.value.questionId, start: range.startSeconds, end: range.endSeconds, url: props.track.url }
  const seek = () => {
    el.currentTime = Number.isFinite(el.duration) && el.duration > 0 ? Math.min(target.start, el.duration) : target.start
  }
  if (el.readyState >= 1) {
    seek()
  } else {
    const handler = () => {
      const live = pendingSeek
      cancelPendingSeek()
      if (live && live.target === target && isStillValid(target)) seek()
    }
    pendingSeek = { el, handler, target }
    el.addEventListener('loadedmetadata', handler, { once: true })
  }
  await startPlayback(el)
}

// Fehler beim Laden oder Dekodieren der Aufnahme (z. B. beschaedigte Datei) werden sichtbar gemeldet.
function onAudioError() {
  loadError.value = 'Die Aufnahme konnte nicht geladen oder abgespielt werden. Die Datei ist möglicherweise beschädigt – wähle sie erneut aus.'
}

// Metadaten geladen: der Ladefehler ist erledigt, ein Wiedergabefehler nicht.
function onAudioReady() {
  loadError.value = ''
}

// Die Wiedergabe laeuft tatsaechlich (auch ueber die Abspielleiste gestartet): ein frueherer Wiedergabefehler ist erledigt.
function onAudioPlaying() {
  playError.value = ''
}

// Echter Austausch der Aufnahme: alte Meldungen und vorgemerkte Spruenge gelten nicht mehr.
watch(() => props.track?.url, () => {
  cancelPendingSeek()
  playSeq += 1
  loadError.value = ''
  playError.value = ''
})
// Neue Einheit oder andere Bibliothek (z. B. nach Import): nur verwerfen, wenn die Bindung des vorgemerkten Sprungs nicht
// mehr stimmt (andere Bibliothek/Uebung/Frage/Zeitmarke/Quelle). Bei unveraenderter Bedeutung bleibt der Sprung erhalten.
// Ein verworfener Sprung wird nie wiederbelebt, auch nicht bei einer Rueckkehr zur frueheren Bibliothek (a -> b -> a).
watch([() => props.unit, () => props.libraryId], () => {
  if (pendingSeek && !isStillValid(pendingSeek.target)) cancelPendingSeek()
})
watch(current, cancelPendingSeek)
onBeforeUnmount(cancelPendingSeek)

function rewind(seconds = 10) {
  const el = audioEl.value
  if (el) el.currentTime = Math.max(0, el.currentTime - seconds)
}
</script>

<template>
  <section class="practice-view" aria-label="Hörverstehen">
    <button type="button" class="back-button" @click="emit('back')">← Zurück zur Lektion</button>
    <div class="navigator-heading">
      <p class="eyebrow">Hörverstehen · {{ unit.source }}</p>
      <h2>{{ unit.title }}</h2>
      <p class="practice-instruction" lang="en">{{ unit.instruction }}</p>
      <GermanHint :text="unit.de?.instruction" />
      <!-- Zwei getrennte Konzepte: der verifizierte Loesungsschluessel (nur reference + keySource, hasVerifiedKey) und die
           Lernmusterantwort (modelAnswer). Auch lauter "verified"-Lernmusterantworten ersetzen den Schluessel nie. -->
      <p class="practice-badge" :class="{ 'practice-badge-verified': verified }" role="note">
        <template v-if="verified">Mit Musterlösung (Quelle: {{ unit.keySource }}) – sie erscheint erst nach deinem eigenen Antwortversuch.</template>
        <template v-else>Übung ohne verifizierten Lösungsschlüssel – es gibt keine automatische Bewertung. Prüfe deine Antworten selbst beim erneuten Hören.</template>
        <template v-if="modelCount > 0">{{ ' ' + modelSentence }}</template>
      </p>
    </div>

    <div class="practice-audio">
      <template v-if="track">
        <audio ref="audioEl" class="practice-audio-player" controls preload="metadata" :src="track.url" :aria-label="`Aufnahme: ${unit.title}`" @error="onAudioError" @loadedmetadata="onAudioReady" @playing="onAudioPlaying" />
        <div class="practice-audio-actions">
          <button type="button" class="secondary-button" @click="play(true)">Von vorn abspielen</button>
          <button type="button" class="secondary-button" @click="rewind(10)">10 s zurück</button>
        </div>
        <p v-if="audioError" class="feedback-wrong" role="alert">{{ audioError }}</p>
      </template>
      <p v-else class="practice-missing" role="status">
        Die Aufnahme „{{ unit.audioFile }}“ ist nicht geladen. Wähle sie auf der Startseite zusammen mit den Bibliotheken im Dateiwähler aus (.mp3).
        Die Fragen kannst du trotzdem bearbeiten.
      </p>
    </div>

    <p class="practice-progress" role="status">{{ doneCount }} von {{ questions.length }} Fragen bearbeitet</p>
    <ol class="practice-chips" aria-label="Fragen">
      <li v-for="(item, index) in questions" :key="item.questionId">
        <button
          type="button"
          class="practice-chip"
          :class="{ 'practice-chip-done': isDone(item), 'practice-chip-current': index === current }"
          :aria-current="index === current ? 'step' : undefined"
          :aria-label="`Frage ${index + 1}, ${isDone(item) ? 'bearbeitet' : 'offen'}`"
          @click="go(index)"
        >{{ index + 1 }}</button>
      </li>
    </ol>

    <div class="question-card practice-question">
      <p class="eyebrow">Frage {{ current + 1 }} von {{ questions.length }} · {{ isDone(question) ? 'bearbeitet' : 'offen' }}</p>
      <h3 class="practice-question-text" lang="en">{{ question.text }}</h3>
      <GermanHint class="de-hint--prompt" :text="question.de?.text" />
      <label class="practice-label" :for="`answer-${unit.unitId}-${question.questionId}`">Deine Antwort auf Englisch</label>
      <textarea :id="`answer-${unit.unitId}-${question.questionId}`" v-model="text" class="practice-textarea" lang="en" rows="4" maxlength="2000" spellcheck="false" />
      <div class="practice-nav">
        <button type="button" class="secondary-button" :disabled="current === 0" @click="go(current - 1)">← Vorherige Frage</button>
        <button type="button" class="primary-button" :disabled="current === questions.length - 1" @click="go(current + 1)">Nächste Frage →</button>
      </div>

      <div v-if="modelAnswer" class="practice-solution">
        <button type="button" class="secondary-button practice-solution-toggle" :aria-expanded="isSolutionOpen" :aria-controls="solutionId" @click="toggleSolution">
          {{ isSolutionOpen ? 'Musterlösung ausblenden' : 'Musterlösung anzeigen' }}
        </button>
        <section v-if="isSolutionOpen" :id="solutionId" class="practice-solution-body" aria-label="Musterlösung">
          <p class="practice-badge" role="note">{{ MODEL_NOTICES[modelAnswer.status] }}</p>
          <h4>Englisch – Musterantwort</h4>
          <p class="practice-solution-en" lang="en">{{ modelAnswer.en }}</p>
          <template v-if="showGerman">
            <h4>Deutsch – Übersetzung</h4>
            <p lang="de">{{ modelAnswer.de }}</p>
          </template>
          <template v-if="modelAnswer.vocabulary.length">
            <h4>Wichtige Vokabeln und Formulierungen</h4>
            <dl class="practice-vocab">
              <div v-for="entry in modelAnswer.vocabulary" :key="entry.term"><dt lang="en">{{ entry.term }}</dt><dd v-if="showGerman" lang="de">{{ entry.de }}</dd></div>
            </dl>
          </template>
          <template v-if="modelAnswer.audioRange">
            <h4>Audiozeitbereich</h4>
            <p class="practice-listen-point">
              <strong>{{ audioRangeText }}</strong>
              <button v-if="track" type="button" class="secondary-button" @click="jumpTo()">Zur Hörstelle</button>
              <span v-else class="practice-small">(Aufnahme nicht geladen – Zeitmarke nur zur Orientierung)</span>
            </p>
          </template>
          <h4>Quelle und Unsicherheiten</h4>
          <p class="practice-small">{{ modelAnswer.source }}</p>
          <template v-if="modelAnswer.uncertainties.length">
            <p class="practice-small"><strong>Unsicher – bitte beim Anhören prüfen:</strong></p>
            <ul class="practice-uncertainties">
              <li v-for="item in modelAnswer.uncertainties" :key="item">{{ item }}</li>
            </ul>
          </template>
        </section>
      </div>

      <div v-if="verified && question.reference !== undefined" class="practice-key">
        <button type="button" class="secondary-button" :disabled="!canReveal" :aria-expanded="Boolean(revealed[question.questionId])" @click="revealed = { ...revealed, [question.questionId]: !revealed[question.questionId] }">
          {{ revealed[question.questionId] ? 'Musterlösung ausblenden' : 'Musterlösung anzeigen' }}
        </button>
        <p v-if="!isDone(question)" class="practice-small">Schreibe zuerst deine eigene Antwort, dann kannst du die Musterlösung ansehen.</p>
        <template v-else-if="revealed[question.questionId]">
          <div class="practice-reference" lang="en">{{ question.reference }}</div>
          <GermanHint :text="question.de?.reference" label="Deutsch:" />
        </template>
      </div>
    </div>

    <details v-if="unit.terms.length" class="practice-terms">
      <summary>Begriffe aus den Fragen wiederholen</summary>
      <p class="practice-small">Diese Begriffe stammen aus dem Arbeitsblatt. Kannst du jeden Begriff mit eigenen Worten erklären? Höre die passenden Stellen noch einmal.</p>
      <ul lang="en">
        <li v-for="term in unit.terms" :key="term">{{ term }}<span v-if="showGerman && unit.de?.glossary?.[term]" class="de-hint-inline" lang="de"> – {{ unit.de.glossary[term] }}</span></li>
      </ul>
    </details>
  </section>
</template>
