import { changelogLines } from '../lib/changelogTags'
import type { ProjectChangelog } from '../lib/folioApi'
import { t } from '../lib/i18n'
import { RichText } from './RichText'

/** Patch notes: tagged rows, plus the headings, lists and paragraphs of a hand-written update. */
export function ChangelogBody({
  changelog,
}: {
  changelog: Pick<ProjectChangelog, 'title' | 'content_markdown' | 'sections'>
}) {
  return (
    <div className="patch-notes-list">
      {changelogLines(changelog).map(({ kind, tag, text }, index) => {
        if (kind === 'heading') {
          return (
            <h4 key={index} className="patch-notes-heading">
              {text}
            </h4>
          )
        }
        if (tag) {
          return (
            <div key={index} className="patch-note-row">
              <span className={`patch-tag patch-tag--${tag.toLowerCase()}`}>{t(tag)}</span>
              <p className="patch-note-row__text">
                <RichText text={text} />
              </p>
            </div>
          )
        }
        return (
          <p key={index} className={`patch-note-row__text ${kind === 'item' ? 'is-bullet' : ''}`}>
            <RichText text={text} />
          </p>
        )
      })}
    </div>
  )
}
