import type { ArticleBlock } from '../lib/folioApi'
import { resolvePhotoSrc } from '../lib/photos'
import { RichText } from './RichText'

/** The body of an article, the same in the reader and in the editor's preview. */
export function ArticleBlocks({ blocks }: { blocks: ArticleBlock[] }) {
  let headingCounter = 0

  const renderEditorialBlock = (block: ArticleBlock, idx: number) => {
    if (block.type === 'h2' || block.type === 'h3') {
      headingCounter += 1
      const num = String(headingCounter).padStart(2, '0')
      const secId = `sec-block-${idx}`
      return (
        <div key={block.id || idx} id={secId} className="reader-subtopic-head">
          <span className="reader-subtopic-num">{num}</span>
          <h2 className="reader-subtopic-title">{block.text}</h2>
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
      const photoSrc = resolvePhotoSrc(block.image_url)
      if (block.layout === 'split') {
        const notes = block.notes ?? []
        return (
          <div key={block.id || idx} className="reader-photo-split" data-node-id="55:166">
            <figure className="reader-photo-split__fig">
              <div className="reader-photo-split__img-wrap">
                <img src={photoSrc} alt={block.caption || ''} />
              </div>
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
          <div className="reader-photo-full__img-wrap">
            <img src={photoSrc} alt={block.caption || ''} />
          </div>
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

  return <>{blocks.map(renderEditorialBlock)}</>
}
