import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import { toast } from './feedback'
import { getLanguage, t } from './i18n'
import { SpokenLayer } from './spokenLayer'
import { fitWords, joinHeard } from './spokenText'

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onaudiostart: (() => void) | null
  onspeechstart: (() => void) | null
  onspeechend: (() => void) | null
  onresult:
    | ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void)
    | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

/** Browsers end a recognition after every longer pause. It goes on until there is this much silence. */
const SILENCE_MS = 60_000
/** So many starts in a row that heard nothing and ended at once mean that it does not work. */
const MAX_FAILED_STARTS = 4
/** On a phone the word being typed is not finished yet; new text would tear it apart. */
const TYPING_MS = 700

const IS_ANDROID = /android/i.test(navigator.userAgent)

function speechClass(): (new () => Recognition) | undefined {
  const scope = window as unknown as Record<string, (new () => Recognition) | undefined>
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition
}

function spokenLanguage(text: string): string {
  if (getLanguage() === 'uk' || /[іїєґ]/i.test(text)) return 'uk-UA'
  return navigator.language || 'en-US'
}

function errorText(error: string): string {
  if (error === 'not-allowed' || error === 'service-not-allowed') {
    return t('Allow the microphone in your browser to dictate.')
  }
  if (error === 'audio-capture') return t('No microphone was found.')
  if (error === 'network') return t('Dictation needs a connection, and this browser may not support it.')
  return t('Dictation stopped working.')
}

/** Dictation into one field, from the press on the button to the last word. */
class Dictation {
  #field: HTMLTextAreaElement
  #layer: SpokenLayer
  #write: (text: string) => void
  #onHearing: (hearing: boolean) => void
  #onOver: () => void

  #recognition: Recognition | null = null
  /** The text around the words that are being said; null until the first of them. */
  #place: { before: string; after: string } | null = null
  /** So many words of this recognition stand in the text for good. */
  #taken = 0
  #count = 0
  /** What the field held after the last word, to notice what the user did since. */
  #left: { value: string; caret: number } | null = null
  #late: number | undefined
  #lastInput = 0
  #lastHeard = performance.now()
  #failedStarts = 0
  #stopping = false

  constructor(
    field: HTMLTextAreaElement,
    layer: SpokenLayer,
    on: { write: (text: string) => void; hearing: (hearing: boolean) => void; over: () => void },
  ) {
    this.#field = field
    this.#layer = layer
    this.#write = on.write
    this.#onHearing = on.hearing
    this.#onOver = on.over
    field.addEventListener('input', this.#noteInput)
  }

  #noteInput = () => {
    this.#lastInput = performance.now()
  }

  /** Throws when the browser refuses. */
  start() {
    const recognition = new (speechClass()!)()
    this.#recognition = recognition
    this.#taken = 0
    this.#count = 0
    this.#place = null
    const began = performance.now()
    let heard = false

    recognition.lang = spokenLanguage(this.#field.value)
    recognition.continuous = true
    recognition.interimResults = true
    recognition.onspeechstart = () => this.#onHearing(true)
    recognition.onspeechend = () => this.#onHearing(false)
    recognition.onresult = ({ results }) => {
      heard = true
      this.#lastHeard = performance.now()
      if (!this.#stopping) this.#onHearing(true)
      const all = Array.from(results, (result) => ({ text: result[0].transcript, final: result.isFinal }))
      const { words, settled } = joinHeard(all, IS_ANDROID)
      this.#put(words, settled)
    }
    recognition.onerror = ({ error }) => {
      // Silence is a pause to think, and `onend` goes on after it.
      if (error === 'no-speech' || error === 'aborted') return
      toast(errorText(error), 'info')
      this.#stopping = true
    }
    recognition.onend = () => {
      this.#onHearing(false)
      const now = performance.now()
      this.#failedStarts = heard || now - began > 1500 ? 0 : this.#failedStarts + 1
      const isQuiet = now - this.#lastHeard > SILENCE_MS
      if (this.#stopping || isQuiet || document.hidden || this.#failedStarts >= MAX_FAILED_STARTS) {
        if (!this.#stopping && this.#failedStarts >= MAX_FAILED_STARTS) toast(t('Dictation stopped working.'), 'error')
        return this.finish()
      }
      try {
        this.start()
      } catch {
        this.finish()
      }
    }
    recognition.start()
  }

  #put(words: string[], settled: number) {
    window.clearTimeout(this.#late)
    const wait = this.#lastInput + TYPING_MS - performance.now()
    if (wait > 0) {
      this.#late = window.setTimeout(() => this.#put(words, settled), wait)
      return
    }
    const field = this.#field
    const left = this.#left
    if (left && (field.value !== left.value || field.selectionStart !== left.caret || field.selectionEnd !== left.caret)) {
      // The user wrote something or moved the cursor. What was said so far stays; the rest goes there.
      this.#taken = this.#count
      this.#place = null
    }
    const fresh = words.slice(this.#taken)
    this.#count = Math.max(words.length, this.#taken)
    if (!this.#place) {
      this.#left = null
      if (fresh.length === 0) return
      this.#place = {
        before: field.value.slice(0, field.selectionStart),
        after: field.value.slice(field.selectionEnd),
      }
    }
    const { before, after } = this.#place
    const fitted = fitWords(before, fresh, after)
    const start = before + fitted.lead
    const said = start + fitted.words.join(' ')
    const value = said + fitted.tail + after

    // The field first: React then finds its own value there and leaves the cursor where it is.
    field.value = value
    field.setSelectionRange(said.length, said.length)
    this.#left = { value, caret: said.length }
    this.#layer.show(start, fitted.words, settled - this.#taken, fitted.tail + after)
    this.#write(value)
  }

  /** The browser may still send the last words. */
  stop() {
    this.#stopping = true
    this.#onHearing(false)
    this.#recognition?.stop()
    // Safari sometimes never says that it has ended.
    window.setTimeout(() => this.finish(), 2000)
  }

  /** At once: nothing is written into the field after this. */
  finish() {
    const recognition = this.#recognition
    if (!recognition) return
    this.#recognition = null
    window.clearTimeout(this.#late)
    this.#field.removeEventListener('input', this.#noteInput)
    recognition.onresult = recognition.onend = recognition.onerror = null
    recognition.onspeechstart = recognition.onspeechend = null
    try {
      recognition.abort()
    } catch {
      // It was over already.
    }
    this.#layer.settle()
    this.#onHearing(false)
    this.#onOver()
  }
}

/**
 * Speech input of the browser. The words appear in the field while they are being said, at the cursor;
 * one may type, move the cursor or be silent for a while in between.
 */
export function useDictation(
  fieldRef: RefObject<HTMLTextAreaElement | null>,
  layerRef: RefObject<SpokenLayer | null>,
  onChange: (text: string) => void,
) {
  const [listening, setListening] = useState(false)
  const [hearing, setHearing] = useState(false)
  const current = useRef<Dictation | null>(null)
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })

  const finish = useCallback(() => current.current?.finish(), [])
  useEffect(() => finish, [finish])

  const toggle = useCallback(() => {
    if (current.current && listening) {
      setListening(false)
      current.current.stop()
      return
    }
    // The last words of the one before may still be on their way.
    finish()
    const field = fieldRef.current
    const layer = layerRef.current
    if (!field || !layer) return
    if (!speechClass()) {
      toast(t('This browser has no speech input. Try Chrome or Edge.'), 'info')
      return
    }
    // With a finger this would open the keyboard, which nobody needs for speaking.
    if (window.matchMedia('(pointer: fine)').matches) field.focus()
    const dictation = new Dictation(field, layer, {
      // At once, so that sending right after a word sends that word too.
      write: (text) => flushSync(() => latest.current(text)),
      hearing: setHearing,
      over: () => {
        if (current.current !== dictation) return
        current.current = null
        setListening(false)
      },
    })
    try {
      dictation.start()
      current.current = dictation
      setListening(true)
    } catch {
      dictation.finish()
      toast(t('Dictation could not start.'), 'error')
    }
  }, [fieldRef, layerRef, listening, finish])

  useEffect(() => {
    if (!listening) return
    const stop = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open], [role="menu"]')) return
      e.preventDefault()
      toggle()
    }
    window.addEventListener('keydown', stop)
    return () => window.removeEventListener('keydown', stop)
  }, [listening, toggle])

  return { listening, hearing, toggle, finish }
}
