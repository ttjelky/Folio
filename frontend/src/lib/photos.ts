import imgSunburst from '../assets/figma/card-sunburst-risograph.webp'
import imgTerrier from '../assets/figma/card-terrier-in-clouds.webp'
import imgTulips from '../assets/figma/card-moody-tulips.webp'
import { t } from './i18n'

/** Entries name these pictures of Folio by a word instead of an address. */
const PICTURES: Record<string, string> = { tulips: imgTulips, sunburst: imgSunburst, terrier: imgTerrier }

export function resolvePhotoSrc(imageUrl?: string): string {
  if (imageUrl && /^(data:|https?:|\/)/.test(imageUrl)) return imageUrl
  return PICTURES[imageUrl ?? ''] ?? imgTulips
}

/** The pictures among what is dropped or pasted. */
export function imagesOf(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))
}

/** Text copied from an office app brings its picture along; the text is what was meant. */
export function pastedImages(data: DataTransfer): File[] {
  return data.types.includes('text/plain') ? [] : imagesOf(data)
}

const MAX_SIDE = 1600

/** Shrinks a picked photo so that an article with several of them still fits in one request. */
async function drawSmaller(file: File): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(t('This file could not be read as a photo. Try a JPG or PNG.'))
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error(t('This browser could not process the photo.'))
  // JPEG has no transparency: without this, transparent areas would turn black.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

export async function readPhoto(file: File): Promise<string> {
  return (await drawSmaller(file)).toDataURL('image/jpeg', 0.84)
}

/** The same small JPEG as a file, or null when the browser cannot read this kind of picture. */
export async function shrinkPhoto(file: File): Promise<File | null> {
  try {
    const canvas = await drawSmaller(file)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.84))
    return blob && new File([blob], `${file.name.replace(/\.[^.]*$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' })
  } catch {
    return null
  }
}
