import bundledW3V4 from 'virtual:w3-v4-content'
import { validateSpeakingLibrary } from './speakingLibrary.js'
import { W3_V4_FREEZE_SHA256 } from './w3PackReference.js'

// Die V4-Texte sind nur bei einem ausdruecklichen Build mit BUNDLE_W3_V4=1 Teil des Bundles
// (siehe vite.config.js). Ohne diese Variable ist der Eintrag null und die Bibliothek kommt
// ausschliesslich ueber den privaten Importweg. Bei eingebetteten Bytes entspricht der
// Fingerabdruck den unveraenderten Originalbytes; dadurch erkennt der Importpfad dieselbe Datei
// als Duplikat und kann weiterhin echte spaetere Versions-Upgrades verarbeiten.
export const BUNDLED_W3_V4_ENTRY = bundledW3V4
  ? Object.freeze({
      library: validateSpeakingLibrary(bundledW3V4),
      fingerprint: W3_V4_FREEZE_SHA256,
      fileName: 'w3-easy-speaking-discussion.json',
      bundled: true,
    })
  : null
