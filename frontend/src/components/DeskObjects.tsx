import { useEffect, useRef, type RefObject } from 'react'

import { createDesk } from '../lib/deskPhysics'
import { DESK_ITEMS } from './deskItems'

interface DeskObjectsProps {
  /** Content the objects must stay below. */
  aboveRef: RefObject<HTMLElement | null>
  /** Which content that is now. */
  contentKey: string
  /** Laying out a new pile takes the main thread for a moment, so it waits for the animation. */
  held: boolean
}

/** Photo objects: some float beside the content, the rest pile up on the floor. All can be thrown. */
export default function DeskObjects({ aboveRef, contentKey, held }: DeskObjectsProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const deskRef = useRef<ReturnType<typeof createDesk> | null>(null)

  useEffect(() => {
    const stage = stageRef.current
    const above = aboveRef.current
    if (!stage || !above) return
    const desk = createDesk(stage, above, DESK_ITEMS)
    deskRef.current = desk
    return () => {
      deskRef.current = null
      desk.destroy()
    }
  }, [aboveRef])

  useEffect(() => {
    deskRef.current?.watch(held ? null : aboveRef.current)
  }, [aboveRef, contentKey, held])

  return <div ref={stageRef} className="desk-stage" aria-hidden="true" />
}
