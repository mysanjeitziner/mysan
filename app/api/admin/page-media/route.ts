import { NextResponse } from "next/server";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { getAdminUser } from "@/lib/auth-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL fehlt.");
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
});

const ALLOWED_PAGES = [
  "home",
  "dienstleistungen",
  "team",
  "referenzen",
  "news",
  "kontakt",
];

const ALLOWED_TYPES = [
  "hero",
  "team",
  "references",
  "news",
  "contact",
  "services",
];

const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
];

const MAX_FILE_SIZE = 4 * 1024 * 1024;

type MediaRecord = Record<string, any>;

async function authorizeAdmin() {
  const admin = await getAdminUser();

  if (!admin) {
    return NextResponse.json(
      {
        success: false,
        error: "Keine Adminberechtigung.",
      },
      { status: 401 }
    );
  }

  return null;
}

function normalizeMedia(media: MediaRecord) {
  return {
    ...media,
    opacity:
      media.opacity === null ||
      media.opacity === undefined
        ? null
        : Number(media.opacity),
  };
}

function getNeonImageId(url: unknown): string | null {
  if (typeof url !== "string") return null;

  const match = url.match(
    /^\/api\/media\/([0-9a-f-]{36})$/i
  );

  return match ? match[1] : null;
}

function getExtension(mimeType: string): string {
  const extensions: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/avif": ".avif",
  };

  return extensions[mimeType] || "";
}

function validUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value
  );
}

function validImageSignature(
  buffer: Buffer,
  mimeType: string
): boolean {
  if (mimeType === "image/jpeg") {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }

  if (mimeType === "image/png") {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([
          137, 80, 78, 71, 13, 10, 26, 10,
        ])
      )
    );
  }

  if (mimeType === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP"
    );
  }

  if (mimeType === "image/avif") {
    return (
      buffer.length >= 12 &&
      buffer.toString("ascii", 4, 8) === "ftyp" &&
      ["avif", "avis"].includes(
        buffer.toString("ascii", 8, 12)
      )
    );
  }

  return false;
}

/* =========================================================
 POST - BILD HOCHLADEN ODER ERSETZEN
========================================================= */

export async function POST(request: Request) {
  try {
    const authResponse = await authorizeAdmin();
    if (authResponse) return authResponse;

    const formData = await request.formData();

    const file = formData.get("file");
    const page = String(formData.get("page") || "").trim();
    const mediaType = String(
      formData.get("mediaType") || ""
    ).trim();

    const altText = String(
      formData.get("altText") || ""
    ).trim();

    const opacityValue = Number(
      formData.get("opacity") ?? 0.18
    );

    const visible =
      String(formData.get("visible") ?? "true") !==
      "false";

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Keine Bilddatei erhalten.",
        },
        { status: 400 }
      );
    }

    if (!ALLOWED_PAGES.includes(page)) {
      return NextResponse.json(
        {
          success: false,
          error: "Ungültige Seite.",
        },
        { status: 400 }
      );
    }

    if (!ALLOWED_TYPES.includes(mediaType)) {
      return NextResponse.json(
        {
          success: false,
          error: "Ungültiger Bildtyp.",
        },
        { status: 400 }
      );
    }

    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        {
          success: false,
          error: "Ungültiges Bildformat.",
        },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        {
          success: false,
          error: "Das Bild darf maximal 4 MB gross sein.",
        },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    if (!validImageSignature(buffer, file.type)) {
      return NextResponse.json(
        {
          success: false,
          error: "Die Bilddatei ist ungültig.",
        },
        { status: 400 }
      );
    }

    const opacity = Number.isFinite(opacityValue)
      ? Math.max(0, Math.min(1, opacityValue))
      : 0.18;

    const imageId = randomUUID();
    const extension = getExtension(file.type);
    const filename = `${imageId}${extension}`;
    const publicUrl = `/api/media/${imageId}`;

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const existingResult = await client.query(
        `SELECT id, public_url
         FROM public.page_media
         WHERE page = $1 AND media_type = $2
         FOR UPDATE`,
        [page, mediaType]
      );

      const existing = existingResult.rows[0] || null;

      await client.query(
        `INSERT INTO public.media_files
         (id, filename, mime_type, file_size, data)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          imageId,
          filename,
          file.type,
          buffer.length,
          buffer,
        ]
      );

      const mediaResult = await client.query(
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
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (page, media_type)
         DO UPDATE SET
           storage_path = EXCLUDED.storage_path,
           public_url = EXCLUDED.public_url,
           alt_text = EXCLUDED.alt_text,
           opacity = EXCLUDED.opacity,
           visible = EXCLUDED.visible,
           updated_at = NOW()
         RETURNING *`,
        [
          page,
          mediaType,
          imageId,
          publicUrl,
          altText || null,
          opacity,
          visible,
        ]
      );

      const oldImageId = getNeonImageId(
        existing?.public_url
      );

      if (oldImageId && oldImageId !== imageId) {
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
           )`,
          [oldImageId, `/api/media/${oldImageId}`]
        );
      }

      await client.query("COMMIT");

      return NextResponse.json({
        success: true,
        media: normalizeMedia(mediaResult.rows[0]),
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("PAGE MEDIA POST ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Bild konnte nicht gespeichert werden.",
      },
      { status: 500 }
    );
  }
}

/* =========================================================
 PATCH - BILDEINSTELLUNGEN ÄNDERN
========================================================= */

export async function PATCH(request: Request) {
  try {
    const authResponse = await authorizeAdmin();
    if (authResponse) return authResponse;

    const body = await request.json();
    const id = String(body?.id || "").trim();

    if (!validUuid(id)) {
      return NextResponse.json(
        {
          success: false,
          error: "Ungültige Medien-ID.",
        },
        { status: 400 }
      );
    }

    const opacityValue = Number(
      body?.opacity ?? 0.18
    );

    const opacity = Number.isFinite(opacityValue)
      ? Math.max(0, Math.min(1, opacityValue))
      : 0.18;

    const visible = body?.visible !== false;

    const altText =
      body?.alt_text === null ||
      body?.alt_text === undefined
        ? null
        : String(body.alt_text).trim() || null;

    const result = await pool.query(
      `UPDATE public.page_media
       SET
         alt_text = $1,
         opacity = $2,
         visible = $3,
         updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [altText, opacity, visible, id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Medieneintrag nicht gefunden.",
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      media: normalizeMedia(result.rows[0]),
    });
  } catch (error) {
    console.error("PAGE MEDIA PATCH ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Speichern fehlgeschlagen.",
      },
      { status: 500 }
    );
  }
}

/* =========================================================
 DELETE - BILD LÖSCHEN
========================================================= */

export async function DELETE(request: Request) {
  try {
    const authResponse = await authorizeAdmin();
    if (authResponse) return authResponse;

    const url = new URL(request.url);

    let id = url.searchParams.get("id");

    if (!id) {
      try {
        const body = await request.json();
        id = body?.id ? String(body.id) : null;
      } catch {
        // Kein JSON-Body vorhanden.
      }
    }

    id = id?.trim() || "";

    if (!validUuid(id)) {
      return NextResponse.json(
        {
          success: false,
          error: "Ungültige Medien-ID.",
        },
        { status: 400 }
      );
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const result = await client.query(
        `SELECT id, public_url
         FROM public.page_media
         WHERE id = $1
         FOR UPDATE`,
        [id]
      );

      const media = result.rows[0];

      if (!media) {
        await client.query("ROLLBACK");

        return NextResponse.json(
          {
            success: false,
            error: "Bild nicht gefunden.",
          },
          { status: 404 }
        );
      }

      await client.query(
        `DELETE FROM public.page_media
         WHERE id = $1`,
        [id]
      );

      const imageId = getNeonImageId(media.public_url);

      if (imageId) {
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
           )`,
          [imageId, `/api/media/${imageId}`]
        );
      }

      await client.query("COMMIT");

      return NextResponse.json({
        success: true,
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("PAGE MEDIA DELETE ERROR:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Bild konnte nicht gelöscht werden.",
      },
      { status: 500 }
    );
  }
}
