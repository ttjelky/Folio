import { useCallback, useEffect, useRef, useState } from 'react'

import { toast } from './feedback'
import { getLanguage, t } from './i18n'

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: ((event: { error: string }) => void) | null
  start: () => void
  stop: () => void
}

/** Speech input of the browser. Pressing the button again stops it. */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef<Recognition | null>(null)
  const onTextRef = useRef(onText)

  useEffect(() => {
    onTextRef.current = onText
  })

  useEffect(() => () => recognitionRef.current?.stop(), [])

  const toggle = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop()
      return
    }
    const scope = window as unknown as Record<string, (new () => Recognition) | undefined>
    const SpeechRecognition = scope.SpeechRecognition ?? scope.webkitSpeechRecognition
    if (!SpeechRecognition) {
      toast(t('This browser has no speech input. Try Chrome or Edge.'), 'info')
      return
    }
    const recognition = new SpeechRecognition()
    recognition.lang = getLanguage() === 'uk' ? 'uk-UA' : navigator.language || 'en-US'
    recognition.continuous = true
    recognition.interimResults = false
    recognition.onresult = (event) => {
      const said = Array.from(event.results)
        .slice(event.resultIndex)
        .map((result) => result[0].transcript.trim())
        .filter(Boolean)
        .join(' ')
      if (said) onTextRef.current(said)
    }
    recognition.onend = () => {
      recognitionRef.current = null
      setListening(false)
    }
    recognition.onerror = ({ error }) => {
      if (error === 'not-allowed') toast(t('Allow the microphone in your browser to dictate.'), 'info')
      else if (error !== 'aborted' && error !== 'no-speech') toast(t('Dictation stopped working.'), 'error')
    }
    try {
      recognition.start()
      recognitionRef.current = recognition
      setListening(true)
    } catch {
      toast(t('Dictation could not start.'), 'error')
    }
  }, [])

  return { listening, toggle }
}
