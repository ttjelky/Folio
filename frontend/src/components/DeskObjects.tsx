import { useEffect, useRef, type RefObject } from 'react'

import { createDesk } from '../lib/deskPhysics'
import { DESK_ITEMS } from './deskItems'

interface DeskObjectsProps {
  /** Content the objects must stay below. */
  aboveRef: RefObject<HTMLElement | null>
}

/** Photo objects: some float beside the content, the rest pile up on the floor. All can be thrown. */
export default function DeskObjects({ aboveRef }: DeskObjectsProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const stage = stageRef.current
    const above = aboveRef.current
    if (!stage || !above) return
    const desk = createDesk(stage, above, DESK_ITEMS)
    return () => desk.destroy()
  }, [aboveRef])

  return <div ref={stageRef} className="desk-stage" aria-hidden="true" />
}
