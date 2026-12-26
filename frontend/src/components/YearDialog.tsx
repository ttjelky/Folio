import { useEffect, useRef, useState } from 'react'

import { formatDate } from '../lib/dates'
import { toast, toastError } from '../lib/feedback'
import { fetchYear, writeYearText, type YearReview } from '../lib/folioApi'
import { many, t } from '../lib/i18n'
import { Modal } from './Modal'
import { Segmented } from './Segmented'

/** Reads a year back: its fullest days, where the effort went and what the projects became. */
export function useYearDialog(onNavigate: (path: string) => void) {
  const [year, setYear] = useState<YearReview | null>(null)
  const [open, setOpen] = useState(false)
  const [writing, setWriting] = useState(false)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const openYear = async (which: number) => {
    request.current?.abort()
    const { signal } = (request.current = new AbortController())
    try {
      const loaded = await fetchYear(which, signal)
      setYear(loaded)
      setWriting(loaded.needs_text)
      setOpen(true)
      if (!loaded.needs_text) return
      const written = await writeYearText(which, signal)
      setYear(written)
      setWriting(false)
      if (written.notice) toast(written.notice, 'info')
    } catch (err) {
      if (signal.aborted) return
      setWriting(false)
      toastError(err, t('Unable to load this year.'))
    }
  }

  const close = () => {
    request.current?.abort()
    setOpen(false)
  }

  const most = Math.max(1, ...(year?.effort.map((pillar) => pillar.share) ?? []))

  const dialog = (
    <Modal
      open={open}
      title={year ? t('Your {year}', { year: year.year }) : t('Year')}
      onClose={close}
      view={`${year?.year} ${writing ? 'writing' : 'ready'}`}
      actions={
        <button type="button" className="onb-continue-btn" onClick={close}>
          {t('Done')}
        </button>
      }
    >
      {year && (
        <div className="week-review">
          {year.years.length > 1 && (
            <div className="year-review__years">
              <Segmented
                label={t('Year')}
                value={String(year.year)}
                options={year.years.map((y) => ({ value: String(y), label: y }))}
                onChange={(y) => void openYear(Number(y))}
              />
            </div>
          )}
          {(year.text || writing) && (
            <p className="week-review__text" aria-live="polite">
              {writing ? t('Writing a few words about this year…') : year.text}
            </p>
          )}
          <p className="week-review__numbers">
            {year.logged_days === 0
              ? t('No entries in this year yet')
              : `${many(year.logged_days, '{n} day written down', '{n} days written down')}, ${many(
                  year.items_done,
                  '{n} thing done',
                  '{n} things done',
                )}`}
          </p>
          {year.months.length > 0 && (
            <section>
              <h3 className="year-review__title">{t('The fullest day of each month')}</h3>
              <ul className="year-review__list">
                {year.months.map((month) => (
                  <li key={month.id}>
                    <span>{formatDate(month.date, { month: 'short', day: 'numeric' })}</span>
                    <a
                      href={`/app/articles/${month.id}`}
                      onClick={(e) => {
                        e.preventDefault()
                        close()
                        onNavigate(`/app/articles/${month.id}`)
                      }}
                    >
                      {month.day_title}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {year.effort.length > 0 && (
            <section>
              <h3 className="year-review__title">{t('Where the effort went')}</h3>
              <ul className="week-balance">
                {year.effort.map((pillar) => (
                  <li key={pillar.name}>
                    <span className="week-balance__name">{pillar.name}</span>
                    <span className="week-balance__track" aria-hidden="true">
                      <span
                        className={`theme-dot--${pillar.theme}`}
                        style={{ width: `${(pillar.share / most) * 100}%` }}
                      />
                    </span>
                    <span className="week-balance__points">{pillar.share}%</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {year.projects.length > 0 && (
            <section>
              <h3 className="year-review__title">{t('Projects')}</h3>
              <ul className="year-review__list year-review__list--projects">
                {year.projects.map((project) => (
                  <li key={project.name}>
                    <span>{project.name}</span>
                    <span>
                      {many(project.updates, '{n} update', '{n} updates')},{' '}
                      {project.first_version === project.last_version
                        ? project.last_version
                        : `${project.first_version} → ${project.last_version}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Modal>
  )

  return { openYear: (which: number) => void openYear(which), yearDialog: dialog }
}
