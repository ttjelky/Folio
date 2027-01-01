import { useState, type ReactNode, type RefObject } from 'react'

import iconStampCheck from '../assets/figma/icon-stamp-check.svg'
import { fileSrc, type ChecklistItem, type DailyLog } from '../lib/folioApi'
import { many, t, times } from '../lib/i18n'
import { linkTo } from '../lib/links'
import { resolvePhotoSrc } from '../lib/photos'
import { dayShort } from '../lib/score'
import { ActionMenu } from './ActionMenu'
import { DaySticker } from './DaySticker'
import { AnimatedNumber } from './AnimatedNumber'
import { Modal } from './Modal'
import { getPillarGlyphSrc } from './WorkspaceNav'

interface DumpFilledProps {
  log: DailyLog
  /** The score on the card; it may still be counting up to the real one. */
  score: number
  cardsRef: RefObject<HTMLDivElement | null>
  headline: string
  dateLabel: string
  subtitle: string
  articleLabel: string
  syncing: boolean
  calendarLabel: string
  onToggleItem: (item: ChecklistItem) => void
  onEditItem: (item: ChecklistItem) => void
  onRemoveItem: (item: ChecklistItem) => void
  onAddItem: () => void
  onSync: () => void
  onNavigate: (path: string) => void
  /** Nobody wrote an article: there is no AI key. */
  needsKey: boolean
  /** A quiet line under the date. */
  lookBack?: ReactNode
  /** The prompt bar. */
  children: ReactNode
}

function getThumbSrc(log: DailyLog): string | null {
  const photo = log.blocks.find((block) => block.type === 'photo')
  if (photo) return resolvePhotoSrc(photo.image_url)
  const added = log.files.find((file) => file.is_photo)
  return added ? fileSrc(added) : null
}

/** With more items than this the last row becomes a button that shows all of them. */
const ROWS_THAT_FIT = 3

interface DoneRowProps {
  item: ChecklistItem
  onToggle: (item: ChecklistItem) => void
  onEdit: (item: ChecklistItem) => void
  onRemove: (item: ChecklistItem) => void
}

function DoneRow({ item, onToggle, onEdit, onRemove }: DoneRowProps) {
  return (
    <li className="today-list__row">
      <label>
        <input
          type="checkbox"
          className="folio-check"
          checked={item.is_completed}
          onChange={() => onToggle(item)}
        />
        <span className="done-task">
          <span className="done-text">{item.title}</span>
        </span>
        <span className={`done-pillar done-pillar--${item.pillar_theme}`}>
          <img className="icon" src={getPillarGlyphSrc(item.pillar_theme)} alt="" />
          <span>
            {item.pillar_name}
            <span className="pillar-weight"> {times(item.pillar_weight)}</span>
            {item.project_name && ` · ${item.project_name}`}
          </span>
        </span>
      </label>
      <ActionMenu
        label={t('Actions for {name}', { name: item.title })}
        actions={[
          { label: t('Edit item'), icon: 'pen', onSelect: () => onEdit(item) },
          { label: t('Remove'), icon: 'bin', danger: true, onSelect: () => onRemove(item) },
        ]}
      />
    </li>
  )
}

/** 02 / Dump — the day already has an entry: add to it, or open what is there. */
export function DumpFilled({
  log,
  score,
  cardsRef,
  headline,
  dateLabel,
  subtitle,
  articleLabel,
  syncing,
  calendarLabel,
  onToggleItem,
  onEditItem,
  onRemoveItem,
  onAddItem,
  onSync,
  onNavigate,
  needsKey,
  lookBack,
  children,
}: DumpFilledProps) {
  const [allOpen, setAllOpen] = useState(false)
  const [itemCount, setItemCount] = useState(log.items.length)
  const [showNewest, setShowNewest] = useState(false)
  const articlePath = `/app/articles/${log.id}`
  const thumbSrc = getThumbSrc(log)

  // New items land at the end of the list, so after an addition the card shows its end.
  if (log.items.length !== itemCount) {
    setItemCount(log.items.length)
    if (log.items.length > itemCount) setShowNewest(true)
  }

  const hasMore = log.items.length > ROWS_THAT_FIT
  const shownItems = !hasMore
    ? log.items
    : showNewest
      ? log.items.slice(1 - ROWS_THAT_FIT)
      : log.items.slice(0, ROWS_THAT_FIT - 1)

  return (
    <main className="filled-center">
      <div className="hero-studio-header">
        <h1 className="hero-studio-headline">{headline}</h1>
        <p className="hero-studio-subtitle">
          {dateLabel}
          <span className="subtitle-more"> · {subtitle}</span>
        </p>
        {lookBack}
      </div>

      {children}

      <div className="today-cards" ref={cardsRef}>
        <article className="today-card today-card--article">
          <div className="today-card__head phone-hide">
            <p className="today-card__label">{articleLabel}</p>
          </div>
          <div className={`today-article__main ${thumbSrc ? '' : 'has-no-photo'}`}>
            <div>
              <h2 className="today-article__title">
                <a {...linkTo(articlePath, onNavigate)}>{log.day_title || t('Evening Entry')}</a>
              </h2>
              <p className="today-article__excerpt">{log.excerpt}</p>
              {needsKey && (
                <p className="today-article__files">
                  {t('These are your own words. With an AI key Folio writes an article from them.')}{' '}
                  <a {...linkTo('/app/settings?section=articles', onNavigate)}>{t('Add a key')}</a>
                </p>
              )}
              {log.files.length > 0 && (
                <p className="today-article__files">
                  {many(log.files.length, '{n} photo or file attached', '{n} photos and files attached')}
                </p>
              )}
            </div>
            {thumbSrc && <img className="today-article__thumb" src={thumbSrc} alt="" />}
          </div>
          <div className="today-card__foot">
            <a className="soft-btn" {...linkTo(articlePath, onNavigate)}>
              {t('Read article')}
            </a>
            <a className="text-btn" {...linkTo(`/app/editor/${log.id}`, onNavigate)}>
              {t('Edit')}
            </a>
          </div>
        </article>

        <section className="today-card" aria-labelledby="accomplished-title">
          <div className="today-card__head">
            <h2 className="done-title" id="accomplished-title">
              {t('Accomplished')}
            </h2>
            <DaySticker log={log} />
            <span className="done-score">
              <AnimatedNumber value={score} /> {t('pts')}
              {log.comparison && ` · ${dayShort(log.comparison, log.date)}`}
            </span>
          </div>
          {log.items.length > 0 ? (
            <ul className="today-list">
              {shownItems.map((item) => (
                <DoneRow
                  key={item.id}
                  item={item}
                  onToggle={onToggleItem}
                  onEdit={onEditItem}
                  onRemove={onRemoveItem}
                />
              ))}
              {hasMore && (
                <li key="more">
                  <button
                    type="button"
                    className="today-list__more"
                    aria-haspopup="dialog"
                    onClick={() => setAllOpen(true)}
                  >
                    {t('Show all {n}', { n: log.items.length })}
                  </button>
                </li>
              )}
            </ul>
          ) : (
            <p className="today-list__empty">{t('Nothing on the list yet.')}</p>
          )}
          <div className="today-card__foot">
            <button type="button" className="solid-btn" disabled={syncing} onClick={onSync}>
              <span
                key={log.synced_at ?? 'never'}
                className={`asset-box ${log.google_event_id ? 'stamp-icon' : ''}`}
                aria-hidden="true"
              >
                <img className="icon" src={iconStampCheck} alt="" />
              </span>
              {calendarLabel}
            </button>
            <button type="button" className="text-btn" onClick={onAddItem}>
              {t('Add item')}
            </button>
          </div>
        </section>
      </div>

      <Modal
        open={allOpen}
        title={t('Accomplished')}
        onClose={() => setAllOpen(false)}
        actions={
          <button type="button" className="onb-continue-btn" onClick={() => setAllOpen(false)}>
            {t('Done')}
          </button>
        }
      >
        <ul className="today-list today-list--all">
          {log.items.map((item) => (
            <DoneRow
              key={item.id}
              item={item}
              onToggle={onToggleItem}
              onEdit={(edited) => {
                setAllOpen(false)
                onEditItem(edited)
              }}
              onRemove={onRemoveItem}
            />
          ))}
        </ul>
      </Modal>
    </main>
  )
}
