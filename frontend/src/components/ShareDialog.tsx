import { useState } from 'react'

import { toastError } from '../lib/feedback'
import { setProjectShared, type Project } from '../lib/folioApi'
import { t } from '../lib/i18n'
import { Modal } from './Modal'

interface ShareDialogProps {
  open: boolean
  project: Project
  onClose: () => void
  onChanged: (project: Project) => void
}

/** Opens and closes the public page of a project. */
export function ShareDialog({ open, project, onClose, onChanged }: ShareDialogProps) {
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const link = project.share_token ? `${window.location.origin}/p/${project.share_token}` : ''

  const setShared = async (shared: boolean) => {
    setBusy(true)
    try {
      onChanged(await setProjectShared(project.id, shared))
      setCopied(false)
    } catch (err) {
      toastError(err, t('Unable to change who sees this project.'))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch (err) {
      toastError(err, t('Copy the link by hand: this browser did not allow it.'))
    }
  }

  return (
    <Modal
      open={open}
      title={t('Share {name}', { name: project.name })}
      view={link ? 'shared' : 'private'}
      onClose={() => {
        setCopied(false)
        onClose()
      }}
      actions={
        link ? (
          <>
            <button
              type="button"
              className="btn-secondary-outline"
              disabled={busy}
              onClick={() => void setShared(false)}
            >
              {t('Stop sharing')}
            </button>
            <button type="button" className="onb-continue-btn" onClick={() => void copy()}>
              {copied ? t('Copied') : t('Copy link')}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-secondary-outline" onClick={onClose}>
              {t('Cancel')}
            </button>
            <button
              type="button"
              className="onb-continue-btn"
              disabled={busy}
              onClick={() => void setShared(true)}
            >
              {busy ? t('Creating…') : t('Create link')}
            </button>
          </>
        )
      }
    >
      <p className="folio-dialog__copy">
        {t('Anyone with the link can read the description and the published updates with their photos. Drafts and your notes stay private.')}
      </p>
      {link && (
        <input
          className="auth-input"
          aria-label={t('Public link')}
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
      )}
    </Modal>
  )
}
