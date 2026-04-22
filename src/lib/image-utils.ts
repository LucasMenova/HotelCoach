/**
 * Client-side image preparation for OCR upload.
 *
 * Strategy:
 * 1. Try Image() + canvas (JPEG/PNG/WebP/GIF + HEIC on Safari)
 * 2. Try createImageBitmap + canvas (some browsers with system codecs)
 * 3. If all fail, return null — caller should use FormData binary upload
 *    for server-side sharp conversion instead.
 */

function compressViaImage(dataUrl: string, maxWidth: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        let { width, height } = img
        if (width > maxWidth) { height = (maxWidth / width) * height; width = maxWidth }
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) { reject(new Error('no_canvas')); return }
        ctx.drawImage(img, 0, 0, width, height)
        resolve(canvas.toDataURL('image/jpeg', quality))
      } catch (e) { reject(e) }
    }
    img.onerror = () => reject(new Error('image_load_failed'))
    img.src = dataUrl
  })
}

async function compressViaBitmap(file: File, maxWidth: number, quality: number): Promise<string> {
  const bitmap = await createImageBitmap(file)
  let { width, height } = bitmap
  if (width > maxWidth) { height = (maxWidth / width) * height; width = maxWidth }
  width = Math.round(width)
  height = Math.round(height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('no_canvas')
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', quality)
}

/**
 * Tries to compress image client-side. Returns compressed data URL or null.
 * When null, caller should use uploadRawFile() for server-side conversion.
 */
export async function tryCompressImage(
  dataUrl: string,
  options: { maxWidth?: number; quality?: number; file?: File } = {},
): Promise<string | null> {
  const { maxWidth = 1600, quality = 0.8, file } = options

  try {
    return await compressViaImage(dataUrl, maxWidth, quality)
  } catch { /* format not supported by Image() */ }

  if (file && typeof createImageBitmap !== 'undefined') {
    try {
      return await compressViaBitmap(file, maxWidth, quality)
    } catch { /* also failed */ }
  }

  return null
}

/**
 * Uploads a raw file via FormData for server-side conversion via sharp.
 * Used when client-side compression fails (e.g. HEIC on Chrome).
 */
export async function uploadRawFile(
  file: File,
  type: 'invoice' | 'card',
): Promise<{ result: unknown; usage: unknown }> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('type', type)

  const res = await fetch('/api/ocr', {
    method: 'POST',
    body: formData,
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({
      error: res.status === 413
        ? 'Arquivo muito grande (máx ~4MB). Use a câmera do app ou compartilhe como JPEG.'
        : `Erro ${res.status}`,
    }))
    throw new Error(err.error || `HTTP ${res.status}`)
  }

  return res.json()
}

export function parseDataUrl(dataUrl: string): { base64: string; mediaType: string } {
  const base64 = dataUrl.split(',')[1] || ''
  const match = dataUrl.match(/data:([^;]+);/)
  const mediaType = match?.[1] || 'image/jpeg'
  return { base64, mediaType }
}
