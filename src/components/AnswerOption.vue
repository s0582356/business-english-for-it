<script setup>
defineProps({
  option: {
    type: String,
    required: true,
  },
  // Optional: kurzer sichtbarer Text; gewaehlt/ausgewertet wird immer `option`.
  label: {
    type: String,
    default: null,
  },
  answerClass: {
    type: String,
    default: '',
  },
  isDisabled: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['select'])
</script>

<template>
  <button
    class="answer-button"
    :class="answerClass"
    type="button"
    :disabled="isDisabled"
    @click="emit('select', option)"
  >
    {{ label ?? option }}
  </button>
</template>
