import { useState } from 'react'

import { toastError } from '../lib/feedback'
import { setProjectShared, type Project } from '../lib/folioApi'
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
      toastError(err, 'Unable to change who sees this project.')
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch (err) {
      toastError(err, 'Copy the link by hand: this browser did not allow it.')
    }
  }

  return (
    <Modal
      open={open}
      title={`Share ${project.name}`}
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
              Stop sharing
            </button>
            <button type="button" className="onb-continue-btn" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-secondary-outline" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="onb-continue-btn"
              disabled={busy}
              onClick={() => void setShared(true)}
            >
              {busy ? 'Creating…' : 'Create link'}
            </button>
          </>
        )
      }
    >
      <p className="folio-dialog__copy">
        Anyone with the link can read the description and the published updates with their photos.
        Drafts and your notes stay private.
      </p>
      {link && (
        <input
          className="auth-input"
          aria-label="Public link"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
      )}
    </Modal>
  )
}
