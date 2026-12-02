import { describe, expect, it } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import App from '../../App.vue'
import { AUDIO_NOTICE } from '../../utils/audioAttribution.js'

describe('KI-Kennzeichnung der Sprachaufnahmen', () => {
  it('zeigt im Footer genau den freigegebenen Kurzhinweis', () => {
    expect(AUDIO_NOTICE).toBe(
      'Die Sprachaufnahmen dieser Lernplattform sind KI-generiert. Lerninhalte und Audiodateien werden ausschließlich lokal importiert.',
    )
    expect(shallowMount(App).get('.app-footer .audio-notice').text()).toBe(AUDIO_NOTICE)
  })
})
