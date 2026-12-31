/**
 * How the sheet of kept notes moves (components/DayNotes.tsx): a kept text flies out of the field and
 * lands as its row, the other rows glide to their new places, and the last note takes the sheet back
 * under the bar with it. React has already changed the page when this runs; copies stand in for what
 * is gone and remove themselves.
 */

/** The part of the sheet under the bar: `--tuck` in index.css. */
export const TUCK = 28

const GLIDE = { duration: 360, easing: 'cubic-bezier(0.3, 0.9, 0.3, 1)' }
const FLIGHT = 480

/** The text in the field at the moment it was asked to be kept. */
export interface Takeoff {
  text: string
  box: DOMRect
  look: Record<string, string>
}

interface Row {
  node: HTMLElement
  /** From the top of the sheet. */
  top: number
  height: number
}

/** The sheet as it was after the last change. */
export interface SheetState {
  sheet: HTMLElement | null
  bar: Element | null
  room: number
  /** Where the column starts in the window; it slides when the bar stops being big. */
  top: number
  rows: Map<string, Row>
  /** All the notes, also the folded ones. */
  ids: string
  brief: boolean
  busy: boolean
}

const isCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function readLook(node: Element): Record<string, string> {
  const { font, letterSpacing, color } = getComputedStyle(node)
  return { font, letterSpacing, color }
}

export function takeOff(field: HTMLTextAreaElement | null | undefined): Takeoff | null {
  const text = field?.value.trim()
  if (!field || !text) return null
  return { text, box: field.getBoundingClientRect(), look: readLook(field) }
}

function playAndRemove(node: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
  const gone = () => node.remove()
  node.animate(frames, { fill: 'forwards', ...timing }).finished.then(gone, gone)
}

function readRows(sheet: HTMLElement): Map<string, Row> {
  const { top } = sheet.getBoundingClientRect()
  return new Map(
    [...sheet.querySelectorAll<HTMLElement>('li[data-note]')].map((node) => {
      const box = node.getBoundingClientRect()
      return [node.dataset.note!, { node, top: box.top - top, height: box.height }]
    }),
  )
}

/** Plays from the state before to what the page shows now, and returns that for the next time. */
export function moveSheet(
  sheet: HTMLElement | null,
  before: SheetState | null,
  now: { ids: string; brief: boolean; busy: boolean },
  takeoff: Takeoff | null,
): SheetState {
  // What is still moving goes on from where it is.
  const margin = () => (sheet ? parseFloat(getComputedStyle(sheet).marginBottom) : 0)
  const moving = sheet?.getAnimations().find((animation) => animation.id === 'sheet')
  const roomNow = moving && sheet ? sheet.offsetHeight + margin() : null
  const shifts = new Map<string, number>()
  for (const row of sheet?.querySelectorAll<HTMLElement>('li[data-note]') ?? []) {
    const shift = parseFloat(getComputedStyle(row).translate.split(' ')[1] ?? '0')
    if (shift) shifts.set(row.dataset.note!, shift)
    for (const part of [row, ...row.children]) {
      for (const animation of part.getAnimations()) if (animation.id === 'row') animation.cancel()
    }
  }
  moving?.cancel()

  const state: SheetState = {
    sheet,
    bar: sheet?.nextElementSibling ?? null,
    room: sheet?.offsetHeight ?? TUCK,
    top: sheet?.parentElement?.getBoundingClientRect().top ?? before?.top ?? 0,
    rows: sheet ? readRows(sheet) : new Map(),
    ...now,
  }
  // On opening the page it is simply there, and a bar that gets big has a motion of its own.
  if (!before || (now.brief && !before.brief) || isCalm()) return state

  if (!sheet) {
    // Sent notes have already faded away (lib/dumpIsland.ts); a removed one closes the sheet.
    if (before.sheet && !before.busy && !now.busy) tuckAway(before)
    return state
  }

  const newest = [...state.rows.keys()].at(-1)
  for (const [id, row] of state.rows) {
    const old = before.rows.get(id)
    if (old) {
      const way = old.top + (shifts.get(id) ?? 0) - row.top
      if (Math.abs(way) >= 1) {
        row.node.animate([{ translate: `0 ${way}px` }, { translate: '0 0' }], { id: 'row', ...GLIDE })
      }
    } else if (id === newest && takeoff && row.node.querySelector('span')?.textContent === takeoff.text) {
      land(sheet, row.node, takeoff, before.brief && !now.brief ? before.top - state.top : 0)
    } else {
      row.node.animate([{ opacity: 0 }, { opacity: 1 }], {
        id: 'row',
        duration: 260,
        delay: 80,
        fill: 'backwards',
        easing: 'ease-out',
      })
    }
  }
  // After the flight, which looks for the place where the row will be.
  const isDocked = state.bar?.classList.contains('is-docked')
  const rest = margin()
  const from = roomNow === null ? before.room : roomNow - rest
  if (Math.abs(from - state.room) >= 1) {
    // Longer: the bar slides down and uncovers the lines. Shorter: the sheet goes under the bar.
    const frames =
      from >= state.room
        ? [{ height: `${from}px` }, { height: `${state.room}px` }]
        : isDocked
          ? [
              // The bar stays where it is above the keyboard, and the sheet comes up from behind it.
              { translate: `0 calc(-100% + ${state.room - from}px)`, clipPath: `inset(0 0 ${state.room - from}px)` },
              { translate: '0 -100%', clipPath: 'inset(0 0 0px)' },
            ]
          : [
              // Cut as well: a long sheet would look out below the bar.
              { marginBottom: `${rest - (state.room - from)}px`, clipPath: `inset(0 0 ${state.room - from}px)` },
              { marginBottom: `${rest}px`, clipPath: 'inset(0 0 0px)' },
            ]
    sheet.animate(frames, { id: 'sheet', ...GLIDE })
  }
  for (const [id, row] of before.rows) if (!state.rows.has(id)) melt(sheet, row)
  return state
}

/** The text flies from the field to its row and changes from typed to printed on the way. */
function land(sheet: HTMLElement, row: HTMLElement, { text, box, look }: Takeoff, slide: number) {
  const column = sheet.parentElement
  if (!column) return
  const place = row.querySelector('span')!
  const goal = place.getBoundingClientRect()
  const corner = column.getBoundingClientRect()
  const flyer = document.createElement('div')
  flyer.className = 'note-flyer'
  flyer.setAttribute('aria-hidden', 'true')
  Object.assign(flyer.style, { left: `${goal.left - corner.left}px`, top: `${goal.top - corner.top}px` })
  const layer = (width: number, style: Record<string, string>) => {
    const node = document.createElement('div')
    node.textContent = text
    Object.assign(node.style, style, { width: `${width}px` })
    flyer.append(node)
    return node
  }
  const typed = layer(box.width, look)
  const printed = layer(goal.width, readLook(place))
  // First, because the last one is taken for what follows the bar.
  column.prepend(flyer)

  const part = { duration: FLIGHT, fill: 'both' } as const
  typed.animate([{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], part)
  printed.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1, offset: 0.7 }, { opacity: 1 }], part)
  playAndRemove(
    flyer,
    [{ translate: `${box.left - goal.left}px ${box.top - goal.top - slide}px` }, { translate: '0 0' }],
    // Barely past its place and back: it has some weight.
    { duration: FLIGHT, easing: 'cubic-bezier(0.34, 1.2, 0.5, 1)' },
  )

  // The hint of the empty field waits until the text has left it.
  const field = column.querySelector('textarea')
  if (field && !field.value) {
    field.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 170, fill: 'backwards' })
  }
  place.animate([{ opacity: 0 }, { opacity: 0 }], { id: 'row', duration: FLIGHT })
  for (const node of row.querySelectorAll('time, .day-notes__remove')) {
    node.animate([{ opacity: 0 }, { opacity: 1 }], {
      id: 'row',
      duration: 200,
      delay: FLIGHT - 160,
      fill: 'backwards',
    })
  }
}

/** A row that is gone fades where it was, while the others close up. */
function melt(sheet: HTMLElement, row: Row) {
  const list = document.createElement('ul')
  list.className = 'day-notes__gone'
  list.setAttribute('aria-hidden', 'true')
  list.inert = true
  list.style.top = `${row.top}px`
  const copy = row.node.cloneNode(true) as HTMLElement
  delete copy.dataset.note
  list.append(copy)
  sheet.append(list)
  playAndRemove(list, [{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-out' })
}

/** The empty sheet goes under the bar, which slides up over it. */
function tuckAway({ sheet, bar, room }: SheetState) {
  if (!sheet || !bar?.parentElement) return
  const copy = sheet.cloneNode(true) as HTMLElement
  copy.setAttribute('aria-hidden', 'true')
  copy.inert = true
  for (const row of copy.querySelectorAll<HTMLElement>('li')) delete row.dataset.note
  bar.before(copy)
  const { paddingTop, paddingBottom } = getComputedStyle(copy)
  copy.querySelector('ul:not(.day-notes__gone)')?.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 180,
    fill: 'forwards',
  })
  playAndRemove(
    copy,
    [
      { height: `${room}px`, paddingTop, paddingBottom },
      { height: `${TUCK}px`, paddingTop: '0px', paddingBottom: '0px' },
    ],
    GLIDE,
  )
}
