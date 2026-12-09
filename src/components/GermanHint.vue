<script setup>
import { useGermanHints } from '../utils/germanHints.js'

defineProps({ text: { type: String, default: null }, label: { type: String, default: null } })
const { showGerman } = useGermanHints()
</script>

<template>
  <p v-if="showGerman && text" class="de-hint" lang="de" data-de-hint><span v-if="label" class="de-hint-tag">{{ label }}</span> {{ text }}</p>
</template>
