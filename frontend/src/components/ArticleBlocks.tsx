import type { ArticleBlock } from '../lib/folioApi'
import { resolvePhotoSrc } from '../lib/photos'
import { t } from '../lib/i18n'
import { RichText } from './RichText'
import { usePhotoViewer } from './usePhotoViewer'

/** The body of an article, the same in the reader and in the calendar. */
export function ArticleBlocks({ blocks, title }: { blocks: ArticleBlock[]; title: string }) {
  let headingCounter = 0
  const photos = blocks.filter((block) => block.type === 'photo')
  const { print, viewer } = usePhotoViewer(photos.map((block) => resolvePhotoSrc(block.image_url)), title)

  const renderEditorialBlock = (block: ArticleBlock, idx: number) => {
    if (block.type === 'h2' || block.type === 'h3') {
      headingCounter += 1
      const num = String(headingCounter).padStart(2, '0')
      const Heading = block.type
      const secId = `sec-block-${idx}`
      return (
        <div key={block.id || idx} id={secId} className="reader-subtopic-head">
          <span className="reader-subtopic-num">{num}</span>
          <Heading className="reader-subtopic-title">{block.text}</Heading>
        </div>
      )
    }

    if (block.type === 'quote') {
      return (
        <aside key={block.id || idx} className="reader-callout" data-node-id="55:155">
          <span className="reader-callout__bar" aria-hidden="true" />
          <p className="reader-callout__text">“<RichText text={block.text} />”</p>
        </aside>
      )
    }

    if (block.type === 'code') {
      return (
        <pre key={block.id || idx} className="reader-code-block">
          <code>{block.text}</code>
        </pre>
      )
    }

    if (block.type === 'list' || block.type === 'tasks') {
      const listItems = block.items ?? (block.text ? block.text.split('\n') : [])
      return (
        <ul key={block.id || idx} className="reader-bullet-list">
          {listItems.map((item, i) => (
            <li key={i}>
              <span className="reader-bullet-dot" aria-hidden="true">
                •
              </span>
              <span>
                <RichText text={item} />
              </span>
            </li>
          ))}
        </ul>
      )
    }

    if (block.type === 'photo') {
      const index = photos.indexOf(block)
      const photo = (
        <img
          src={resolvePhotoSrc(block.image_url)}
          alt={block.caption || t('{title}, photo {n}', { title, n: index + 1 })}
        />
      )
      if (block.layout === 'split') {
        const notes = block.notes ?? []
        return (
          <div key={block.id || idx} className="reader-photo-split" data-node-id="55:166">
            <figure className="reader-photo-split__fig">
              <a className="reader-photo-split__img-wrap" {...print(index)}>
                {photo}
              </a>
              {block.caption && (
                <figcaption className="reader-figcaption">{block.caption}</figcaption>
              )}
            </figure>
            <div className="reader-photo-split__notes">
              {block.note_intro && (
                <p className="reader-photo-split__intro">{block.note_intro}</p>
              )}
              {notes.length > 0 && (
                <ul className="reader-bullet-list">
                  {notes.map((n, i) => (
                    <li key={i}>
                      <span className="reader-bullet-dot" aria-hidden="true">
                        •
                      </span>
                      <span>
                        <RichText text={n} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )
      }

      return (
        <figure key={block.id || idx} className="reader-photo-full" data-node-id="55:158">
          <a className="reader-photo-full__img-wrap" {...print(index)}>
            {photo}
          </a>
          {block.caption && <figcaption className="reader-figcaption">{block.caption}</figcaption>}
        </figure>
      )
    }

    return (
      <p key={block.id || idx} className="reader-paragraph">
        <RichText text={block.text} />
      </p>
    )
  }

  return (
    <>
      {blocks.map(renderEditorialBlock)}
      {viewer}
    </>
  )
}
