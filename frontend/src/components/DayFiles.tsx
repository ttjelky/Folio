import { useState } from 'react'

import { fileSrc, type DayFile } from '../lib/folioApi'
import { num, t } from '../lib/i18n'
import { PrintRemove } from './Photos'
import { usePhotoViewer } from './usePhotoViewer'

/** "PDF" of report.pdf; a name without an ending has none. */
function endingOf(name: string): string {
  const ending = name.includes('.') ? name.split('.').pop()! : ''
  return ending.length <= 5 ? ending.toUpperCase() : ''
}

function sizeOf(bytes: number): string {
  const mb = bytes / 1024 / 1024
  return mb >= 0.95
    ? t('{n} MB', { n: num(Math.round(mb * 10) / 10) })
    : t('{n} KB', { n: Math.max(1, Math.round(bytes / 1024)) })
}

function Paper({ file }: { file: DayFile }) {
  return (
    <span className="file-paper">
      <span className="file-paper__ending" aria-hidden="true">
        {endingOf(file.name) || '…'}
      </span>
      <span className="file-paper__name">{file.name}</span>
      <span className="file-paper__size">{sizeOf(file.size)}</span>
    </span>
  )
}

interface FilePrintsProps {
  files: DayFile[]
  /** How many are still being sent. */
  sending?: number
  disabled?: boolean
  onRemove: (file: DayFile) => Promise<void>
}

/** Photos and files in a form: the same small prints as in a project update. */
export function FilePrints({ files, sending = 0, disabled = false, onRemove }: FilePrintsProps) {
  /** They fly off at once, while the server is still told. */
  const [leaving, setLeaving] = useState<string[]>([])
  if (files.length + sending === 0) return null
  const remove = async (file: DayFile) => {
    setLeaving((ids) => [...ids, file.id])
    await onRemove(file)
    // Still here when it could not be removed.
    setLeaving((ids) => ids.filter((id) => id !== file.id))
  }
  return (
    <ul className="photo-prints" aria-label={t('Photos and files')}>
      {files.map((file) => (
        <li key={file.id} className={`photo-print ${file.is_photo ? '' : 'photo-print--file'} ${leaving.includes(file.id) ? 'is-leaving' : ''}`}>
          {file.is_photo ? <img src={fileSrc(file)} alt={file.name} /> : <Paper file={file} />}
          <PrintRemove label={t('Remove {name}', { name: file.name })} disabled={disabled || leaving.includes(file.id)} onClick={() => void remove(file)} />
        </li>
      ))}
      {Array.from({ length: sending }, (_, i) => (
        <li key={`sending-${i}`} className="photo-print is-reading" aria-label={t('Adding a file')} />
      ))}
    </ul>
  )
}

/** Photos and files under an entry: a photo opens on the page, a file is downloaded. */
export function FileGrid({ files, title }: { files: DayFile[]; title: string }) {
  const photos = files.filter((file) => file.is_photo)
  const { print, viewer } = usePhotoViewer(photos.map(fileSrc), title)
  if (files.length === 0) return null
  return (
    <section className="day-files" aria-label={t('Photos and files')}>
      <div className="update-photos">
        {photos.map((file, i) => (
          <a key={file.id} {...print(i)}>
            <img src={fileSrc(file)} alt={file.name} loading="lazy" />
          </a>
        ))}
        {files
          .filter((file) => !file.is_photo)
          .map((file) => (
            <a key={file.id} className="is-file" href={fileSrc(file)} download={file.name} title={t('Download')}>
              <Paper file={file} />
            </a>
          ))}
      </div>
      {viewer}
    </section>
  )
}
