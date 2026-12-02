import { describe, expect, it } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import App from '../../App.vue'
import { AUDIO_ATTRIBUTION } from '../../utils/audioAttribution.js'

describe('KI-Kennzeichnung der Audioaufnahmen', () => {
  it('nennt synthetische Sprache und alle verwendeten Modelle/Stimmenquellen im Footer', () => {
    const footer = shallowMount(App).get('.app-footer')
    const text = footer.text()
    expect(text).toContain('künstlich erzeugt')
    for (const term of ['Phonon 31M', 'Apache-2.0', 'Pocket TTS', 'CC BY 4.0', 'Juniper', 'Imogen', 'Bryony', 'Stuart Bell', 'CC0']) {
      expect(text, term).toContain(term)
    }
    expect(AUDIO_ATTRIBUTION.paragraphs.length).toBeGreaterThan(1)
  })
})
