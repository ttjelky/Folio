import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import { toast } from './feedback'
import { punctuate } from './folioApi'
import { getLanguage, t } from './i18n'
import { SpokenLayer } from './spokenLayer'
import { endsSentence, fitWords, joinHeard, layMarks, markByRules, openEnd, withMarks } from './spokenText'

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

/** After so much silence the words said so far get their punctuation. */
const PAUSE_MS = 900
/** Later than this the rules do it instead of the AI. */
const ANSWER_MS = 12_000
const MOST_WORDS = 400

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

/** Words said one after another at one place, also over several recognitions. */
interface Place {
  before: string
  after: string
  /** Said in the recognitions that are over. */
  earlier: string[]
  /** All words as they were heard, and how they look with punctuation. */
  words: string[]
  marks: (string | undefined)[]
  /** How many words had been said at each pause. */
  pauses: Set<number>
  /** For so many words punctuation was asked for, and for so many it is there. */
  asked: number
  done: number
  /** The field up to the last of these words. */
  written: string
}

/** Dictation into one field, from the press on the button to the last word. */
class Dictation {
  #field: HTMLTextAreaElement
  #layer: SpokenLayer
  #write: (text: string) => void
  #onHearing: (hearing: boolean) => void
  #onOver: () => void

  #recognition: Recognition | null = null
  /** Null until the first word, and after the user wrote something in between. */
  #place: Place | null = null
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
  #pause: number | undefined
  #asking: AbortController | null = null
  #hasAI = true
  /** So many words of the place will not change any more. */
  #settled = 0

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
    if (this.#place && this.#isUntouched()) this.#place.earlier = this.#place.words
    else this.#place = null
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
        return this.#end()
      }
      try {
        this.start()
      } catch {
        this.#end()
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
    // The user wrote something or moved the cursor. What was said so far stays; the rest goes there.
    if (this.#left && !this.#isUntouched()) this.#leave()
    const fresh = words.slice(this.#taken)
    this.#count = Math.max(words.length, this.#taken)
    if (!this.#place) {
      this.#left = null
      if (fresh.length === 0) return
      this.#place = {
        before: field.value.slice(0, field.selectionStart),
        after: field.value.slice(field.selectionEnd),
        earlier: [],
        words: [],
        marks: [],
        pauses: new Set(),
        asked: 0,
        done: 0,
        written: '',
      }
    }
    const place = this.#place
    place.words = [...place.earlier, ...fresh]
    this.#settled = place.earlier.length + Math.max(0, settled - this.#taken)
    this.#show(place, this.#settled)
    window.clearTimeout(this.#pause)
    this.#pause = window.setTimeout(() => this.#punctuate(place, this.#settled), PAUSE_MS)
  }

  #isUntouched() {
    const { value, selectionStart, selectionEnd } = this.#field
    const left = this.#left
    return !!left && value === left.value && selectionStart === left.caret && selectionEnd === left.caret
  }

  #leave() {
    this.#taken = this.#count
    this.#place = null
    this.#left = null
  }

  #fit(place: Place) {
    const { before, after } = place
    const fitted = fitWords(before, openEnd(withMarks(place.words, place.marks), after), after)
    const start = before + fitted.lead
    return { ...fitted, start, said: start + fitted.words.join(' ') }
  }

  #show(place: Place, settled: number) {
    const { start, said, words, tail } = this.#fit(place)
    const value = said + tail + place.after
    place.written = said

    // The field first: React then finds its own value there and leaves the cursor where it is.
    this.#field.value = value
    this.#field.setSelectionRange(said.length, said.length)
    this.#left = { value, caret: said.length }
    this.#layer.show(start, words, settled, tail + place.after)
    this.#write(value)
  }

  /** Marks for the first `count` words. The last sentence is looked at again: it may have gone on. */
  async #punctuate(place: Place, count: number) {
    if (count <= place.asked || this.#asking) return
    const asking = new AbortController()
    this.#asking = asking
    place.asked = count
    place.pauses.add(count)
    const words = place.words.slice(0, count)
    const shown = withMarks(words, place.marks)
    // The end found last may have been only a pause, so it does not count as one yet.
    const from = Math.max(count - MOST_WORDS, shown.slice(0, Math.max(0, place.done - 1)).findLastIndex(endsSentence) + 1)
    const said = words.slice(from)

    let marks: string[] | null = null
    if (this.#hasAI) {
      const late = window.setTimeout(() => asking.abort('late'), ANSWER_MS)
      try {
        const before = `${place.before} ${shown.slice(0, from).join(' ')}`.slice(-300)
        const answer = await punctuate(said.join(' '), before, asking.signal)
        this.#hasAI = answer.has_ai
        marks = layMarks(said, answer.text)
      } catch {
        // The rules do it then.
      }
      window.clearTimeout(late)
      // On a phone a letter is on its way into the field.
      for (let wait; (wait = this.#lastInput + TYPING_MS - performance.now()) > 0; ) {
        await new Promise((done) => window.setTimeout(done, wait))
      }
    }
    // Sent, closed, or asked anew with the last words.
    if (this.#asking !== asking) return
    this.#asking = null
    const pauses = new Set([...place.pauses].map((n) => n - from))
    place.marks.splice(from, said.length, ...(marks ?? markByRules(said, pauses, endsSentence(shown[from - 1] ?? ''))))
    place.done = count
    this.#rewrite(place, count)
    if (this.#recognition && place === this.#place && performance.now() - this.#lastHeard > PAUSE_MS) {
      // More was said meanwhile, and its own pause is over already.
      void this.#punctuate(place, this.#settled)
    }
  }

  #rewrite(place: Place, settled: number) {
    if (this.#recognition && place === this.#place && this.#isUntouched()) {
      return this.#show(place, Math.max(settled, this.#settled))
    }
    // The user is somewhere else in the text by now, so only these words change and the cursor stays.
    const field = this.#field
    const { value, selectionStart, selectionEnd } = field
    const old = place.written
    const { said } = this.#fit(place)
    if (said === old || !field.isConnected || !value.startsWith(old)) return
    if (place === this.#place) this.#leave()
    const move = (at: number) => (at >= old.length ? at + said.length - old.length : Math.min(at, said.length))
    place.written = said
    field.value = said + value.slice(old.length)
    field.setSelectionRange(move(selectionStart), move(selectionEnd))
    this.#layer.close()
    this.#write(field.value)
  }

  /** The browser may still send the last words. */
  stop() {
    this.#stopping = true
    this.#onHearing(false)
    this.#recognition?.stop()
    // Safari sometimes never says that it has ended.
    window.setTimeout(() => this.#end(), 2000)
  }

  /** Nothing more will be heard; the last words still get their punctuation. */
  #end() {
    if (!this.#recognition) return
    const place = this.#place
    this.#silence()
    // An answer still on its way knows less than the question that goes out now.
    if (place && this.#asking) place.asked = place.done
    this.#asking?.abort()
    this.#asking = null
    if (!place) return
    void this.#punctuate(place, place.words.length).finally(() => {
      if (!this.#asking) this.#field.removeEventListener('input', this.#noteInput)
    })
  }

  /** At once: nothing is written into the field after this. */
  finish() {
    this.#silence()
    this.#asking?.abort()
    this.#asking = null
    this.#field.removeEventListener('input', this.#noteInput)
  }

  #silence() {
    window.clearTimeout(this.#late)
    window.clearTimeout(this.#pause)
    const recognition = this.#recognition
    if (!recognition) return
    this.#recognition = null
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
 * one may type, move the cursor or be silent for a while in between. At each pause the words get their
 * punctuation from the AI, or from a few rules when there is none.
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
        // It stays in `current`: its last words may still be waiting for their punctuation.
        if (current.current === dictation) setListening(false)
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
