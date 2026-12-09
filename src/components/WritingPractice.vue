<script setup>
import GermanHint from './GermanHint.vue'
// Schlanke Schreibuebung: Originalaufgabe, freies Textfeld, Wortzaehler, Selbst-Checkliste.
// Keine automatische Bewertung und keine KI. Der Text wird revisionsgebunden gespeichert; Haken bleiben im Speicher (App.vue).
// Ereignis "update": Teiländerung { text } oder { checks: { [index]: boolean } }.
import { computed } from 'vue'
import { countWords } from '../utils/practiceLibrary.js'

const props = defineProps({
  unit: { type: Object, required: true },
  state: { type: Object, default: () => ({}) }, // { text, checks: { [index]: true } }
})
const emit = defineEmits(['back', 'update'])

const text = computed({
  get: () => props.state.text ?? '',
  set: (value) => emit('update', { text: value }),
})
const words = computed(() => countWords(text.value))
const target = computed(() => props.unit.targetWords)
const wordStatus = computed(() => {
  if (words.value === 0) return `Noch kein Text. Ziel: ungefähr ${target.value} Wörter.`
  if (words.value < target.value) return `${words.value} Wörter – noch ${target.value - words.value} bis ungefähr ${target.value}.`
  if (words.value === target.value) return `${words.value} Wörter – das Ziel von ungefähr ${target.value} ist erreicht.`
  return `${words.value} Wörter – ${words.value - target.value} mehr als das Ziel von ungefähr ${target.value}.`
})

// Es werden nur Teiländerungen gemeldet; App.vue mischt sie in den aktuellen Zustand (kein Überschreiben durch veraltete Props).
function toggleCheck(index, value) {
  emit('update', { checks: { [index]: value } })
}
</script>

<template>
  <section class="practice-view" aria-label="Schreibübung">
    <button type="button" class="back-button" @click="emit('back')">← Zurück zur Lektion</button>
    <div class="navigator-heading">
      <p class="eyebrow">Schreibübung · {{ unit.source }}</p>
      <h2>{{ unit.title }}</h2>
      <p class="practice-instruction" lang="en">{{ unit.instruction }}</p>
      <GermanHint :text="unit.de?.instruction" />
    </div>

    <div class="question-card practice-question">
      <label class="practice-label" :for="`writing-${unit.unitId}`">Dein Text auf Englisch</label>
      <textarea :id="`writing-${unit.unitId}`" v-model="text" class="practice-textarea practice-textarea-large" lang="en" rows="9" maxlength="5000" spellcheck="false" aria-describedby="writing-words" />
      <p id="writing-words" class="practice-words" role="status" aria-live="polite">{{ wordStatus }}</p>

      <fieldset class="practice-checklist">
        <legend>Selbstcheck – hake ab, was dein Text erfüllt</legend>
        <label v-for="(item, index) in unit.checklist" :key="index" class="practice-check">
          <input type="checkbox" :checked="Boolean(state.checks?.[index])" @change="toggleCheck(index, $event.target.checked)" />
          <span>{{ item }}</span>
        </label>
      </fieldset>
      <p class="practice-small">Das ist eine Übung zum Selbstprüfen: Es gibt keine automatische Bewertung.</p>
    </div>
  </section>
</template>
