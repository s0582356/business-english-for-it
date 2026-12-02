import { beforeEach, describe, expect, it } from 'vitest'
import {
  PRACTICE_DRAFT_STORAGE_KEY,
  loadPracticeDrafts,
  saveListeningDraft,
  saveWritingDraft,
} from '../practiceDraftStorage.js'

beforeEach(() => window.localStorage.clear())

describe('revisionsgebundener Practice-Entwurfspeicher', () => {
  it('speichert Listening und Writing getrennt und stellt beide wieder her', () => {
    expect(saveListeningDraft('listen-1@rev-a:q1', 'My listening answer')).toBe(true)
    expect(saveWritingDraft('write-1@rev-a', 'My writing draft')).toBe(true)
    expect(loadPracticeDrafts()).toEqual({
      answers: { 'listen-1@rev-a:q1': 'My listening answer' },
      writing: { 'write-1@rev-a': 'My writing draft' },
    })
  })

  it('loescht einen geleerten Entwurf, ohne andere Revisionen anzutasten', () => {
    saveListeningDraft('listen-1@rev-a:q1', 'A')
    saveListeningDraft('listen-1@rev-b:q1', 'B')
    expect(saveListeningDraft('listen-1@rev-a:q1', '')).toBe(true)
    expect(loadPracticeDrafts().answers).toEqual({ 'listen-1@rev-b:q1': 'B' })
  })

  it('ignoriert defekte, fremde und zu lange gespeicherte Werte sicher', () => {
    window.localStorage.setItem(PRACTICE_DRAFT_STORAGE_KEY, '{kaputt')
    expect(loadPracticeDrafts()).toEqual({ answers: {}, writing: {} })
    window.localStorage.setItem(PRACTICE_DRAFT_STORAGE_KEY, JSON.stringify({
      schemaVersion: 1,
      answers: { invalid: 'x', 'listen-1@rev:q1': 42, 'listen-1@rev:q2': 'ok' },
      writing: { 'write-1@rev': 'x'.repeat(5001) },
    }))
    expect(loadPracticeDrafts()).toEqual({ answers: { 'listen-1@rev:q2': 'ok' }, writing: {} })
  })

  it('ueberschreibt keine Daten, wenn ein Eingabewert die UI-Grenze ueberschreitet', () => {
    saveWritingDraft('write-1@rev-a', 'keep')
    expect(saveWritingDraft('write-1@rev-a', 'x'.repeat(5001))).toBe(false)
    expect(loadPracticeDrafts().writing).toEqual({ 'write-1@rev-a': 'keep' })
  })
})
