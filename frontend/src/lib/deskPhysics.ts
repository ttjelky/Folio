import Matter from 'matter-js'

const { Engine, Bodies, Body, Composite, Constraint, Events, Vertices, Query } = Matter
// Internal counters: resetting them makes a layout depend on its seed alone.
const Common = Matter.Common as unknown as { _nextId: number; _seed: number }

export interface DeskItemShape {
  src: string
  width: number
  height: number
  outline: Array<Array<[number, number]>>
  /**
   * Where the item floats beside the content when the screen has room for it. Items without a
   * spot, and all items on narrow screens, belong to the pile on the floor.
   */
  float?: FloatSpot
}

interface FloatSpot {
  side: 'left' | 'right'
  /** Position in the side gutter, 0–1 from the content outwards / from the top down. */
  x: number
  y: number
  /** Resting angle in radians. */
  tilt: number
}

interface Anchor {
  x: number
  y: number
  angle: number
}

/** Free space beside and above the pile. */
interface Room {
  width: number
  height: number
  top: number
  ceiling: number
  gutter: number
}

type Frame = Array<[x: number, y: number, angle: number]>

interface Thing {
  item: DeskItemShape
  body: Matter.Body
  /** Centre of mass inside the image, in px: the point the image rotates around. */
  centre: Matter.Vector
  scale: number
  /** Set for floating items: a soft spring holds them here instead of gravity. */
  anchor: Anchor | null
  el: HTMLImageElement | null
}

interface World {
  engine: Matter.Engine
  things: Thing[]
  floor: Matter.Body
  left: Matter.Body
  right: Matter.Body
  width: number
  height: number
  frames: Frame[] | null
}

interface Grab {
  link: Matter.Constraint
  to: Matter.Vector
  pointerId: number
}

const STEP = 1000 / 60
const SETTLE_STEPS = 480
const WALL = 600
const MAX_SPEED = 45
/** Size of the fallen objects relative to their size in deskItems.ts. */
const PILE_SCALE = 0.7
/** Height of a pile at scale 1. */
const PILE_HEIGHT = 205
/** Floating items need this much width at scale 1, and shrink to no less than MIN_FLOAT_SCALE. */
const FLOAT_WIDTH = 190
const MIN_FLOAT_SCALE = 0.6
const SPRING = 0.006 / STEP ** 2
const ANGLE_SPRING = 0.005 / STEP ** 2
const TRY_BUDGET_MS = 260

function createBody(item: DeskItemShape, scale: number, frictionAir: number): Matter.Body {
  const parts = item.outline.map((polygon) => {
    const vertices = polygon.map(([x, y]) => ({ x: x * scale, y: y * scale }))
    return Body.create({
      vertices: vertices as Matter.Vertex[],
      position: Vertices.centre(vertices as Matter.Vertex[]),
    })
  })
  const material = {
    friction: 0.35,
    frictionStatic: 0.6,
    frictionAir,
    restitution: 0.18,
    density: 0.001,
  }
  if (parts.length > 1) return Body.create({ parts, ...material })
  Body.set(parts[0], material)
  return parts[0]
}

function buildWorld(
  seed: number,
  room: Room,
  scale: number,
  pile: DeskItemShape[],
  floating: DeskItemShape[],
): World {
  const { width, height } = room
  Common._nextId = 0
  Common._seed = seed
  let state = seed * 7919 + 13
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647

  const engine = Engine.create({
    positionIterations: 14,
    velocityIterations: 10,
    constraintIterations: 4,
  })
  engine.gravity.y = 1.15

  const wallHeight = height + 8000
  const wallY = height - wallHeight / 2 + WALL
  const floor = Bodies.rectangle(width / 2, height + WALL / 2, width + WALL * 2, WALL, {
    isStatic: true,
    friction: 0.5,
  })
  const side = { isStatic: true, friction: 0.1 }
  const left = Bodies.rectangle(-WALL / 2, wallY, WALL, wallHeight, side)
  const right = Bodies.rectangle(width + WALL / 2, wallY, WALL, wallHeight, side)

  const totalWidth = pile.reduce((sum, item) => sum + item.width, 0)
  let run = 0
  const things = pile.map((item, index): Thing => {
    const body = createBody(item, scale, 0.008)
    const centre = { x: body.position.x, y: body.position.y }
    const half = (item.width * scale) / 2
    const x = ((run + item.width / 2) / totalWidth) * width + (random() - 0.5) * 60
    run += item.width
    Body.setPosition(body, {
      x: Math.min(width - half - 4, Math.max(half + 4, x)),
      y: -160 * scale - ((index * 5) % pile.length) * 105 * scale,
    })
    Body.setAngle(body, (random() - 0.5) * 0.7)
    Body.setAngularVelocity(body, (random() - 0.5) * 0.05)
    return { item, body, centre, scale, anchor: null, el: null }
  })

  const floatScale = getFloatScale(room)
  for (const item of floating) {
    const spot = item.float
    if (!spot) continue
    const body = createBody(item, floatScale, 0.045)
    const centre = { x: body.position.x, y: body.position.y }
    const fromContent = spot.x * room.gutter
    const anchor = {
      x: spot.side === 'left' ? room.gutter - fromContent : width - room.gutter + fromContent,
      y: room.top + spot.y * (room.ceiling - room.top),
      angle: spot.tilt,
    }
    Body.setPosition(body, { x: anchor.x, y: -160 - spot.y * 240 })
    Body.setAngle(body, -spot.tilt * 3)
    // Falling objects pass behind the floating ones, so they cannot land on top of them.
    body.collisionFilter.mask = 0
    things.push({ item, body, centre, scale: floatScale, anchor, el: null })
  }

  Events.on(engine, 'beforeUpdate', () => {
    const weight = engine.gravity.y * engine.gravity.scale
    for (const { body, anchor } of things) {
      if (!anchor) continue
      body.force.x -= body.mass * SPRING * (body.position.x - anchor.x)
      body.force.y -= body.mass * (SPRING * (body.position.y - anchor.y) + weight)
      body.torque -= body.inertia * ANGLE_SPRING * (body.angle - anchor.angle)
    }
  })

  Composite.add(engine.world, [floor, left, right, ...things.map((thing) => thing.body)])
  return { engine, things, floor, left, right, width, height, frames: null }
}

function getFloatScale(room: Room): number {
  return Math.min(0.85, (room.gutter - 24) / FLOAT_WIDTH, (room.ceiling - room.top) / 420)
}

/**
 * Every layout is simulated up front and its frames kept. The drop on screen replays them and the
 * settled world then carries on live, so what lands is exactly what was scored.
 */
function settle(world: World) {
  const frames: Frame[] = []
  for (let i = 0; i < SETTLE_STEPS; i++) {
    Engine.update(world.engine, STEP)
    frames.push(world.things.map(({ body }) => [body.position.x, body.position.y, body.angle]))
  }
  const end = frames[frames.length - 1]
  const atRest = (frame: Frame) =>
    frame.every(([x, y], i) => Math.abs(x - end[i][0]) + Math.abs(y - end[i][1]) < 0.4)
  while (frames.length > 1 && atRest(frames[frames.length - 1])) frames.pop()
  world.frames = frames
}

/** Lower is better: 0 is one unbroken chain of objects from the left screen edge to the right. */
function scoreLayout(world: World, ceiling: number): number {
  const bodies = world.things.filter((thing) => !thing.anchor).map((thing) => thing.body)
  const links = new Map<Matter.Body, Set<Matter.Body>>(
    [world.floor, world.left, world.right, ...bodies].map((body) => [body, new Set()]),
  )
  for (const pair of world.engine.pairs.list as Matter.Pair[]) {
    if (!pair.isActive) continue
    const a = pair.bodyA.parent
    const b = pair.bodyB.parent
    links.get(a)?.add(b)
    links.get(b)?.add(a)
  }

  const seen = new Set<Matter.Body>()
  let groups = 0
  for (const start of bodies) {
    if (seen.has(start)) continue
    groups++
    seen.add(start)
    const queue = [start]
    for (let body = queue.pop(); body; body = queue.pop()) {
      for (const next of links.get(body) ?? []) {
        if (next.isStatic || seen.has(next)) continue
        seen.add(next)
        queue.push(next)
      }
    }
  }

  const top = Math.min(...bodies.map((body) => body.bounds.min.y))
  return (
    (groups - 1) * 10 +
    (links.get(world.left)?.size ? 0 : 8) +
    (links.get(world.right)?.size ? 0 : 8) +
    Math.max(0, ceiling - top) / 40
  )
}

function findLayout(items: DeskItemShape[], room: Room): World | null {
  const { width, height, ceiling } = room
  const canFloat = getFloatScale(room) >= MIN_FLOAT_SCALE
  const floating = canFloat ? items.filter((item) => item.float) : []
  const pile = canFloat ? items.filter((item) => !item.float) : items

  // One size on every screen: a wider one gets more objects, only a low one makes them smaller.
  const scale = Math.max(0.42, Math.min(PILE_SCALE, (height - ceiling) / PILE_HEIGHT))

  let best: World | null = null
  let lowest = Infinity
  // A single row can jam with a gap in it; if no try closes the chain, add a few more things.
  for (const fill of [1.07, 1.2, 1.34]) {
    const list: DeskItemShape[] = []
    for (let sum = 0; sum * scale < fill * width && list.length < 60; ) {
      // Every other round takes the items in a different order, so the row has no visible pattern.
      const round = Math.floor(list.length / pile.length)
      const step = round % 2 === 0 ? 1 : 3
      const item = pile[(list.length * step) % pile.length]
      list.push(item)
      sum += item.width
    }
    const until = performance.now() + TRY_BUDGET_MS
    for (let seed = 1; seed <= 40 && lowest > 2; seed++) {
      if (best && performance.now() > until) break
      const world = buildWorld(seed, room, scale, list, floating)
      settle(world)
      const score = scoreLayout(world, ceiling)
      if (score < lowest) {
        lowest = score
        best = world
      }
    }
    if (lowest < 8) break
  }
  return best
}

/** The desk as it was left when another page opened. */
interface Kept {
  world: World
  width: number
  height: number
  gutter: number
  limit: number
  /** Nothing was moving any more. */
  still: boolean
}

// Both outlive the page: things fall once, after the app is loaded, and then just lie there.
let kept: Kept | null = null
let hasFallen = false

export function createDesk(
  stage: HTMLElement,
  content: HTMLElement,
  items: DeskItemShape[],
): { watch: (content: HTMLElement | null) => void; destroy: () => void } {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
  const abort = new AbortController()
  const { signal } = abort
  let above = content
  let world: World | null = null
  let grab: Grab | null = null
  let raf = 0
  let last = 0
  let pending = 0
  let quiet = 0
  let limit = 0
  /** There was no room for a pile; it is tried again when the content changes. */
  let blocked = false
  let timer = 0
  /** Space beside the content the world was laid out for. */
  let gutter = 0

  const draw = (current: World, frame?: Frame) => {
    current.things.forEach(({ body, centre, el }, i) => {
      if (!el) return
      const [x, y, angle] = frame ? frame[i] : [body.position.x, body.position.y, body.angle]
      el.style.transform = `translate(${x - centre.x}px, ${y - centre.y}px) rotate(${angle}rad)`
    })
  }

  // From here on floating and fallen objects can knock into each other.
  const land = (landed: World) => {
    landed.frames = null
    for (const { body, anchor } of landed.things) {
      if (anchor) body.collisionFilter.mask = 0xffffffff
    }
    draw(landed)
  }

  const play = (now: number) => {
    if (!world?.frames) return
    const index = Math.max(0, Math.floor((now - last) / STEP))
    if (index >= world.frames.length) {
      raf = 0
      land(world)
      return
    }
    draw(world, world.frames[index])
    raf = requestAnimationFrame(play)
  }

  // Keeps a hard throw from tunnelling through a wall or leaving the screen for good.
  const contain = ({ things, width, height }: World) => {
    for (const { body } of things) {
      const { x: vx, y: vy } = body.velocity
      const speed = Math.hypot(vx, vy)
      if (speed > MAX_SPEED) {
        Body.setVelocity(body, { x: (vx * MAX_SPEED) / speed, y: (vy * MAX_SPEED) / speed })
      }
      const { x, y } = body.position
      if (x < 0 || x > width || y > height || y < -height) {
        Body.setPosition(body, { x: Math.min(width - 120, Math.max(120, x)), y: -80 })
        Body.setVelocity(body, { x: 0, y: 0 })
      }
    }
  }

  const tick = (now: number) => {
    if (!world) return
    pending = Math.min(pending + (now - last), 100)
    last = now
    while (pending >= STEP) {
      if (grab) grab.link.pointA = grab.to
      contain(world)
      Engine.update(world.engine, STEP)
      pending -= STEP
      const moving = world.things.some(
        ({ body }) => body.speed > 0.06 || body.angularSpeed > 0.0008,
      )
      quiet = moving || grab ? 0 : quiet + 1
    }
    draw(world)
    raf = quiet > 90 ? 0 : requestAnimationFrame(tick)
  }

  const wake = () => {
    quiet = 0
    if (raf) return
    last = performance.now()
    pending = 0
    raf = requestAnimationFrame(tick)
  }

  const show = (next: World) => {
    world = next
    stage.replaceChildren(
      ...next.things.map((thing) => {
        const el = new Image()
        el.src = thing.item.src
        el.alt = ''
        el.draggable = false
        el.className = thing.anchor ? 'desk-item desk-item--floating' : 'desk-item'
        el.style.width = `${thing.item.width * thing.scale}px`
        el.style.height = `${thing.item.height * thing.scale}px`
        el.style.transformOrigin = `${thing.centre.x}px ${thing.centre.y}px`
        thing.el = el
        return el
      }),
    )
  }

  /** Puts everything back where it was, if the page still looks the same. */
  const restore = (): boolean => {
    const before = kept
    kept = null
    const room = above.getBoundingClientRect()
    if (
      !before ||
      before.width !== window.innerWidth ||
      before.height !== window.innerHeight ||
      Math.abs(before.gutter - room.left) > 2 ||
      room.bottom > before.limit
    ) {
      return false
    }
    limit = before.limit
    gutter = before.gutter
    show(before.world)
    draw(before.world)
    // Things that lay still stay exactly there; the physics would creep them on by a hair.
    if (!before.still) wake()
    return true
  }

  const start = () => {
    cancelAnimationFrame(raf)
    raf = 0
    quiet = 0
    grab = null
    stage.classList.remove('is-grabbing')
    const room = above.getBoundingClientRect()
    const ceiling = room.bottom + 10
    const next = findLayout(items, {
      width: window.innerWidth,
      height: window.innerHeight,
      top: 84,
      ceiling,
      gutter: room.left,
    })
    blocked = !next
    if (!next) return
    gutter = room.left
    const pile = next.things.filter((thing) => !thing.anchor)
    limit = Math.max(ceiling + 6, Math.min(...pile.map(({ body }) => body.bounds.min.y)) + 20)
    show(next)
    if (!hasFallen && !calm.matches) {
      hasFallen = true
      draw(next, next.frames?.[0])
      last = performance.now()
      raf = requestAnimationFrame(play)
    } else {
      hasFallen = true
      land(next)
      if (!calm.matches) stage.animate([{ opacity: 0 }, { opacity: 1 }], 260)
    }
  }

  const restartSoon = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(start, 150)
  }

  stage.addEventListener(
    'pointerdown',
    (e) => {
      if (!world || world.frames || grab) return
      const at = { x: e.clientX, y: e.clientY }
      const body = Query.point(
        world.things.map((thing) => thing.body),
        at,
      ).pop()
      if (!body) return
      e.preventDefault()
      stage.setPointerCapture(e.pointerId)
      const link = Constraint.create({
        pointA: at,
        bodyB: body,
        pointB: { x: at.x - body.position.x, y: at.y - body.position.y },
        length: 0,
        stiffness: 0.12,
        damping: 0.08,
      })
      Composite.add(world.engine.world, link)
      grab = { link, to: at, pointerId: e.pointerId }
      stage.classList.add('is-grabbing')
      wake()
    },
    { signal },
  )
  stage.addEventListener(
    'pointermove',
    (e) => {
      if (grab?.pointerId !== e.pointerId) return
      grab.to = {
        x: Math.min(window.innerWidth, Math.max(0, e.clientX)),
        y: Math.min(window.innerHeight, Math.max(0, e.clientY)),
      }
    },
    { signal },
  )
  const drop = (e: PointerEvent) => {
    if (!world || grab?.pointerId !== e.pointerId) return
    Composite.remove(world.engine.world, grab.link)
    grab = null
    stage.classList.remove('is-grabbing')
    wake()
  }
  stage.addEventListener('pointerup', drop, { signal })
  stage.addEventListener('pointercancel', drop, { signal })
  window.addEventListener('resize', restartSoon, { signal })

  // When the content above grows into the pile, lay everything out again at a size that fits.
  const observer = new ResizeObserver(() => {
    if (blocked || (world && above.getBoundingClientRect().bottom > limit)) restartSoon()
  })
  observer.observe(above)

  if (!restore()) {
    void document.fonts.ready.then(() => {
      // Finding a layout blocks the main thread for a moment, so let the nav pill finish sliding.
      if (!signal.aborted) timer = window.setTimeout(start, 450)
    })
  }

  return {
    /** Follows other content; the pile moves only if that is in the way. Null leaves it alone. */
    watch(next) {
      observer.disconnect()
      if (!next) return
      above = next
      observer.observe(above)
    },
    destroy() {
      abort.abort()
      observer.disconnect()
      window.clearTimeout(timer)
      cancelAnimationFrame(raf)
      const still = raf === 0
      if (world) {
        if (grab) Composite.remove(world.engine.world, grab.link)
        // Left in the middle of the fall: it goes on to the end unseen.
        if (world.frames) land(world)
        const { width, height } = world
        kept = { world, width, height, gutter, limit, still }
      }
      stage.replaceChildren()
      world = null
    },
  }
}
