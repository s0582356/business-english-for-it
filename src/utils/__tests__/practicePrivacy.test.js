import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../../..')

function collectFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? collectFiles(path) : [path]
  })
}
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '')
const PRACTICE_CODE = ['src/components/ListeningPractice.vue', 'src/components/WritingPractice.vue', 'src/utils/practiceLibrary.js', 'src/utils/practiceImport.js', 'src/utils/practiceAudio.js']

describe('Uebungs-Privacy', () => {
  it('keine privaten Uebungsdateien, Aufnahmen oder Dateinamen in src/, public/ oder dist/', () => {
    const files = ['src', 'public', 'dist'].flatMap((dir) => collectFiles(join(ROOT, dir)))
    expect(files.filter((path) => /\.(mp3|wav|m4a|ogg|zip|docx|pdf)$/i.test(path))).toEqual([])
    const scanned = files.filter((path) => /\.(js|vue|html|css|json)$/i.test(path) && !path.includes('__tests__'))
    for (const path of scanned) expect(readFileSync(path, 'utf8'), path).not.toMatch(/raising-finance-practice|Unit 6 - Discussing|Discussing a loan_WS/i)
  })

  it('der Uebungs-Code wertet keine Daten als HTML oder Code aus und nutzt keinen Browser-Speicher oder Netzwerkzugriff', () => {
    const forbidden = /innerHTML|outerHTML|insertAdjacentHTML|v-html|\beval\s*\(|new Function|document\.write|localStorage|sessionStorage|indexedDB|caches\.open|serviceWorker|fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/
    for (const relative of PRACTICE_CODE) expect(stripComments(readFileSync(join(ROOT, relative), 'utf8')), relative).not.toMatch(forbidden)
  })

  it('lokale Objekt-URLs entstehen nur an einer Stelle (practiceAudio.js) und werden dort wieder freigegeben', () => {
    const users = PRACTICE_CODE.filter((relative) => /createObjectURL/.test(stripComments(readFileSync(join(ROOT, relative), 'utf8'))))
    expect(users).toEqual(['src/utils/practiceAudio.js'])
    expect(stripComments(readFileSync(join(ROOT, 'src/utils/practiceAudio.js'), 'utf8'))).toMatch(/revokeObjectURL/)
  })

  it('der Uebungs-Code laedt keine externe Bibliothek', () => {
    const imports = PRACTICE_CODE.flatMap((relative) => [...readFileSync(join(ROOT, relative), 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]))
    expect(imports.filter((specifier) => !specifier.startsWith('.') && specifier !== 'vue')).toEqual([])
  })

  it('private Dateien bleiben per .gitignore ausgeschlossen', () => {
    const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8')
    expect(gitignore).toMatch(/^private\/$/m)
    expect(gitignore).not.toMatch(/^!\/?private/m)
  })
})
