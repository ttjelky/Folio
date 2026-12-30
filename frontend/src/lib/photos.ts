import imgSunburst from '../assets/figma/card-sunburst-risograph.webp'
import imgTerrier from '../assets/figma/card-terrier-in-clouds.webp'
import imgTulips from '../assets/figma/card-moody-tulips.webp'
import { t, type Text } from './i18n'

export const PHOTO_GALLERY: { key: string; label: Text; src: string }[] = [
  { key: 'tulips', label: 'Tulips', src: imgTulips },
  { key: 'sunburst', label: 'Sunburst', src: imgSunburst },
  { key: 'terrier', label: 'Terrier', src: imgTerrier },
]

export function resolvePhotoSrc(imageUrl?: string): string {
  if (imageUrl && /^(data:|https?:|\/)/.test(imageUrl)) return imageUrl
  return (PHOTO_GALLERY.find((photo) => photo.key === imageUrl) ?? PHOTO_GALLERY[0]).src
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
export async function readPhoto(file: File): Promise<string> {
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
  return canvas.toDataURL('image/jpeg', 0.84)
}
