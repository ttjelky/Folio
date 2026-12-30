import { useRef, useState, type MouseEvent } from 'react'

import { opensElsewhere } from '../lib/links'
import { PhotoViewer, type ViewedPhoto } from './PhotoViewer'

/**
 * Photos of one text that open on the page. `print(i)` is for the `<a>` around the i-th `img`;
 * `viewer` has to be drawn somewhere.
 */
export function usePhotoViewer(photos: string[], title: string) {
  const prints = useRef(new Map<number, HTMLElement>())
  const [opened, setOpened] = useState<{ photos: ViewedPhoto[]; start: number } | null>(null)

  const open = async (e: MouseEvent, start: number) => {
    // With a key held the link still opens a tab.
    if (opensElsewhere(e)) return
    e.preventDefault()
    try {
      await prints.current.get(start)!.querySelector('img')!.decode()
    } catch {
      return
    }
    setOpened({ start, photos: photos.map((src, i) => ({ src, print: prints.current.get(i)! })) })
  }

  return {
    print: (index: number) => ({
      ref: (node: HTMLElement | null) => {
        if (node) prints.current.set(index, node)
        else prints.current.delete(index)
      },
      href: photos[index],
      target: '_blank',
      rel: 'noreferrer',
      'aria-haspopup': 'dialog' as const,
      onClick: (e: MouseEvent) => void open(e, index),
    }),
    viewer: opened && <PhotoViewer {...opened} title={title} onClosed={() => setOpened(null)} />,
  }
}
