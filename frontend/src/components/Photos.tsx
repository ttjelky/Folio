import { useRef, useState } from 'react'

import { toastError } from '../lib/feedback'
import { readPhoto } from '../lib/photos'

const MAX_PHOTOS = 4

/** A photo is either a saved one (its id) or a new one (a data URL). */
function photoSrc(photo: string): string {
  return photo.startsWith('data:') ? photo : `/api/photos/${photo}/`
}

interface PhotoPickerProps {
  photos: string[]
  onChange: (photos: string[]) => void
}

/** "Add photo" and small previews; pressing a preview takes the photo away. */
export function PhotoPicker({ photos, onChange }: PhotoPickerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [reading, setReading] = useState(false)

  const add = async (files: File[]) => {
    setReading(true)
    try {
      const added = await Promise.all(files.slice(0, MAX_PHOTOS - photos.length).map(readPhoto))
      onChange([...photos, ...added])
    } catch (err) {
      toastError(err, 'Unable to read this photo.')
    } finally {
      setReading(false)
    }
  }

  return (
    <div className="photo-row">
      {photos.map((photo, index) => (
        <button
          key={photo}
          type="button"
          className="photo-row__thumb"
          aria-label={`Remove photo ${index + 1}`}
          title="Remove"
          onClick={() => onChange(photos.filter((other) => other !== photo))}
        >
          <img src={photoSrc(photo)} alt="" />
          <span aria-hidden="true">×</span>
        </button>
      ))}
      {photos.length < MAX_PHOTOS && (
        <button
          type="button"
          className="text-btn"
          disabled={reading}
          onClick={() => inputRef.current?.click()}
        >
          {reading ? 'Reading…' : '+ Photo'}
        </button>
      )}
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

/** The photos under a project update; each opens in full size. */
export function PhotoGrid({ photos, title }: { photos: string[]; title: string }) {
  if (photos.length === 0) return null
  return (
    <div className={`update-photos ${photos.length === 1 ? 'is-single' : ''}`}>
      {photos.map((photo, index) => (
        <a key={photo} href={photoSrc(photo)} target="_blank" rel="noreferrer">
          <img src={photoSrc(photo)} alt={`${title}, photo ${index + 1}`} loading="lazy" />
        </a>
      ))}
    </div>
  )
}
