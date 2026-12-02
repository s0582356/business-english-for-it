import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// Die W3-V4-Inhaltsdatei liegt nur privat (gitignoriert) vor. Standardmaessig wird sie NICHT in
// das Bundle kompiliert: Der Produktionsbuild ist reproduzierbar ohne `private/` und liefert
// keinen Lerninhalt aus. Nur ein ausdruecklicher lokaler Build mit BUNDLE_W3_V4=1 bettet die
// Datei ein (gebundene Freigabe fuer Variante 1 steht aus, siehe M3-002-Uebergabe).
const W3_V4_JSON = fileURLToPath(new URL('./private/w3/w3-easy-speaking-discussion.json', import.meta.url))
const VIRTUAL_ID = 'virtual:w3-v4-content'
const RESOLVED_ID = `\0${VIRTUAL_ID}`

function w3V4ContentPlugin() {
  return {
    name: 'w3-v4-content',
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null
    },
    load(id) {
      if (id !== RESOLVED_ID) return null
      // Unter Vitest wird die Datei eingebettet, sofern sie lokal vorliegt (Integrationstests).
      const bundle = process.env.BUNDLE_W3_V4 === '1' || (process.env.VITEST && existsSync(W3_V4_JSON))
      if (!bundle) return 'export default null'
      if (!existsSync(W3_V4_JSON)) {
        throw new Error('BUNDLE_W3_V4=1, aber private/w3/w3-easy-speaking-discussion.json fehlt')
      }
      this.addWatchFile(W3_V4_JSON)
      return `export default ${readFileSync(W3_V4_JSON, 'utf8')}`
    },
  }
}

// Tests, die echte private Artefakte lesen (V4-Inhalt, 410er-ZIP, Plan), laufen nur mit lokal
// vorhandenen Fixtures. In einer sauberen Release-Kopie ohne `private/` werden sie ausgelassen.
const FIXTURES = [
  './private/w3/w3-easy-speaking-discussion.json',
  './private/READY_TO_IMPORT/business-english-audio-w3-v4-mixed-phonon-pocket-v2-r2.zip',
  './M2_HANDOFF/M2_AUDIO_PLAN.csv',
  './M1C_HANDOFF/M1C_REUSE_VERIFIZIERT.csv',
  './pilot-audio-004/pilot-manifest-app.json',
]
const HAS_FIXTURES = FIXTURES.every((path) => existsSync(fileURLToPath(new URL(path, import.meta.url))))
const FIXTURE_TESTS = [
  'appFix004r.integration', 'm2RealAudioImport', 'w3AudioPackCompatibilityLive002',
  'w3FullPackPreflightM1c', 'w3FullPackReadinessM1', 'w3PilotPack004', 'w3ReleaseGateM1d', 'w3V4IntegratedApp',
].map((name) => `**/${name}.test.js`)

export default defineConfig({
  plugins: [vue(), w3V4ContentPlugin()],
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: false,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    exclude: [...configDefaults.exclude, ...(HAS_FIXTURES ? [] : FIXTURE_TESTS)],
  },
})
