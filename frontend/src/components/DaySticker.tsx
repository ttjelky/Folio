import bananas from '../assets/desk/bananas.webp'
import camera from '../assets/desk/camera.webp'
import cursor from '../assets/desk/cursor.svg'
import eraser from '../assets/desk/eraser.webp'
import mug from '../assets/desk/mug.webp'
import synth from '../assets/desk/synth.webp'
import { type DailyLog } from '../lib/folioApi'
import { dayLong } from '../lib/score'

const STICKERS: Record<string, string> = {
  'pixel-cursor': cursor,
  'clay-pink-eraser': eraser,
  'ceramic-matcha-mug': mug,
  'retro-camera': camera,
  'mini-desk-synth': synth,
  'banana-bunch': bananas,
}

/** Lies on a day that beat the one before it: the thing of the pillar that gave the most points. */
export function DaySticker({ log }: { log: DailyLog }) {
  if (!log.sticker || !log.comparison) return null
  const words = dayLong(log.comparison, log.date)
  return <img className="day-sticker" src={STICKERS[log.sticker] ?? cursor} alt={words} title={words} />
}
