// Gemeinsames Audio-Pack (business-english-audio-v1.zip) - nur im Speicher.
//
// Beim Laden wird ausschliesslich das ZIP-Inhaltsverzeichnis gelesen (zip.js
// arbeitet auf der Datei per Blob.slice). Einzelne MP3s werden erst bei
// getBlob(name) gelesen. Nichts wird in IndexedDB/localStorage/Cache gelegt.
// zip.js wird per dynamischem Import nur geladen, wenn tatsaechlich ein ZIP
// gewaehlt wurde - JSON-only-Nutzer zahlen dafuer nichts.

import { STAGED_W3_AUDIO_PROFILE, W3_FILE_PREFIX, trustedReferenceForEntries } from './w3PackReference.js'
import { W3PackError, isIgnorableMetadata, verifyW3Pack } from './w3PackValidation.js'
import { ZipPreflightError, preflightZip } from './zipPreflight.js'

const MP3_TYPE = 'audio/mpeg'

export const PACK_LIMITS = Object.freeze({
  maxZipBytes: 1024 * 1024 * 1024,
  maxEntries: 5000,
  maxDirectoryBytes: 8 * 1024 * 1024,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 1536 * 1024 * 1024,
  maxRatio: 200,
})

// Klare, interne Fehlerklassen: code unterscheidet Duplikate von sonstigen ZIP-Defekten.
export class AudioPackError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'AudioPackError'
    this.code = code
    this.details = details
  }
}

function describeNames(names) {
  const shown = names.slice(0, 5).join(', ')
  return names.length > 5 ? `${shown} (+${names.length - 5} weitere)` : shown
}

export function isAudioPackFile(file) {
  const name = typeof file?.name === 'string' ? file.name.toLowerCase() : ''
  const type = typeof file?.type === 'string' ? file.type.toLowerCase() : ''
  return name.endsWith('.zip') || type === 'application/zip' || type === 'application/x-zip-compressed'
}

export function splitImportFiles(files) {
  const libraryFiles = []
  const audioFiles = []
  for (const file of [...files]) (isAudioPackFile(file) ? audioFiles : libraryFiles).push(file)
  return { libraryFiles, audioFiles }
}

// Wrapper um ein ZIP-Reader-Objekt: has(name) / getBlob(name) / fileCount.
export function createAudioPack({ fileName, entries, close }) {
  return {
    fileName,
    fileCount: entries.size,
    has: (name) => entries.has(name),
    names: () => [...entries.keys()],
    getBlob: async (name) => {
      const read = entries.get(name)
      return read ? read() : null
    },
    close: async () => { try { await close?.() } catch { /* nichts zu tun */ } },
  }
}

// Dateinamen, die in mehr als einem Pack vorkommen: { name -> [Pack-Dateinamen] }.
export function findCrossPackDuplicates(packs) {
  const owners = new Map()
  for (const pack of packs) for (const name of pack.names()) owners.set(name, [...(owners.get(name) ?? []), pack.fileName])
  return new Map([...owners].filter(([, packNames]) => packNames.length > 1))
}

// Kombiniert mehrere Packs (z. B. spaeter eines pro Bereich) zu einem.
// Gemeinsame Dateinamen werden NIE still aufgeloest (kein first/last wins): sie sind ein Fehler.
export function combineAudioPacks(packs) {
  const duplicates = findCrossPackDuplicates(packs)
  if (duplicates.size > 0) {
    throw new AudioPackError('duplicate-across-packs', `Audio-Dateinamen kommen in mehreren Packs vor: ${describeNames([...duplicates.keys()])}`, [...duplicates.keys()])
  }
  if (packs.length === 1) return packs[0]
  return {
    parts: packs.flatMap((pack) => pack.parts ?? [pack]),
    fileName: packs.map((pack) => pack.fileName).join(', '),
    fileCount: packs.reduce((sum, pack) => sum + pack.fileCount, 0),
    has: (name) => packs.some((pack) => pack.has(name)),
    names: () => packs.flatMap((pack) => pack.names()),
    getBlob: async (name) => {
      const owner = packs.find((pack) => pack.has(name))
      return owner ? owner.getBlob(name) : null
    },
    close: async () => { await Promise.all(packs.map((pack) => pack.close())) },
  }
}

export function unsafeEntryReason(name) {
  if (typeof name !== 'string' || name === '') return 'leerer Name'
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'Steuerzeichen im Namen'
  if (/^[\\/]/.test(name) || /^[a-zA-Z]:/.test(name)) return 'absoluter Pfad'
  if (name.split(/[\\/]/).includes('..')) return 'Pfad verlässt den Ordner (..)'
  return null
}

function checkArchive(file, zipEntries, limits) {
  if (file.size > limits.maxZipBytes) throw new AudioPackError('archive-limits', `Audio-Pack "${file.name}" ist größer als ${Math.round(limits.maxZipBytes / 1048576)} MB.`)
  if (zipEntries.length > limits.maxEntries) throw new AudioPackError('archive-limits', `Audio-Pack "${file.name}" enthält mehr als ${limits.maxEntries} Einträge.`)
  const unsafe = zipEntries.map((entry) => ({ name: entry.filename, reason: unsafeEntryReason(entry.filename) })).filter((entry) => entry.reason)
  if (unsafe.length > 0) throw new AudioPackError('unsafe-archive', `Audio-Pack "${file.name}" enthält unsichere Pfade: ${describeNames(unsafe.map((entry) => JSON.stringify(entry.name.slice(0, 60))))}`, unsafe.map((entry) => entry.name))
  let total = 0
  for (const entry of zipEntries) {
    if (entry.directory) continue
    const size = entry.uncompressedSize
    if (!Number.isSafeInteger(size) || size < 0 || size > limits.maxEntryBytes) throw new AudioPackError('archive-limits', `Audio-Pack "${file.name}": Eintrag mit unzulässiger Größe.`)
    if (size > 1048576 && size / Math.max(entry.compressedSize || 0, 1) > limits.maxRatio) throw new AudioPackError('archive-limits', `Audio-Pack "${file.name}": Eintrag mit auffälligem Verdichtungsgrad.`)
    total += size
    if (total > limits.maxTotalBytes) throw new AudioPackError('archive-limits', `Audio-Pack "${file.name}" würde entpackt zu groß.`)
  }
}

export async function openAudioPack(file, { limits = PACK_LIMITS, onProgress } = {}) {
  try {
    await preflightZip(file, limits)
  } catch (error) {
    if (error instanceof ZipPreflightError) throw new AudioPackError(error.code, error.message)
    throw error
  }
  const { ZipReader, BlobReader, Uint8ArrayWriter, configure } = await import('@zip.js/zip.js')
  configure({ useWebWorkers: false })

  const reader = new ZipReader(new BlobReader(file))
  try {
    const zipEntries = await reader.getEntries().catch((error) => {
      if (/unsafe filename/i.test(String(error?.message))) throw new AudioPackError('unsafe-archive', `Audio-Pack "${file.name}" enthält unsichere Pfade.`)
      throw error
    })
    checkArchive(file, zipEntries, limits)
    const entries = new Map()
    const duplicates = new Set()
    const fileEntries = []
    for (const entry of zipEntries) {
      if (entry.directory) continue
      // Nur der Basisname zaehlt (auch wenn Files/macOS einen Ordner anlegt);
      // Metadaten wie __MACOSX/._name.mp3 werden ignoriert.
      const baseName = entry.filename.split('/').pop()
      if (!isIgnorableMetadata(entry.filename)) fileEntries.push({ name: entry.filename, entry })
      if (!baseName || baseName.startsWith('.') || !baseName.toLowerCase().endsWith('.mp3')) continue
      // Derselbe Basisname mehrfach (auch aus verschiedenen Ordnern) ist mehrdeutig: nichts wird still ueberschrieben.
      if (entries.has(baseName)) { duplicates.add(baseName); continue }
      entries.set(baseName, async () => new Blob([await entry.getData(new Uint8ArrayWriter())], { type: MP3_TYPE }))
    }
    if (duplicates.size > 0) {
      throw new AudioPackError('duplicate-entries', `Audio-Pack "${file.name}" enthaelt doppelte Audio-Dateinamen: ${describeNames([...duplicates])}`, [...duplicates])
    }
    const names = fileEntries.map((entry) => entry.name)
    const reference = trustedReferenceForEntries(names)
    const hasW3Files = names.some((name) => name.split('/').pop().startsWith(W3_FILE_PREFIX))
    let w3 = null
    if (hasW3Files || reference) {
      if (!reference) {
        throw new AudioPackError(
          'w3-untrusted-profile',
          `W3-Audio-Pack nicht übernommen: Es fehlt ein in dieser App vertrauenswürdig hinterlegtes Referenzmanifest. Das vorbereitete Profil ${STAGED_W3_AUDIO_PROFILE} ist noch nicht freigegeben.`,
        )
      }
      try {
        w3 = await verifyW3Pack({
          entries: fileEntries.map(({ name, entry }) => ({ name, size: entry.uncompressedSize, read: () => entry.getData(new Uint8ArrayWriter()) })),
          reference,
          onProgress,
        })
      } catch (error) {
        if (error instanceof W3PackError) throw new AudioPackError(`w3-${error.code}`, error.message, error.details)
        throw error
      }
    }
    return { ...createAudioPack({ fileName: file.name, entries, close: () => reader.close() }), ...(w3 ? { w3 } : {}) }
  } catch (error) {
    await reader.close().catch(() => {})
    throw error
  }
}

const GENERIC_PACK_ERROR = 'Audio-Pack konnte nicht gelesen werden (ZIP defekt?).'

// Laedt alle gewaehlten ZIPs. Wirft nie: ungueltige ZIPs landen im Report.
// Ungueltig sind defekte ZIPs, ZIPs mit doppelten Audio-Dateinamen und ZIPs, deren Dateinamen sich mit
// einem anderen gewaehlten Pack ueberschneiden (dann werden ALLE beteiligten Packs abgelehnt, damit das
// Ergebnis nicht von der Auswahlreihenfolge abhaengt).
export async function loadAudioPacks(files, options = {}) {
  const opened = []
  const report = { loaded: [], errors: [] }
  for (const file of files) {
    try {
      opened.push(await openAudioPack(file, options))
    } catch (error) {
      const duplicate = error instanceof AudioPackError && error.code === 'duplicate-entries'
      // Ein normal defektes ZIP behaelt die etablierte, knappe UI-Meldung. Nur Sicherheitsgrenzen
      // und W3-Vertrauensfehler brauchen die konkrete Ursache fuer eine sichere Paketfreigabe.
      const specific = error instanceof AudioPackError && /^(w3-|unsafe-archive|archive-limits)/.test(error.code)
      report.errors.push({
        fileName: file.name,
        code: duplicate ? 'duplicate-entries' : specific ? error.code : 'unreadable',
        reason: duplicate ? `Audio-Pack ungültig: ${error.details.length} doppelte Audio-Dateinamen im ZIP.` : specific ? `Audio-Pack nicht übernommen: ${error.message}` : GENERIC_PACK_ERROR,
        detail: error instanceof AudioPackError ? error.message : undefined,
      })
    }
  }

  const duplicates = findCrossPackDuplicates(opened)
  const rejected = new Set()
  for (const packNames of duplicates.values()) for (const name of packNames) rejected.add(name)
  const accepted = []
  for (const pack of opened) {
    if (rejected.has(pack.fileName)) {
      const clashes = [...duplicates].filter(([, packNames]) => packNames.includes(pack.fileName))
      report.errors.push({
        fileName: pack.fileName,
        code: 'duplicate-across-packs',
        reason: `Audio-Pack ungültig: ${clashes.length} Audio-Dateinamen kommen auch in einem anderen gewählten Pack vor.`,
        detail: `Audio-Dateinamen kommen in mehreren Packs vor: ${describeNames(clashes.map(([name]) => name))}`,
      })
      await pack.close()
    } else {
      accepted.push(pack)
      report.loaded.push({ fileName: pack.fileName, fileCount: pack.fileCount, ...(pack.w3 ? { verified: true, profile: pack.w3.profile, files: pack.w3.files, ...(pack.w3.pilot ? { pilot: true, complete: false, expectedTotal: pack.w3.expectedTotal } : {}) } : {}) })
    }
  }
  return { pack: accepted.length ? combineAudioPacks(accepted) : null, report }
}
