import { useState, type DragEvent } from 'react'

/**
 * The whole form is where files can be dropped. `over` is true while they are held above it;
 * `pick` says which of them are taken.
 */
export function useFileDrop(hasRoom: boolean, pick: (data: DataTransfer) => File[], onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false)
  const brings = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  return {
    over,
    dropProps: {
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!brings(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = hasRoom ? 'copy' : 'none'
        setOver(hasRoom)
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!brings(e)) return
        // Otherwise the browser leaves the page to show the file.
        e.preventDefault()
        setOver(false)
        const files = pick(e.dataTransfer)
        if (files.length) onFiles(files)
      },
    },
  }
}
