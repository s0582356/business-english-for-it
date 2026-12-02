// Strukturpruefung einer MP3-Datei lokal im Browser (keine Bibliothek, kein Dienst).
//
// Geprueft wird der gesamte Aufbau, nicht nur der Dateikopf:
//   1. optionaler ID3v2-Tag am Anfang: vollstaendiger 10-Byte-Kopf, gueltige Version/Flags, synchsafe Groesse,
//      der Tag muss innerhalb der Datei enden und es muss Audio dahinter folgen;
//   2. direkt danach (nach hoechstens MAX_PADDING Nullbytes) muss ein gueltiger MPEG-Audio-Frame beginnen
//      (Sync, bekannte Version/Layer, gueltiger Bitraten-/Abtastraten-Index);
//   3. ab dort wird die Frame-Kette bis zum Dateiende Frame fuer Frame nachgerechnet (Laenge aus Bitrate, Abtastrate und
//      Padding): Jeder folgende Frame muss exakt dort beginnen, in Version, Layer und Abtastrate zum ersten passen und
//      vollstaendig in der Datei liegen;
//   4. am Ende sind nur ein ID3v1-Tag ("TAG", 128 Byte) oder wenige Nullbytes erlaubt. APEv2-Anhaenge ("APETAGEX")
//      werden bewusst NICHT unterstuetzt und kontrolliert abgelehnt: Eine halbe APE-Pruefung (nur der Marker, beliebige
//      Restdaten) waere keine Pruefung, eine vollstaendige lohnt fuer Aufnahmen dieser Art nicht (die vorhandene
//      Original-Aufnahme hat keinen APE-Tag). Betroffene Dateien lassen sich ohne APE-Tag neu speichern;
//   5. es muessen mindestens MIN_FRAMES Frames vorhanden sein.
// Die Datei wird in Bloecken von CHUNK Bytes gelesen (nicht komplett im Speicher).
//
// Grenze: Das belegt einen konsistenten MPEG-Aufbau, aber keine fehlerfreie Dekodierbarkeit der Audiodaten (Frame-Inhalte
// werden nicht dekodiert). Ob der Browser die Datei abspielen kann, prueft zusaetzlich practiceAudio.js (Metadaten-Probe)
// und die Abspielleiste meldet Wiedergabefehler sichtbar.

const CHUNK = 1024 * 1024
export const MIN_FRAMES = 8
const MAX_PADDING = 4096
const MAX_ID3_TAGS = 3

// Bitraten (kbit/s) je Index 1..14; Zeilen: V1L1, V1L2, V1L3, V2L1, V2L2/L3.
const BITRATES = {
  v1l1: [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  v1l2: [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  v1l3: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2l1: [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  v2l23: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
const SAMPLE_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] } // Schluessel: Versionsbits

// Liest einen Frame-Kopf bei Offset p aus dem Puffer; null, wenn er ungueltig ist.
function parseFrameHeader(bytes, p) {
  const b0 = bytes[p]
  const b1 = bytes[p + 1]
  const b2 = bytes[p + 2]
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null
  const versionBits = (b1 >> 3) & 3
  const layerBits = (b1 >> 1) & 3
  if (versionBits === 1 || layerBits === 0) return null // reserviert
  const bitrateIndex = b2 >> 4
  const rateIndex = (b2 >> 2) & 3
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null // frei/ungueltig
  const layer = 4 - layerBits // 1, 2, 3
  const isV1 = versionBits === 3
  const table = isV1 ? BITRATES[`v1l${layer}`] : layer === 1 ? BITRATES.v2l1 : BITRATES.v2l23
  const bitrate = table[bitrateIndex - 1] * 1000
  const sampleRate = SAMPLE_RATES[versionBits][rateIndex]
  const padding = (b2 >> 1) & 1
  const length = layer === 1
    ? (Math.floor((12 * bitrate) / sampleRate) + padding) * 4
    : Math.floor(((layer === 3 && !isV1 ? 72 : 144) * bitrate) / sampleRate) + padding
  const samples = layer === 1 ? 384 : layer === 2 || isV1 ? 1152 : 576
  return { versionBits, layer, sampleRate, length, samples }
}

function fail(reason) {
  return { ok: false, reason }
}

// Liefert { ok: true, frames, durationSeconds } oder { ok: false, reason }.
export async function validateMp3(file) {
  const size = file.size
  if (size < 4) return fail('Datei ist zu klein für eine MP3-Datei')

  let start = 0
  let chunk = new Uint8Array(0)
  const load = async (position) => {
    start = position
    chunk = new Uint8Array(await file.slice(position, Math.min(size, position + CHUNK + 16)).arrayBuffer())
  }
  const has = (position, length) => position >= start && position + length <= start + chunk.length
  const ensure = async (position, length) => {
    if (!has(position, length)) await load(position)
    return has(position, length)
  }

  let pos = 0
  let tags = 0
  while (true) {
    if (!(await ensure(pos, 3)) || chunk[pos - start] !== 0x49 || chunk[pos - start + 1] !== 0x44 || chunk[pos - start + 2] !== 0x33) break
    if (++tags > MAX_ID3_TAGS) return fail('zu viele ID3-Tags am Dateianfang')
    if (!(await ensure(pos, 10))) return fail('ID3-Kopf ist abgeschnitten')
    const o = pos - start
    const [major, revision, flags] = [chunk[o + 3], chunk[o + 4], chunk[o + 5]]
    if (![2, 3, 4].includes(major) || revision === 0xff) return fail('ID3-Version ist ungültig')
    if ((major === 2 ? flags & 0x3f : major === 3 ? flags & 0x1f : flags & 0x0f) !== 0) return fail('ID3-Flags sind ungültig')
    const sizeBytes = [chunk[o + 6], chunk[o + 7], chunk[o + 8], chunk[o + 9]]
    if (sizeBytes.some((value) => value & 0x80)) return fail('ID3-Größenangabe ist ungültig')
    const tagSize = (sizeBytes[0] << 21) | (sizeBytes[1] << 14) | (sizeBytes[2] << 7) | sizeBytes[3]
    const footer = major === 4 && (flags & 0x10) ? 10 : 0
    pos += 10 + tagSize + footer
    if (pos >= size) return fail('ID3-Tag ist abgeschnitten oder es folgt kein Audio')
  }

  // Wenige Nullbytes zwischen Tag und Audio sind erlaubt.
  let padding = 0
  while (await ensure(pos, 1)) {
    if (chunk[pos - start] !== 0) break
    if (++padding > MAX_PADDING) return fail('zu viele Füllbytes vor den Audiodaten')
    pos += 1
  }

  let frames = 0
  let seconds = 0
  let first = null
  while (true) {
    if (pos === size) break
    if (!(await ensure(pos, Math.min(4, size - pos)))) return fail('Datei kann nicht gelesen werden')
    const remaining = size - pos
    // Anhaenge am Ende (erst nach mindestens einem Frame): ID3v1 ist erlaubt, APEv2 wird abgelehnt (siehe Kopfkommentar).
    if (frames > 0) {
      if (remaining === 128 && (await ensure(pos, 3)) && chunk[pos - start] === 0x54 && chunk[pos - start + 1] === 0x41 && chunk[pos - start + 2] === 0x47) break
      if (remaining >= 8 && (await ensure(pos, 8)) && String.fromCharCode(...chunk.slice(pos - start, pos - start + 8)) === 'APETAGEX') return fail('APEv2-Anhang am Dateiende wird nicht unterstützt (bitte ohne APE-Tag speichern)')
    }
    if (remaining < 4) {
      if (frames > 0 && (await ensure(pos, remaining)) && chunk.slice(pos - start, pos - start + remaining).every((value) => value === 0)) break
      return fail(frames === 0 ? 'keine MPEG-Audiodaten gefunden' : 'Datei ist abgeschnitten (unvollständiger Frame am Ende)')
    }
    const header = parseFrameHeader(chunk, pos - start)
    if (!header) {
      if (frames > 0 && remaining <= MAX_PADDING && (await ensure(pos, remaining)) && chunk.slice(pos - start, pos - start + remaining).every((value) => value === 0)) break
      return fail(frames === 0 ? 'keine gültigen MPEG-Audiodaten gefunden' : `ungültige MPEG-Daten nach ${frames} Frames (Byte ${pos})`)
    }
    if (first === null) first = header
    else if (header.versionBits !== first.versionBits || header.layer !== first.layer || header.sampleRate !== first.sampleRate) return fail(`inkonsistenter MPEG-Frame nach ${frames} Frames (Byte ${pos})`)
    if (pos + header.length > size) return fail('Datei ist abgeschnitten (unvollständiger letzter Frame)')
    pos += header.length
    frames += 1
    seconds += header.samples / header.sampleRate
  }

  if (frames < MIN_FRAMES) return fail(frames === 0 ? 'keine MPEG-Audiodaten gefunden' : `zu wenige Audio-Frames (${frames}, mindestens ${MIN_FRAMES})`)
  return { ok: true, frames, durationSeconds: seconds }
}

// Probe durch den Browser selbst: laedt die Metadaten ueber ein Audio-Element. Ergebnis:
//   'ok'      Browser meldet eine gueltige Dauer
//   'error'   Browser meldet einen Medienfehler -> Datei ablehnen
//   'unknown' keine Aussage moeglich (Browser kann kein MP3, Zeitueberschreitung): die Strukturpruefung bleibt massgeblich
export function probeAudio(url, { timeoutMs = 8000, createAudio = () => new Audio() } = {}) {
  return new Promise((resolve) => {
    let audio
    try {
      audio = createAudio()
      if (!audio.canPlayType || audio.canPlayType('audio/mpeg') === '') return resolve('unknown')
    } catch {
      return resolve('unknown')
    }
    let done = false
    const finish = (result) => {
      if (done) return
      done = true
      clearTimeout(timer)
      audio.removeAttribute?.('src')
      try { audio.load?.() } catch { /* ignorieren */ }
      resolve(result)
    }
    const timer = setTimeout(() => finish('unknown'), timeoutMs)
    audio.preload = 'metadata'
    audio.addEventListener('loadedmetadata', () => finish(Number.isFinite(audio.duration) && audio.duration > 0 ? 'ok' : 'error'), { once: true })
    audio.addEventListener('error', () => finish('error'), { once: true })
    audio.src = url
  })
}
