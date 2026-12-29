import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'

import { toast, toastError } from '../lib/feedback'
import { many, t } from '../lib/i18n'
import { readPhoto } from '../lib/photos'
import { PhotoViewer, type ViewedPhoto } from './PhotoViewer'

const MAX_PHOTOS = 4

/** A photo is either a saved one (its id) or a new one (a data URL). */
function photoSrc(photo: string): string {
  return photo.startsWith('data:') ? photo : `/api/photos/${photo}/`
}

function imagesOf(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))
}

interface PhotoAreaProps {
  photos: string[]
  onChange: (photos: string[]) => void
  className?: string
  /** Gets the button that opens the file picker and the prints, to place them in the form. */
  children: (parts: { button: ReactNode; prints: ReactNode }) => ReactNode
}

/** A form that takes photos: from the button, dropped anywhere on it, or pasted into its text. */
export function PhotoArea({ photos, onChange, className = '', children }: PhotoAreaProps) {
  const areaRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [reading, setReading] = useState(0)
  const [over, setOver] = useState(false)
  // Reading takes a moment, and the list may change meanwhile.
  const latest = useRef({ photos, onChange })
  useEffect(() => {
    latest.current = { photos, onChange }
  })

  const room = MAX_PHOTOS - photos.length - reading

  const add = async (files: File[]) => {
    if (files.length > room) toast(many(MAX_PHOTOS, 'An update holds one photo.', 'An update holds up to {n} photos.'))
    const taken = files.slice(0, Math.max(room, 0))
    if (taken.length === 0) return
    setReading((n) => n + taken.length)
    try {
      const added = await Promise.all(taken.map(readPhoto))
      const now = latest.current
      // The same picture twice is one photo.
      now.onChange([...new Set([...now.photos, ...added])].slice(0, MAX_PHOTOS))
    } catch (err) {
      toastError(err, t('Unable to read this photo.'))
    } finally {
      setReading((n) => n - taken.length)
    }
  }

  const button = (
    <button
      type="button"
      className="photo-add-btn"
      aria-label={t('Add photos')}
      title={t('Add photos, or drop and paste them here')}
      disabled={room <= 0}
      onClick={() => inputRef.current?.click()}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="3" />
        <circle cx="7" cy="8" r="1.4" />
        <path d="m3.5 14.5 3.7-3.4a1.2 1.2 0 0 1 1.6 0l2.2 2 1.6-1.4a1.2 1.2 0 0 1 1.6 0l2.6 2.4" />
      </svg>
    </button>
  )

  const prints = photos.length + reading > 0 && (
    <ul className="photo-prints" aria-label={t('Photos')}>
      {photos.map((photo, index) => (
        <li key={photo} className="photo-print">
          <img src={photoSrc(photo)} alt={t('Photo {n}', { n: index + 1 })} />
          <button
            type="button"
            className="photo-print__remove"
            aria-label={t('Remove photo {n}', { n: index + 1 })}
            title={t('Remove')}
            onClick={() => onChange(photos.filter((other) => other !== photo))}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="m3 3 6 6M9 3 3 9" />
            </svg>
          </button>
        </li>
      ))}
      {Array.from({ length: reading }, (_, index) => (
        <li key={`reading-${index}`} className="photo-print is-reading" aria-label={t('Reading photo')} />
      ))}
    </ul>
  )

  return (
    <div
      ref={areaRef}
      className={`photo-area ${over ? 'is-over' : ''} ${className}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = room > 0 ? 'copy' : 'none'
        setOver(room > 0)
      }}
      onDragLeave={(e) => {
        if (!areaRef.current?.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        // Otherwise the browser leaves the page to show the file.
        e.preventDefault()
        setOver(false)
        const files = imagesOf(e.dataTransfer)
        if (files.length) void add(files)
      }}
      onPaste={(e) => {
        const files = imagesOf(e.clipboardData)
        // Text copied from an office app brings its picture along; the text is what was meant.
        if (files.length === 0 || e.clipboardData.types.includes('text/plain')) return
        e.preventDefault()
        void add(files)
      }}
    >
      {children({ button, prints })}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void add(files)
        }}
      />
    </div>
  )
}

/** The photos under a project update: small prints that grow into the whole photo. */
export function PhotoGrid({ photos, title }: { photos: string[]; title: string }) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const [viewer, setViewer] = useState<{ photos: ViewedPhoto[]; start: number } | null>(null)

  const open = async (e: MouseEvent<HTMLAnchorElement>, start: number) => {
    // With a key held the link still opens a tab.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    const prints = [...listRef.current!.querySelectorAll<HTMLElement>(':scope > a')]
    try {
      await prints[start].querySelector('img')!.decode()
    } catch {
      return
    }
    setViewer({ start, photos: prints.map((print, i) => ({ print, src: photoSrc(photos[i]) })) })
  }

  if (photos.length === 0) return null
  return (
    <>
      <div ref={listRef} className="update-photos">
        {photos.map((photo, index) => (
          <a
            key={photo}
            href={photoSrc(photo)}
            target="_blank"
            rel="noreferrer"
            aria-haspopup="dialog"
            onClick={(e) => void open(e, index)}
          >
            <img src={photoSrc(photo)} alt={t('{title}, photo {n}', { title, n: index + 1 })} loading="lazy" />
          </a>
        ))}
      </div>
      {viewer && <PhotoViewer {...viewer} title={title} onClosed={() => setViewer(null)} />}
    </>
  )
}
