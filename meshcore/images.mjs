// Reuse the pinned image decoder already installed for the W8FY Swap Shop.
import { createRequire } from 'node:module'
import { Invalid, photoLimits } from './project.mjs'

const require = createRequire(new URL('../swap-shop/package.json', import.meta.url))
const sharp = require('sharp')
const formats = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

export async function prepareImage(id, original, type) {
  if (!original.length || original.length > photoLimits.bytes) throw new Invalid('Pictures must be between 1 byte and 5 MiB.')
  try {
    const image = sharp(original, { failOn: 'warning', limitInputPixels: 32_000_000 })
    const { format, pages } = await image.metadata()
    if (!Object.hasOwn(formats, format) || formats[format] !== type || (pages ?? 1) !== 1) throw new Error()
    // Re-encode both views. Sharp omits EXIF, GPS and other container metadata.
    const display = await image.rotate().resize(1800, 1800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer()
    const thumbnail = await sharp(display).resize(480, 360, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()
    return { id, original, display, thumbnail }
  } catch {
    throw new Invalid('Upload a valid, still JPEG, PNG or WebP picture of up to 32 megapixels.')
  }
}
