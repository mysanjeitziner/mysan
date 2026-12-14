'use server'

import { revalidatePath } from 'next/cache'
import { sql } from '@/lib/neon'
import { getAdminUser } from '@/lib/auth-admin'

import {
  uploadPageMedia,
  deletePageMedia,
} from '@/app/admin/media/actions'

const ALLOWED_PAGES = [
  'home',
  'team',
  'referenzen',
  'news',
] as const

type PageName = (typeof ALLOWED_PAGES)[number]

function getPage(formData: FormData): PageName {
  const page = String(formData.get('page') || '')

  if (!ALLOWED_PAGES.includes(page as PageName)) {
    throw new Error('Ungültige Seite.')
  }

  return page as PageName
}

async function requireAdmin() {
  const user = await getAdminUser()

  if (!user) {
    throw new Error(
      'Nicht angemeldet oder keine Administratorrechte.'
    )
  }

  return user
}

function revalidateHeroPaths() {
  revalidatePath('/')
  revalidatePath('/team')
  revalidatePath('/referenzen')
  revalidatePath('/news')
  revalidatePath('/admin/content')
  revalidatePath('/admin/media')
  revalidatePath('/admin/website-inhalte')
}

/* =========================================================
 HERO-BILD HOCHLADEN ODER ERSETZEN
 ========================================================= */

export async function saveHeroImage(formData: FormData) {
  await requireAdmin()
  getPage(formData)

  const result = await uploadPageMedia(formData)

  if (!result.success) {
    throw new Error(
      result.error || 'Das Bild konnte nicht gespeichert werden.'
    )
  }

  revalidateHeroPaths()

  return {
    success: true,
    url: result.url,
  }
}

/* =========================================================
 HERO-BILD LÖSCHEN
 ========================================================= */

export async function deleteHeroImage(formData: FormData) {
  await requireAdmin()
  getPage(formData)

  const result = await deletePageMedia(formData)

  if (!result.success) {
    throw new Error(
      result.error || 'Das Bild konnte nicht gelöscht werden.'
    )
  }

  revalidateHeroPaths()

  return {
    success: true,
  }
}

/* =========================================================
 TRANSPARENZ UND SICHTBARKEIT SPEICHERN
 ========================================================= */

export async function updateHeroSettings(formData: FormData) {
  await requireAdmin()

  const page = getPage(formData)

  const opacityValue = formData.get('opacity')
  const opacity = Number(opacityValue)

  const visibleValue = String(
    formData.get('visible') ?? ''
  )

  if (
    opacityValue === null ||
    String(opacityValue).trim() === '' ||
    !Number.isFinite(opacity) ||
    opacity < 0 ||
    opacity > 1
  ) {
    throw new Error('Ungültige Bildtransparenz.')
  }

  if (
    visibleValue !== 'true' &&
    visibleValue !== 'false'
  ) {
    throw new Error('Ungültige Sichtbarkeit.')
  }

  const visible = visibleValue === 'true'

  const rows = await sql`
    UPDATE public.page_media
    SET
      opacity = ${opacity},
      visible = ${visible},
      updated_at = NOW()
    WHERE page = ${page}
    AND media_type = 'hero'
    RETURNING id
  `

  if (rows.length === 0) {
    throw new Error(
      'Für diese Seite wurde kein Hero-Bild gefunden.'
    )
  }

  revalidateHeroPaths()

  return {
    success: true,
  }
}
