'use server'

import { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { getAdminUser } from '@/lib/auth-admin'
import { revalidatePath } from 'next/cache'

const databaseUrl = process.env.DATABASE_URL

if (!databaseUrl) {
  throw new Error('DATABASE_URL fehlt.')
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
})

const ALLOWED_PAGES = [
  'home',
  'team',
  'referenzen',
  'news',
] as const

type Page = (typeof ALLOWED_PAGES)[number]

const MAX_FILE_SIZE = 4 * 1024 * 1024

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isValidPage(page: string): page is Page {
  return ALLOWED_PAGES.includes(page as Page)
}

function getNeonImageId(
  imageUrl: string | null
): string | null {
  if (!imageUrl) return null

  const match = imageUrl.match(
    /^\/api\/media\/([0-9a-f-]{36})$/i
  )

  if (!match || !UUID_PATTERN.test(match[1])) {
    return null
  }

  return match[1]
}

function validImageSignature(
  buffer: Buffer,
  mimeType: string
): boolean {
  if (mimeType === 'image/jpeg') {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    )
  }

  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
      )
    )
  }

  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    )
  }

  if (mimeType === 'image/avif') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 4, 8) === 'ftyp' &&
      ['avif', 'avis'].includes(
        buffer.toString('ascii', 8, 12)
      )
    )
  }

  return false
}

async function requireAdmin() {
  return await getAdminUser()
}

function refreshMediaPages() {
  revalidatePath('/')
  revalidatePath('/team')
  revalidatePath('/referenzen')
  revalidatePath('/news')
  revalidatePath('/admin')
  revalidatePath('/admin/media')
  revalidatePath('/admin/website-inhalte')
}

async function removeUnusedImage(
  client: import('pg').PoolClient,
  imageUrl: string | null
) {
  const imageId = getNeonImageId(imageUrl)

  if (!imageId) return

  await client.query(
    `DELETE FROM public.media_files
     WHERE id = $1
     AND NOT EXISTS (
       SELECT 1 FROM public.page_media
       WHERE public_url = $2
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.reference_images
       WHERE image_url = $2
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.news
       WHERE image_url = $2
     )`,
    [imageId, imageUrl]
  )
}

/* =========================================================
 HERO-BILD HOCHLADEN ODER ERSETZEN
 ========================================================= */

export async function uploadPageMedia(formData: FormData) {
  const user = await requireAdmin()

  if (!user) {
    return {
      success: false,
      error: 'Keine Adminberechtigung. Bitte erneut anmelden.',
    }
  }

  const pageValue = formData.get('page')
  const file = formData.get('file')

  const altText = String(
    formData.get('alt_text') || ''
  ).trim()

  const opacityValue = Number(
    formData.get('opacity') ?? 0.18
  )

  if (
    typeof pageValue !== 'string' ||
    !isValidPage(pageValue)
  ) {
    return {
      success: false,
      error: 'Ungültige Seite.',
    }
  }

  if (!(file instanceof File) || file.size === 0) {
    return {
      success: false,
      error: 'Kein gültiges Bild ausgewählt.',
    }
  }

  if (!MIME_EXTENSIONS[file.type]) {
    return {
      success: false,
      error: 'Nur JPG, PNG, WebP oder AVIF sind erlaubt.',
    }
  }

  if (file.size > MAX_FILE_SIZE) {
    return {
      success: false,
      error: 'Das Bild darf maximal 4 MB gross sein.',
    }
  }

  const buffer = Buffer.from(
    await file.arrayBuffer()
  )

  if (!validImageSignature(buffer, file.type)) {
    return {
      success: false,
      error: 'Die Bilddatei ist ungültig.',
    }
  }

  const opacity = Math.min(
    1,
    Math.max(
      0,
      Number.isFinite(opacityValue)
        ? opacityValue
        : 0.18
    )
  )

  const imageId = randomUUID()

  const filename =
    imageId + MIME_EXTENSIONS[file.type]

  const publicUrl = `/api/media/${imageId}`

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Vorhandenes Bild sperren und laden.
    const oldResult = await client.query(
      `SELECT id, public_url
       FROM public.page_media
       WHERE page = $1
       AND media_type = 'hero'
       FOR UPDATE`,
      [pageValue]
    )

    const oldMedia = oldResult.rows[0] ?? null

    // Neues Bild direkt in Neon speichern.
    await client.query(
      `INSERT INTO public.media_files
       (
         id,
         filename,
         mime_type,
         file_size,
         data
       )
       VALUES ($1, $2, $3, $4, $5)`,
      [
        imageId,
        filename,
        file.type,
        buffer.length,
        buffer,
      ]
    )

    // Bildinformationen speichern.
    await client.query(
      `INSERT INTO public.page_media
       (
         page,
         media_type,
         storage_path,
         public_url,
         alt_text,
         opacity,
         visible,
         updated_at
       )
       VALUES
       (
         $1,
         'hero',
         $2,
         $3,
         $4,
         $5,
         TRUE,
         NOW()
       )
       ON CONFLICT (page, media_type)
       DO UPDATE SET
         storage_path = EXCLUDED.storage_path,
         public_url = EXCLUDED.public_url,
         alt_text = EXCLUDED.alt_text,
         opacity = EXCLUDED.opacity,
         visible = TRUE,
         updated_at = NOW()`,
      [
        pageValue,
        imageId,
        publicUrl,
        altText || null,
        opacity,
      ]
    )

    // Altes Bild nur entfernen, wenn es
    // nirgendwo sonst verwendet wird.
    if (
      oldMedia?.public_url &&
      oldMedia.public_url !== publicUrl
    ) {
      await removeUnusedImage(
        client,
        oldMedia.public_url
      )
    }

    await client.query('COMMIT')

  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})

    console.error(
      'NEON PAGE MEDIA UPLOAD ERROR:',
      error
    )

    return {
      success: false,
      error: 'Das Bild konnte nicht gespeichert werden.',
    }

  } finally {
    client.release()
  }

  refreshMediaPages()

  return {
    success: true,
    url: publicUrl,
  }
}

/* =========================================================
 TRANSPARENZ UND ALT-TEXT SPEICHERN
 ========================================================= */

export async function updatePageMediaSettings(
  formData: FormData
) {
  const user = await requireAdmin()

  if (!user) {
    return {
      success: false,
      error: 'Keine Adminberechtigung. Bitte erneut anmelden.',
    }
  }

  const pageValue = formData.get('page')

  const altText = String(
    formData.get('alt_text') || ''
  ).trim()

  const opacityValue = Number(
    formData.get('opacity')
  )

  if (
    typeof pageValue !== 'string' ||
    !isValidPage(pageValue)
  ) {
    return {
      success: false,
      error: 'Ungültige Seite.',
    }
  }

  const opacity = Math.min(
    1,
    Math.max(
      0,
      Number.isFinite(opacityValue)
        ? opacityValue
        : 0.18
    )
  )

  try {
    const result = await pool.query(
      `UPDATE public.page_media
       SET
         alt_text = $1,
         opacity = $2,
         updated_at = NOW()
       WHERE page = $3
       AND media_type = 'hero'
       RETURNING id`,
      [
        altText || null,
        opacity,
        pageValue,
      ]
    )

    if (result.rowCount === 0) {
      return {
        success: false,
        error: 'Für diese Seite wurde kein Hero-Bild gefunden.',
      }
    }

  } catch (error) {
    console.error(
      'NEON UPDATE PAGE MEDIA ERROR:',
      error
    )

    return {
      success: false,
      error: 'Die Einstellungen konnten nicht gespeichert werden.',
    }
  }

  refreshMediaPages()

  return {
    success: true,
  }
}

/* =========================================================
 HERO-BILD LÖSCHEN
 ========================================================= */

export async function deletePageMedia(
  formData: FormData
) {
  const user = await requireAdmin()

  if (!user) {
    return {
      success: false,
      error: 'Keine Adminberechtigung. Bitte erneut anmelden.',
    }
  }

  const pageValue = formData.get('page')

  if (
    typeof pageValue !== 'string' ||
    !isValidPage(pageValue)
  ) {
    return {
      success: false,
      error: 'Ungültige Seite.',
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const result = await client.query(
      `DELETE FROM public.page_media
       WHERE page = $1
       AND media_type = 'hero'
       RETURNING id, public_url`,
      [pageValue]
    )

    if (result.rowCount === 0) {
      await client.query('ROLLBACK')

      return {
        success: false,
        error: 'Für diese Seite existiert kein Hero-Bild.',
      }
    }

    const deletedMedia = result.rows[0]

    // Bilddatei nur entfernen, wenn sie
    // nicht von anderen Einträgen verwendet wird.
    await removeUnusedImage(
      client,
      deletedMedia.public_url
    )

    await client.query('COMMIT')

  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})

    console.error(
      'NEON DELETE PAGE MEDIA ERROR:',
      error
    )

    return {
      success: false,
      error: 'Das Bild konnte nicht gelöscht werden.',
    }

  } finally {
    client.release()
  }

  refreshMediaPages()

  return {
    success: true,
  }
}
