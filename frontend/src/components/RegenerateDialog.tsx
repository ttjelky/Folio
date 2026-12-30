import { useState } from 'react'

import { t, type Text } from '../lib/i18n'
import { AutoTextarea } from './AutoTextarea'
import { Modal } from './Modal'

const WISHES: Text[] = ['Shorter', 'More detail', 'Calmer']

interface RegenerateDialogProps {
  open: boolean
  /** The user wrote the article, so its text would be lost. */
  isOwn: boolean
  onClose: () => void
  onRun: (wish: string) => void
}

/** Writes the article again: as it is, or with a wish. */
export function RegenerateDialog({ open, isOwn, onClose, onRun }: RegenerateDialogProps) {
  const [wish, setWish] = useState('')

  const run = (wanted: string) => {
    setWish('')
    onClose()
    onRun(wanted.trim())
  }

  return (
    <Modal
      open={open}
      title={isOwn ? t('Replace your own article?') : t('Write it again')}
      onClose={onClose}
      onSubmit={() => run(wish)}
      actions={
        <>
          <button type="button" className="btn-secondary-outline" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="onb-continue-btn">
            {t('Regenerate')}
          </button>
        </>
      }
    >
      <p className="folio-dialog__copy">
        {isOwn
          ? t('You wrote this article yourself. Regenerating replaces its text; the items you changed stay.')
          : t('The article is written anew from your notes. You can take it back.')}
      </p>
      <div className="wish-row" role="group" aria-label={t('How it should change')}>
        {WISHES.map((name) => (
          <button key={name} type="button" className="wish-btn" onClick={() => run(t(name))}>
            {t(name)}
          </button>
        ))}
      </div>
      <div className="auth-field">
        <label className="auth-label" htmlFor="regenerate-wish">
          {t('Or in your own words')}
        </label>
        <AutoTextarea
          id="regenerate-wish"
          className="auth-input"
          oneLine
          data-autofocus
          maxLength={300}
          placeholder={t('e.g. Say more about the evening')}
          value={wish}
          onValue={setWish}
        />
      </div>
    </Modal>
  )
}
