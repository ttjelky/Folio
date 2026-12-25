import type { ProjectChangelog } from '../lib/folioApi'
import { RichText } from './RichText'

const TAGGED = /^(ADDED|IMPROVED|FIXED|NOTES)\b[\s:*—-]*(.*)$/i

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
        const match = text.replace(/^\*\*(\w+):?\*\*/, '$1').match(TAGGED)
        if (match?.[2]) {
          return (
            <div key={index} className="patch-note-row">
              <span className={`patch-tag patch-tag--${match[1].toLowerCase()}`}>
                {match[1].toUpperCase()}
              </span>
              <p className="patch-note-row__text">
                <RichText text={match[2]} />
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
