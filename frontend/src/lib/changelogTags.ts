import { getLanguage, t } from './i18n'

export type ChangelogTag = 'ADDED' | 'IMPROVED' | 'FIXED' | 'NOTES'

export const CHANGELOG_TAGS: ChangelogTag[] = ['ADDED', 'IMPROVED', 'FIXED', 'NOTES']

/** Ukrainian words that may start a line. The server knows them too (TAG_WORDS in journal/views.py). */
const UKRAINIAN: Record<string, ChangelogTag> = {
  ДОДАНО: 'ADDED',
  КРАЩЕ: 'IMPROVED',
  ВИПРАВЛЕНО: 'FIXED',
  НОТАТКИ: 'NOTES',
}

const TAGGED = new RegExp(
  `^(${[...CHANGELOG_TAGS, ...Object.keys(UKRAINIAN)].join('|')})(?=[\\s:*—-]|$)[\\s:*—-]*(.*)$`,
  'i',
)

/** "FIXED: the scroll" or "ВИПРАВЛЕНО: прокрутку" as its tag and text; null for a line without one. */
export function readTag(line: string): { tag: ChangelogTag; text: string } | null {
  const match = line.replace(/^\*\*([^*:]+):?\*\*/, '$1').match(TAGGED)
  if (!match) return null
  const word = match[1].toUpperCase()
  return { tag: UKRAINIAN[word] ?? (word as ChangelogTag), text: match[2] }
}

/** Saved lines carry the English word; in the field it is the user's. */
export function translateTags(notes: string): string {
  if (getLanguage() === 'en') return notes
  return notes.replace(
    /^(\s*[-*]\s+)?(ADDED|IMPROVED|FIXED|NOTES)(?=:)/gm,
    (_, mark: string | undefined, tag: ChangelogTag) => `${mark ?? ''}${t(tag)}`,
  )
}
