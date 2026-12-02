import { probeAudio, validateMp3 } from './mp3Validate.js'

// Einzelne MP3-Dateien fuer die Hoerverstehens-Uebungen: lokal im Browser abspielbar ueber Objekt-URLs.
// Nichts wird hochgeladen, gespeichert oder in den Build aufgenommen; die URLs leben nur im Speicher.
// Die Zuordnung zur Einheit erfolgt ueber den Dateinamen ("audioFile" der Einheit).

// Grosszuegig fuer eine einzelne Aufnahme (die vorhandene dauert ca. 5 Minuten bei rund 4,6 MB), aber begrenzt.
export const MAX_TRACK_BYTES = 30 * 1024 * 1024

export function isTrackFile(file) {
  const name = typeof file?.name === 'string' ? file.name.toLowerCase() : ''
  const type = typeof file?.type === 'string' ? file.type.toLowerCase() : ''
  return name.endsWith('.mp3') || type === 'audio/mpeg' || type === 'audio/mp3'
}

export function splitTrackFiles(files) {
  const trackFiles = []
  const otherFiles = []
  for (const file of [...files]) (isTrackFile(file) ? trackFiles : otherFiles).push(file)
  return { trackFiles, otherFiles }
}

// Liefert die neue Registry { [dateiname]: { fileName, size, url } } und einen Bericht. Eine gleichnamige Datei ersetzt
// die bisherige (deren URL wird freigegeben); fehlerhafte Dateien lassen die bisherigen Eintraege unveraendert.
export async function registerTracks(files, current = {}, createUrl = (file) => URL.createObjectURL(file), revokeUrl = (url) => URL.revokeObjectURL(url), probe = probeAudio) {
  const tracks = { ...current }
  const report = { loaded: [], errors: [] }
  for (const file of [...files]) {
    if (file.size === 0) {
      report.errors.push({ fileName: file.name, reason: 'Die Audiodatei ist leer.' })
      continue
    }
    if (file.size > MAX_TRACK_BYTES) {
      report.errors.push({ fileName: file.name, reason: `Audiodatei ist zu groß (höchstens ${Math.round(MAX_TRACK_BYTES / (1024 * 1024))} MB).` })
      continue
    }
    // 1. Strukturpruefung (ID3-Tag, Frame-Kette, Dateiende): eine Endung, ein MIME-Typ oder ein Dateikopf allein genuegen nicht.
    let check
    try {
      check = await validateMp3(file)
    } catch {
      check = { ok: false, reason: 'Datei kann nicht gelesen werden' }
    }
    if (!check.ok) {
      report.errors.push({ fileName: file.name, reason: `Datei ist keine gültige MP3-Datei (${check.reason}).` })
      continue
    }
    // 2. Probe durch den Browser. Erst danach wird eine gleichnamige, bisher gueltige Aufnahme ersetzt.
    const url = createUrl(file)
    let verdict = 'unknown'
    try {
      verdict = await probe(url)
    } catch {
      verdict = 'unknown'
    }
    if (verdict === 'error') {
      revokeUrl(url)
      report.errors.push({ fileName: file.name, reason: 'Der Browser kann diese Aufnahme nicht lesen (Datei möglicherweise beschädigt).' })
      continue
    }
    if (tracks[file.name]) revokeUrl(tracks[file.name].url)
    tracks[file.name] = { fileName: file.name, size: file.size, url }
    report.loaded.push({ fileName: file.name, size: file.size })
  }
  return { tracks, report }
}

export function releaseTracks(tracks, revokeUrl = (url) => URL.revokeObjectURL(url)) {
  for (const track of Object.values(tracks)) revokeUrl(track.url)
}
