import { useEffect, useRef, useState } from 'react'

import { formatShortDate } from '../lib/dates'
import { toast, toastError } from '../lib/feedback'
import { fetchWeek, writeWeekText, type WeekReview } from '../lib/folioApi'
import { weekLong } from '../lib/score'
import { Modal } from './Modal'

/**
 * Looks back at one week. `openWeek` loads the numbers first, so that the card grows out of the
 * button at its full size; the AI's text follows when it is ready.
 */
export function useWeekDialog(onNavigate: (path: string) => void) {
  const [week, setWeek] = useState<WeekReview | null>(null)
  const [open, setOpen] = useState(false)
  const [writing, setWriting] = useState(false)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  const openWeek = async (date: string) => {
    request.current?.abort()
    const { signal } = (request.current = new AbortController())
    try {
      const loaded = await fetchWeek(date, signal)
      setWeek(loaded)
      setWriting(loaded.needs_text)
      setOpen(true)
      if (!loaded.needs_text) return
      const written = await writeWeekText(date, signal)
      setWeek(written)
      setWriting(false)
      if (written.notice) toast(written.notice, 'info')
    } catch (err) {
      if (signal.aborted) return
      setWriting(false)
      toastError(err, 'Unable to load this week.')
    }
  }

  const close = () => {
    request.current?.abort()
    setOpen(false)
  }

  const most = Math.max(1, ...(week?.balance.map((pillar) => pillar.points) ?? []))
  const best = week?.best_day

  const dialog = (
    <Modal
      open={open}
      title={week ? `${formatShortDate(week.start)} – ${formatShortDate(week.end)}` : 'Week'}
      onClose={close}
      view={writing ? 'writing' : 'ready'}
      actions={
        <button type="button" className="onb-continue-btn" onClick={close}>
          Done
        </button>
      }
    >
      {week && (
        <div className="week-review">
          {(week.text || writing) && (
            <p className="week-review__text" aria-live="polite">
              {writing ? 'Writing a few words about this week…' : week.text}
            </p>
          )}
          <p className="week-review__numbers">
            {week.scored_days > 0
              ? `${week.total_pts.toFixed(1)} pts in ${week.scored_days} scored ${
                  week.scored_days === 1 ? 'day' : 'days'
                }`
              : 'No scored days in this week'}
            {week.comparison && <span>{weekLong(week.comparison, week.is_this_week)}</span>}
            {best && (
              <span>
                Best day:{' '}
                <a
                  href={`/app/articles/${best.id}`}
                  onClick={(e) => {
                    e.preventDefault()
                    close()
                    onNavigate(`/app/articles/${best.id}`)
                  }}
                >
                  {best.day_title}
                </a>
                , {best.total_score.toFixed(1)} pts
              </span>
            )}
          </p>
          {week.balance.length > 0 && (
            <ul className="week-balance" aria-label="Points per pillar">
              {week.balance.map((pillar) => (
                <li key={pillar.name}>
                  <span className="week-balance__name">{pillar.name}</span>
                  {pillar.points > 0 ? (
                    <>
                      <span className="week-balance__track" aria-hidden="true">
                        <span
                          className={`theme-dot--${pillar.theme}`}
                          style={{ width: `${(pillar.points / most) * 100}%` }}
                        />
                      </span>
                      <span className="week-balance__points">{pillar.points.toFixed(1)}</span>
                    </>
                  ) : (
                    <span className="week-balance__quiet">
                      {pillar.last_date
                        ? `Nothing since ${formatShortDate(pillar.last_date)}`
                        : 'Nothing yet'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  )

  return { openWeek: (date: string) => void openWeek(date), weekDialog: dialog }
}
