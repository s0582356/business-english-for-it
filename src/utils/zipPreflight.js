// Begrenzte Vorpruefung eines ZIP-Archivs VOR der ZIP-Bibliothek (Auftrag 157, Befund Z-1).
//
// Was geprueft wird, in dieser Reihenfolge - und was dafuer gelesen wird:
//   1. Dateigroesse aus den Datei-Metadaten (File.size): kein Lesezugriff. Ueber der Grenze -> sofort abgelehnt.
//   2. Ende des Archivs: hoechstens die letzten 22 + 65535 Byte (EOCD-Satz samt maximal langem Kommentar). Daraus: Eintragszahl, Groesse und Lage
//      des Zentralverzeichnisses. ZIP64: zusaetzlich 20 Byte (Locator) und 56 Byte (EOCD64). Ueber der Eintragsgrenze -> abgelehnt, ohne das
//      Zentralverzeichnis oder irgendeinen Dateiinhalt zu lesen.
//   3. Plausibilitaet der Angaben (jeder Eintrag braucht mindestens 46 Byte Verzeichnis; Verzeichnis muss exakt vor dem EOCD liegen und eine
//      Obergrenze einhalten) - widerspruechliche Angaben werden abgelehnt, bevor gelesen wird.
//   4. Nur das Zentralverzeichnis (hoechstens maxDirectoryBytes) wird gelesen und Eintrag fuer Eintrag nachgezaehlt; die Zahl muss exakt der
//      Angabe im EOCD entsprechen (Widerspruch -> abgelehnt). Dateiinhalte werden NIE gelesen (Schritt 5: nur die Local Header).
//   5. Vorangestellte und eingeschobene Daten (Auftrag 159/161, QA158/QA160): Ein unterstuetztes ZIP besteht vom Dateianfang bis zum Zentralverzeichnis
//      aus lueckenlos aufeinanderfolgenden Eintraegen. Einzelne Angaben reichen nicht: ein vorangestellter Stub (MZ/SFX, auch mit "PK\3\4" am Anfang)
//      kann den Offset einzelner Eintraege auf 0 oder korrekt anpassen, ohne dass die Signatur oder der kleinste Offset es verraten. Darum gilt:
//      (a) nach Offset sortiert beginnt der erste Eintrag bei 0 und jeder Eintrag endet spaetestens dort, wo der naechste beginnt (ohne Lesen);
//      (b) je Eintrag wird der Local Header samt Dateiname gelesen (30 Byte + Namenslaenge, nie Dateiinhalt) und muss zum Verzeichniseintrag passen
//          (Signatur, Namenslaenge, Name, Data-Descriptor-Flag, bei fehlendem Descriptor die komprimierte Groesse);
//      (c) Local Header + Name + Zusatzfeld + komprimierte Daten (+ 12 oder 16 Byte Data Descriptor, nur mit Descriptor-Flag) muessen genau am
//          naechsten Eintrag, beim letzten genau am Zentralverzeichnis enden. Jedes Byte der Datei gehoert damit zu genau einem Eintrag.
//      Ein leeres ZIP muss am Dateianfang beginnen.
// Unterstuetzt wird das gewoehnliche einteilige ZIP (auch ZIP64). Mehrteilige Archive, vorangestellte Daten (selbstentpackend, auch mit angepassten Offsets), Signaturen oder
// erweiterte ZIP64-Daten, Eintraege mit ZIP64-Groessen und Zwischenraeume zwischen den Eintraegen werden kontrolliert abgelehnt statt eine Schutzgrenze zu umgehen.
//
// Grenze dieser Pruefung: Sie ist eine begrenzte Metadaten-Vorpruefung (am Ende der Datei und im Zentralverzeichnis), keine vollstaendige
// ZIP-Verarbeitung. Die anschliessende ZIP-Bibliothek und die Pruefungen in audioPack.js (Pfade, Groessen, Verdichtung) bleiben als zweite Stufe aktiv.

const EOCD_SIGNATURE = 0x06054b50
const EOCD_SIZE = 22
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50
const ZIP64_LOCATOR_SIZE = 20
const ZIP64_EOCD_SIGNATURE = 0x06064b50
const ZIP64_EOCD_SIZE = 56
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const LOCAL_HEADER_SIZE = 30
const DESCRIPTOR_FLAG = 0x0008
const DESCRIPTOR_SIZES = [12, 16] // Data Descriptor ohne / mit Signatur
const CENTRAL_HEADER_SIZE = 46
const MAX_COMMENT = 0xffff

export class ZipPreflightError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ZipPreflightError'
    this.code = code // 'archive-limits' | 'invalid-archive'
  }
}

const PREFIX_REASON = 'vorangestellte Daten, z. B. selbstentpackendes Archiv, werden nicht unterstützt'
const LAYOUT_REASON = 'Aufbau der Einträge ist nicht lückenlos oder widerspricht dem Verzeichnis'
const limitsError = (message) => new ZipPreflightError('archive-limits', message)
const invalid = (reason) => new ZipPreflightError('invalid-archive', `Das ZIP-Verzeichnis ist beschädigt oder widersprüchlich (${reason}).`)

async function readRange(file, start, end) {
  return new Uint8Array(await file.slice(start, end).arrayBuffer())
}

// Liefert { entries, directoryBytes, zip64, bytesRead } oder wirft ZipPreflightError.
export async function preflightZip(file, limits) {
  const size = file.size
  // 1. Groesse nur aus den Metadaten
  if (!Number.isSafeInteger(size) || size < 0) throw invalid('Dateigröße unbekannt')
  if (size > limits.maxZipBytes) throw limitsError(`Audio-Pack "${file.name}" ist größer als ${Math.round(limits.maxZipBytes / 1048576)} MB.`)
  if (size < EOCD_SIZE) throw invalid('Datei zu klein für ein ZIP')

  let bytesRead = 0
  const read = async (start, end) => {
    bytesRead += end - start
    return readRange(file, start, end)
  }

  // 2. Ende der Datei: EOCD suchen (von hinten; der Kommentar muss exakt bis zum Dateiende reichen)
  const tailStart = Math.max(0, size - (EOCD_SIZE + MAX_COMMENT))
  const tail = await read(tailStart, size)
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let at = -1
  for (let index = tail.length - EOCD_SIZE; index >= 0; index--) {
    if (view.getUint32(index, true) !== EOCD_SIGNATURE) continue
    if (index + EOCD_SIZE + view.getUint16(index + 20, true) === tail.length) { at = index; break }
  }
  if (at < 0) throw invalid('kein gültiger Abschluss-Satz gefunden')
  const eocdPosition = tailStart + at
  const disk = view.getUint16(at + 4, true)
  const directoryDisk = view.getUint16(at + 6, true)
  const entriesOnDisk = view.getUint16(at + 8, true)
  let entries = view.getUint16(at + 10, true)
  let directorySize = view.getUint32(at + 12, true)
  let directoryOffset = view.getUint32(at + 16, true)
  let directoryEnd = eocdPosition // das Verzeichnis muss exakt hier enden (kein Zwischenraum, keine Signatur)
  let zip64 = false

  if (entries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    zip64 = true
    if (eocdPosition < ZIP64_LOCATOR_SIZE) throw invalid('ZIP64-Locator fehlt')
    const locatorBytes = eocdPosition - ZIP64_LOCATOR_SIZE >= tailStart ? tail.subarray(eocdPosition - ZIP64_LOCATOR_SIZE - tailStart, eocdPosition - tailStart) : await read(eocdPosition - ZIP64_LOCATOR_SIZE, eocdPosition)
    const locator = new DataView(locatorBytes.buffer, locatorBytes.byteOffset, locatorBytes.byteLength)
    if (locator.getUint32(0, true) !== ZIP64_LOCATOR_SIGNATURE) throw invalid('ZIP64-Locator fehlt')
    const locatorDisk = locator.getUint32(4, true)
    const eocd64Offset = Number(locator.getBigUint64(8, true))
    const totalDisks = locator.getUint32(16, true)
    if (locatorDisk !== 0 || totalDisks !== 1) throw invalid('mehrteiliges Archiv wird nicht unterstützt')
    const locatorPosition = eocdPosition - ZIP64_LOCATOR_SIZE
    if (!Number.isSafeInteger(eocd64Offset) || eocd64Offset < 0 || eocd64Offset + ZIP64_EOCD_SIZE > locatorPosition) throw invalid('ZIP64-Abschluss-Satz außerhalb der Datei')
    const record = await read(eocd64Offset, eocd64Offset + ZIP64_EOCD_SIZE)
    const r = new DataView(record.buffer, record.byteOffset, record.byteLength)
    if (r.getUint32(0, true) !== ZIP64_EOCD_SIGNATURE) throw invalid('ZIP64-Abschluss-Satz fehlt')
    if (r.getBigUint64(4, true) !== 44n || eocd64Offset + 12 + 44 !== locatorPosition) throw invalid('erweiterte ZIP64-Daten werden nicht unterstützt')
    if (r.getUint32(16, true) !== 0 || r.getUint32(20, true) !== 0) throw invalid('mehrteiliges Archiv wird nicht unterstützt')
    const onDisk = r.getBigUint64(24, true)
    const total = r.getBigUint64(32, true)
    if (onDisk !== total) throw invalid('Eintragszahlen widersprechen sich')
    const directoryBig = r.getBigUint64(40, true)
    const offsetBig = r.getBigUint64(48, true)
    if (offsetBig > BigInt(size)) throw invalid('Verzeichnis außerhalb der Datei')
    entries = Number(total) // sehr grosse Werte werden zu grossen Zahlen und von den gemeinsamen Grenzen unten abgelehnt
    directorySize = Number(directoryBig)
    directoryOffset = Number(offsetBig)
    directoryEnd = eocd64Offset
  } else if (entriesOnDisk !== entries) {
    throw invalid('Eintragszahlen widersprechen sich')
  }
  if (disk !== 0 || directoryDisk !== 0) throw invalid('mehrteiliges Archiv wird nicht unterstützt')

  // Eintragszahl und Groesse des Verzeichnisses: vor jedem weiteren Lesen
  if (entries > limits.maxEntries) throw limitsError(`Audio-Pack "${file.name}" enthält mehr als ${limits.maxEntries} Einträge.`)
  if (directorySize > limits.maxDirectoryBytes) throw limitsError(`Das ZIP-Verzeichnis von "${file.name}" ist ungewöhnlich groß.`)
  // 3. Plausibilitaet
  if (entries * CENTRAL_HEADER_SIZE > directorySize) throw invalid('Eintragszahl passt nicht zur Verzeichnisgröße')
  if (directoryOffset + directorySize !== directoryEnd) throw invalid('Verzeichnis liegt nicht direkt vor dem Abschluss-Satz')
  if (entries === 0) {
    if (directoryOffset !== 0) throw invalid(PREFIX_REASON) // ein leeres ZIP besteht nur aus dem Abschluss-Satz und beginnt am Dateianfang
    return { entries, directoryBytes: 0, zip64, bytesRead }
  }

  // 4. Zentralverzeichnis lesen (begrenzt) und nachzaehlen
  // liegt das Verzeichnis schon im gelesenen Dateiende, wird nichts doppelt gelesen
  const directory = directoryOffset >= tailStart ? tail.subarray(directoryOffset - tailStart, directoryOffset - tailStart + directorySize) : await read(directoryOffset, directoryOffset + directorySize)
  const d = new DataView(directory.buffer, directory.byteOffset, directory.byteLength)
  let position = 0
  let counted = 0
  const items = []
  while (position < directory.length) {
    if (position + CENTRAL_HEADER_SIZE > directory.length || d.getUint32(position, true) !== CENTRAL_SIGNATURE) throw invalid('ungültiger Verzeichniseintrag')
    if (++counted > entries) throw invalid('mehr Verzeichniseinträge als angegeben')
    const localOffset = d.getUint32(position + 42, true)
    if (localOffset + LOCAL_HEADER_SIZE > directoryOffset) throw invalid('Local Header liegt nicht vor dem Verzeichnis')
    const compressedSize = d.getUint32(position + 20, true)
    const nameLength = d.getUint16(position + 28, true)
    items.push({ localOffset, compressedSize, nameLength, flags: d.getUint16(position + 8, true), name: directory.subarray(position + CENTRAL_HEADER_SIZE, position + CENTRAL_HEADER_SIZE + nameLength) })
    position += CENTRAL_HEADER_SIZE + nameLength + d.getUint16(position + 30, true) + d.getUint16(position + 32, true)
  }
  if (position !== directory.length || counted !== entries) throw invalid('Anzahl der Verzeichniseinträge stimmt nicht')
  // 5. Aufbau: lueckenlos vom Dateianfang bis zum Verzeichnis (ohne Lesen), dann jeder Local Header gegen sein Verzeichnisobjekt
  items.sort((x, y) => x.localOffset - y.localOffset)
  if (items[0].localOffset !== 0) throw invalid(PREFIX_REASON)
  const endOf = (index) => items[index + 1]?.localOffset ?? directoryOffset
  for (let index = 0; index < items.length; index++) {
    const { localOffset, nameLength, compressedSize } = items[index]
    if (localOffset + LOCAL_HEADER_SIZE + nameLength + compressedSize > endOf(index)) throw invalid(LAYOUT_REASON)
  }
  for (let index = 0; index < items.length; index++) {
    const { localOffset, nameLength, compressedSize, flags, name } = items[index]
    const bytes = await read(localOffset, localOffset + LOCAL_HEADER_SIZE + nameLength)
    const h = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const descriptor = (flags & DESCRIPTOR_FLAG) !== 0
    if (h.getUint32(0, true) !== LOCAL_SIGNATURE) throw invalid(index === 0 ? PREFIX_REASON : LAYOUT_REASON)
    if (h.getUint16(26, true) !== nameLength || !name.every((byte, at) => bytes[LOCAL_HEADER_SIZE + at] === byte)) throw invalid(LAYOUT_REASON)
    if (((h.getUint16(6, true) & DESCRIPTOR_FLAG) !== 0) !== descriptor) throw invalid(LAYOUT_REASON)
    if (!descriptor && h.getUint32(18, true) !== compressedSize) throw invalid(LAYOUT_REASON)
    const gap = endOf(index) - (localOffset + LOCAL_HEADER_SIZE + nameLength + h.getUint16(28, true) + compressedSize)
    if (gap !== 0 && !(descriptor && DESCRIPTOR_SIZES.includes(gap))) throw invalid(LAYOUT_REASON)
  }
  return { entries, directoryBytes: directorySize, zip64, bytesRead }
}
