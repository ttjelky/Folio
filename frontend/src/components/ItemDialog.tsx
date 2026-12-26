import { useState } from 'react'

import type { Pillar, ProjectChoice } from '../lib/folioApi'
import { num, pts, t, times, type Text } from '../lib/i18n'
import { basePoints, itemPoints } from '../lib/score'
import { Modal } from './Modal'

export interface ItemDraft {
  title: string
  pillar_id: number | null
  effort: number
  duration_mins: number | null
  project_id: number | null
}

interface ItemDialogProps {
  open: boolean
  /** The item being edited; null adds a new one. Its pillar may have been removed since. */
  item: (ItemDraft & { pillar_name: string; pillar_weight: number; project_name: string | null }) | null
  pillars: Pillar[]
  projects: ProjectChoice[]
  onClose: () => void
  /** The dialog stays open with the text in it when this rejects. */
  onSave: (draft: ItemDraft) => Promise<void> | void
}

const EFFORT_HINTS: Text[] = [
  'Quick, under 15 min',
  'Light, 15–30 min',
  'Solid, 30–75 min',
  'Hard, 75–120 min',
  'All-in, 2 hours or more',
]

/** Adds or edits one accomplished item. */
export function ItemDialog({ open, item, pillars, projects, onClose, onSave }: ItemDialogProps) {
  const [wasOpen, setWasOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [pillarId, setPillarId] = useState<number | null>(null)
  const [effort, setEffort] = useState(3)
  const [minutes, setMinutes] = useState('')
  const [projectId, setProjectId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTitle(item?.title ?? '')
      setPillarId(item ? item.pillar_id : (pillars[0]?.id ?? null))
      setEffort(item?.effort ?? 3)
      setMinutes(item?.duration_mins ? String(item.duration_mins) : '')
      setProjectId(item?.project_id ?? null)
    }
  }

  const removedPillar =
    item?.pillar_id && !pillars.some((p) => p.id === item.pillar_id)
      ? { id: item.pillar_id, name: item.pillar_name, weight: item.pillar_weight }
      : null
  const choices = removedPillar ? [removedPillar, ...pillars] : pillars
  const weight = choices.find((p) => p.id === pillarId)?.weight ?? 1
  const duration = Number(minutes) > 0 ? Number(minutes) : null

  // A paused project is offered only while the item belongs to it.
  const projectChoices = projects.filter((p) => p.status === 'active' || p.id === item?.project_id)

  const handleSubmit = async () => {
    if (!title.trim() || saving) return
    setSaving(true)
    try {
      await onSave({
        title: title.trim(),
        pillar_id: pillarId,
        effort,
        duration_mins: duration,
        project_id: projectId,
      })
      onClose()
    } catch {
      // The caller has already shown what went wrong.
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={item ? t('Edit item') : t('Add accomplished item')}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      doneLabel={item ? t('Updated') : t('Added')}
      actions={
        <>
          <span className="item-dialog__score">
            {pts(itemPoints(effort, duration, weight))} = {basePoints(effort, duration)} × {num(weight)}
          </span>
          <button type="button" className="btn-secondary-outline" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="onb-continue-btn" disabled={saving || !title.trim()}>
            {saving ? t('Saving…') : item ? t('Save') : t('Add item')}
          </button>
        </>
      }
    >
      <div className="auth-field">
        <label className="auth-label" htmlFor="item-title">
          {t('What did you accomplish?')}
        </label>
        <input
          id="item-title"
          type="text"
          className="auth-input"
          placeholder={t('e.g. Finished the chapter on matrices')}
          autoComplete="off"
          maxLength={240}
          required
          data-autofocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="folio-dialog__row">
        <div className="auth-field">
          <label className="auth-label" htmlFor="item-pillar">
            {t('Focus Pillar')}
          </label>
          <select
            id="item-pillar"
            className="auth-input"
            value={pillarId ?? ''}
            onChange={(e) => setPillarId(e.target.value ? Number(e.target.value) : null)}
          >
            {pillarId === null && <option value="">{t('No pillar ({weight})', { weight: times(1) })}</option>}
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({times(p.weight)})
              </option>
            ))}
          </select>
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="item-minutes">
            {t('Minutes (optional)')}
          </label>
          <input
            id="item-minutes"
            type="text"
            inputMode="numeric"
            className="auth-input"
            placeholder="45"
            autoComplete="off"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </div>
        {projectChoices.length > 0 && (
          <div className="auth-field item-dialog__project">
            <label className="auth-label" htmlFor="item-project">
              {t('Project')}
            </label>
            <select
              id="item-project"
              className="auth-input"
              value={projectId ?? ''}
              onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">{t('None')}</option>
              {projectChoices.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <fieldset className="effort-field">
        <legend className="auth-label">{t('Effort · {hint}', { hint: t(EFFORT_HINTS[effort - 1]) })}</legend>
        <div className="effort-scale">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className={`effort-scale__step ${n <= effort ? 'is-filled' : ''}`}>
              <input
                type="radio"
                name="effort"
                className="visually-hidden"
                checked={effort === n}
                onChange={() => setEffort(n)}
              />
              {n}
            </label>
          ))}
        </div>
      </fieldset>
    </Modal>
  )
}
