import { Fragment, createElement, useSyncExternalStore, type ReactNode } from 'react'

import { plurals, texts } from '../locales/uk'

/**
 * The two languages of the interface. English texts are written in the code and are the keys of
 * locales/uk.ts, so a text without a translation does not compile. Never call `t` at the top of a
 * module: the language can change while the page is open.
 */
export type Language = 'en' | 'uk'
export type Text = keyof typeof texts
export type Plural = keyof typeof plurals
type Values = Record<string, string | number>

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'uk', label: 'Українська' },
]

/** The server reads it too (LANGUAGE_COOKIE_NAME), for its messages and before anyone signs in. */
const COOKIE = 'folio_language'

function isLanguage(value: string | undefined): value is Language {
  return value === 'en' || value === 'uk'
}

function firstLanguage(): Language {
  const chosen = document.cookie.match(/(?:^|; )folio_language=(\w+)/)?.[1]
  if (isLanguage(chosen)) return chosen
  return navigator.languages.map((name) => name.slice(0, 2).toLowerCase()).find(isLanguage) ?? 'en'
}

let language: Language = firstLanguage()
const listeners = new Set<() => void>()
apply()

function apply() {
  document.documentElement.lang = language
  document.cookie = `${COOKIE}=${language}; path=/; max-age=31536000; samesite=lax`
  // The service worker writes the evening reminder and cannot reach this module.
  if ('caches' in window) {
    const words = { title: t('What did you do today?'), body: t('A few rough lines are enough.') }
    void caches
      .open('folio-reminder')
      .then((cache) => cache.put('/reminder', new Response(JSON.stringify(words))))
      .catch(() => {
        // Without storage the reminder stays in English.
      })
  }
}

export function getLanguage(): Language {
  return language
}

export function setLanguage(next: string | undefined) {
  if (!isLanguage(next) || next === language) return
  language = next
  apply()
  for (const listener of listeners) listener()
}

export function useLanguage(): Language {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, getLanguage)
}

function fill(text: string, values?: Values): string {
  return values ? text.replace(/\{(\w+)\}/g, (all, name) => String(values[name] ?? all)) : text
}

export function t(text: Text, values?: Values): string {
  return fill(language === 'uk' ? texts[text] : text.split('|')[0], values)
}

/** A text with a number: `many(2, '{n} day', '{n} days')`. */
export function many(n: number, one: string, other: Plural, values?: Values): string {
  let text: string = n === 1 ? one : other
  if (language === 'uk') {
    const form = new Intl.PluralRules('uk').select(n)
    text = plurals[other][form === 'one' ? 0 : form === 'few' ? 1 : 2]
  }
  return fill(text, { n, ...values })
}

/** The same as `t`, for a text with elements inside, such as a link. */
export function rich(text: Text, values: Record<string, ReactNode>): ReactNode {
  return t(text)
    .split(/\{(\w+)\}/)
    .map((part, i) => createElement(Fragment, { key: i }, i % 2 ? values[part] : part))
}

/** A number with one decimal, or as many as asked: 17.5 or 17,5. */
export function num(value: number, digits = 1): string {
  const text = value.toFixed(digits)
  return language === 'uk' ? text.replace('.', ',') : text
}

export function pts(value: number): string {
  return t('{n} pts', { n: num(value) })
}

/** The weight of a pillar. */
export function times(weight: number): string {
  return t('{n}x', { n: num(weight) })
}

export function minutes(n: number): string {
  return t('{n}m', { n })
}

/** "#020" */
export function entryNumber(n: number): string {
  return String(n).padStart(3, '0')
}
