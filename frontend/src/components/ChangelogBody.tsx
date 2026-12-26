import type { ProjectChangelog } from '../lib/folioApi'
import { readTag } from '../lib/changelogTags'
import { t } from '../lib/i18n'
import { RichText } from './RichText'

/** Patch notes: tagged rows, plus the headings, lists and paragraphs of a hand-written update. */
export function ChangelogBody({
  changelog,
}: {
  changelog: Pick<ProjectChangelog, 'title' | 'content_markdown' | 'sections'>
}) {
  const written = changelog.content_markdown
    .split('\n')
    .filter((line) => line.trim() && line.replace(/^#+\s*/, '').trim() !== changelog.title)
  const tagged = changelog.sections.map((section) => `- ${section.tag}: ${section.text}`)
  const hasNotes = written.some((line) => !line.trim().startsWith('#'))
  const lines = hasNotes ? written : [...written, ...tagged]

  return (
    <div className="patch-notes-list">
      {lines.map((raw, index) => {
        const line = raw.trim()
        if (!line) return null
        if (line.startsWith('#')) {
          return (
            <h4 key={index} className="patch-notes-heading">
              {line.replace(/^#+\s*/, '')}
            </h4>
          )
        }
        const isBullet = /^[-•*]\s/.test(line)
        const text = line.replace(/^[-•*]\s+/, '')
        const match = readTag(text)
        if (match?.text) {
          return (
            <div key={index} className="patch-note-row">
              <span className={`patch-tag patch-tag--${match.tag.toLowerCase()}`}>
                {t(match.tag)}
              </span>
              <p className="patch-note-row__text">
                <RichText text={match.text} />
              </p>
            </div>
          )
        }
        return (
          <p key={index} className={`patch-note-row__text ${isBullet ? 'is-bullet' : ''}`}>
            <RichText text={text} />
          </p>
        )
      })}
    </div>
  )
}
