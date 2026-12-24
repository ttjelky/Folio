import { useState } from 'react'

import type { Pillar } from '../lib/folioApi'
import { Modal } from './Modal'

export interface ItemDraft {
  title: string
  pillar_id: number | null
  effort: number
  duration_mins: number | null
}

interface ItemDialogProps {
  open: boolean
  /** The item being edited; null adds a new one. */
  item: ItemDraft | null
  pillars: Pillar[]
  onClose: () => void
  /** The dialog stays open with the text in it when this rejects. */
  onSave: (draft: ItemDraft) => Promise<void> | void
}

const EFFORT_HINTS = ['Quick', 'Light', 'Solid', 'Hard', 'All-in']

/** Adds or edits one accomplished item. */
export function ItemDialog({ open, item, pillars, onClose, onSave }: ItemDialogProps) {
  const [wasOpen, setWasOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [pillarId, setPillarId] = useState<number | null>(null)
  const [effort, setEffort] = useState(3)
  const [minutes, setMinutes] = useState('')
  const [saving, setSaving] = useState(false)

  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setTitle(item?.title ?? '')
      setPillarId(item ? item.pillar_id : (pillars[0]?.id ?? null))
      setEffort(item?.effort ?? 3)
      setMinutes(item?.duration_mins ? String(item.duration_mins) : '')
    }
  }

  const weight = pillars.find((p) => p.id === pillarId)?.weight ?? 1

  const handleSubmit = async () => {
    if (!title.trim() || saving) return
    setSaving(true)
    try {
      await onSave({
        title: title.trim(),
        pillar_id: pillarId,
        effort,
        duration_mins: Number(minutes) > 0 ? Number(minutes) : null,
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
      title={item ? 'Edit item' : 'Add accomplished item'}
      onClose={onClose}
      onSubmit={() => void handleSubmit()}
      saving={saving}
      doneLabel={item ? 'Updated' : 'Added'}
      actions={
        <>
          <span className="item-dialog__score">
            {(effort * weight).toFixed(1)} pts = effort {effort} × {weight.toFixed(1)}
          </span>
          <button type="button" className="btn-secondary-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="onb-continue-btn" disabled={saving || !title.trim()}>
            {saving ? 'Saving…' : item ? 'Save' : 'Add item'}
          </button>
        </>
      }
    >
      <div className="auth-field">
        <label className="auth-label" htmlFor="item-title">
          What did you accomplish?
        </label>
        <input
          id="item-title"
          type="text"
          className="auth-input"
          placeholder="e.g. Finished the chapter on matrices"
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
            Focus Pillar
          </label>
          <select
            id="item-pillar"
            className="auth-input"
            value={pillarId ?? ''}
            onChange={(e) => setPillarId(e.target.value ? Number(e.target.value) : null)}
          >
            {pillarId === null && <option value="">No pillar (1.0x)</option>}
            {pillars.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.weight.toFixed(1)}x)
              </option>
            ))}
          </select>
        </div>
        <div className="auth-field">
          <label className="auth-label" htmlFor="item-minutes">
            Minutes (optional)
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
      </div>
      <fieldset className="effort-field">
        <legend className="auth-label">Effort · {EFFORT_HINTS[effort - 1]}</legend>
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
