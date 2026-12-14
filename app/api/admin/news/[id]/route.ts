import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { getAdminUser } from "@/lib/auth-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type NewsImage = {
  slug: string;
  image_url: string | null;
};

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL fehlt.");
}

const pool = new Pool({
  connectionString: databaseUrl,
  max: 5,
});

const MAX_FILE_SIZE = 4 * 1024 * 1024;

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidId(id: string): boolean {
  return UUID_PATTERN.test(id);
}

function createSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getNeonImageId(url: string | null): string | null {
  if (!url) return null;

  const match = url.match(
    /^\/api\/media\/([0-9a-f-]{36})$/i
  );

  if (!match || !isValidId(match[1])) {
    return null;
  }

  return match[1];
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
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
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

  return false;
}

async function requireAdmin() {
  const admin = await getAdminUser();

  if (!admin) {
    return NextResponse.json(
      {
        error:
          "Du bist nicht angemeldet oder hast keine Admin-Berechtigung.",
      },
      { status: 401 }
    );
  }

  return null;
}

function refreshNewsPages(
  oldSlug?: string,
  newSlug?: string
) {
  revalidatePath("/");
  revalidatePath("/news");
  revalidatePath("/admin/news");

  if (oldSlug) {
    revalidatePath(`/news/${oldSlug}`);
  }

  if (newSlug) {
    revalidatePath(`/news/${newSlug}`);
  }
}

/* =========================================================
 HILFSFUNKTION: NICHT MEHR VERWENDETE BILDER LÖSCHEN
========================================================= */

async function removeUnusedImage(
  client: import("pg").PoolClient,
  imageUrl: string | null
) {
  const imageId = getNeonImageId(imageUrl);

  if (!imageId) return;

  await client.query(
    `DELETE FROM public.media_files
     WHERE id = $1
     AND NOT EXISTS (
       SELECT 1 FROM public.news
       WHERE image_url = $2
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.page_media
       WHERE public_url = $2
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.reference_images
       WHERE image_url = $2
     )`,
    [imageId, imageUrl]
  );
}

/* =========================================================
 GET - NEWS LADEN
========================================================= */

export async function GET(
  _request: Request,
  { params }: RouteContext
) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const { id } = await params;

  if (!isValidId(id)) {
    return NextResponse.json(
      { error: "Ungültige News-ID." },
      { status: 400 }
    );
  }

  try {
    const result = await pool.query(
      `SELECT
         id,
         title,
         slug,
         excerpt,
         content,
         image_url,
         published,
         featured,
         created_at,
         updated_at
       FROM public.news
       WHERE id = $1
       LIMIT 1`,
      [id]
    );

    if (result.rowCount === 0) {
      return NextResponse.json(
        { error: "News nicht gefunden." },
        { status: 404 }
      );
    }

    return NextResponse.json(result.rows[0], {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("News laden fehlgeschlagen:", error);

    return NextResponse.json(
      { error: "Die News konnte nicht geladen werden." },
      { status: 500 }
    );
  }
}

/* =========================================================
 PUT - NEWS BEARBEITEN
========================================================= */

export async function PUT(
  request: Request,
  { params }: RouteContext
) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const { id } = await params;

  if (!isValidId(id)) {
    return NextResponse.json(
      { error: "Ungültige News-ID." },
      { status: 400 }
    );
  }

  let client: import("pg").PoolClient | null = null;

  try {
    const formData = await request.formData();

    const title = String(
      formData.get("title") ?? ""
    ).trim();

    const excerpt = String(
      formData.get("excerpt") ?? ""
    ).trim();

    const content = String(
      formData.get("content") ?? ""
    ).trim();

    const published =
      formData.get("published") === "true";

    const featured =
      formData.get("featured") === "true";

    const requestedImageUrl = String(
      formData.get("image_url") ?? ""
    ).trim();

    const fileEntry = formData.get("file");

    const file =
      fileEntry instanceof File &&
      fileEntry.size > 0
        ? fileEntry
        : null;

    if (!title) {
      return NextResponse.json(
        { error: "Bitte einen Titel eingeben." },
        { status: 400 }
      );
    }

    const slug = createSlug(title);

    if (!slug) {
      return NextResponse.json(
        {
          error:
            "Aus dem Titel konnte kein gültiger URL-Slug erstellt werden.",
        },
        { status: 400 }
      );
    }

    let buffer: Buffer | null = null;

    if (file) {
      if (!MIME_EXTENSIONS[file.type]) {
        return NextResponse.json(
          {
            error:
              "Bitte ein JPG-, PNG- oder WebP-Bild auswählen.",
          },
          { status: 400 }
        );
      }

      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          {
            error:
              "Das Bild darf maximal 4 MB gross sein.",
          },
          { status: 400 }
        );
      }

      buffer = Buffer.from(
        await file.arrayBuffer()
      );

      if (!validImageSignature(buffer, file.type)) {
        return NextResponse.json(
          { error: "Ungültige Bilddatei." },
          { status: 400 }
        );
      }
    }

    client = await pool.connect();
    await client.query("BEGIN");

    const oldResult = await client.query(
      `SELECT slug, image_url
       FROM public.news
       WHERE id = $1
       FOR UPDATE`,
      [id]
    );

    if (oldResult.rowCount === 0) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "News nicht gefunden." },
        { status: 404 }
      );
    }

    const oldNews = oldResult.rows[0] as NewsImage;

    let finalImageUrl: string | null =
      requestedImageUrl || null;

    if (file && buffer) {
      const imageId = randomUUID();

      const filename =
        imageId + MIME_EXTENSIONS[file.type];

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
      );

      finalImageUrl = `/api/media/${imageId}`;
    }

    const updatedResult = await client.query(
      `UPDATE public.news
       SET
         title = $1,
         slug = $2,
         excerpt = $3,
         content = $4,
         image_url = $5,
         published = $6,
         featured = $7,
         updated_at = NOW()
       WHERE id = $8
       RETURNING
         id,
         title,
         slug,
         excerpt,
         content,
         image_url,
         published,
         featured,
         created_at,
         updated_at`,
      [
        title,
        slug,
        excerpt || null,
        content || null,
        finalImageUrl,
        published,
        featured,
        id,
      ]
    );

    if (updatedResult.rowCount !== 1) {
      throw new Error(
        "Die News wurde nicht aktualisiert."
      );
    }

    if (
      oldNews.image_url &&
      oldNews.image_url !== finalImageUrl
    ) {
      await removeUnusedImage(
        client,
        oldNews.image_url
      );
    }

    await client.query("COMMIT");

    refreshNewsPages(oldNews.slug, slug);

    return NextResponse.json({
      success: true,
      news: updatedResult.rows[0],
    });
  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error(
      "News aktualisieren fehlgeschlagen:",
      error
    );

    const message =
      error instanceof Error
        ? error.message
        : "Die News konnte nicht gespeichert werden.";

    const isDuplicate =
      /unique|duplicate/i.test(message);

    return NextResponse.json(
      {
        error: isDuplicate
          ? "Dieser URL-Slug ist bereits vergeben. Bitte ändere den Titel."
          : "Die News konnte nicht gespeichert werden.",
      },
      { status: isDuplicate ? 409 : 500 }
    );
  } finally {
    client?.release();
  }
}

/* =========================================================
 DELETE - NEWS LÖSCHEN
========================================================= */

export async function DELETE(
  _request: Request,
  { params }: RouteContext
) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const { id } = await params;

  if (!isValidId(id)) {
    return NextResponse.json(
      { error: "Ungültige News-ID." },
      { status: 400 }
    );
  }

  let client: import("pg").PoolClient | null = null;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT slug, image_url
       FROM public.news
       WHERE id = $1
       FOR UPDATE`,
      [id]
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "News nicht gefunden." },
        { status: 404 }
      );
    }

    const oldNews = result.rows[0] as NewsImage;

    await client.query(
      `DELETE FROM public.news
       WHERE id = $1`,
      [id]
    );

    await removeUnusedImage(
      client,
      oldNews.image_url
    );

    await client.query("COMMIT");

    refreshNewsPages(oldNews.slug);

    return NextResponse.json({
      success: true,
    });
  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error(
      "News löschen fehlgeschlagen:",
      error
    );

    return NextResponse.json(
      {
        error:
          "Die News konnte nicht gelöscht werden.",
      },
      { status: 500 }
    );
  } finally {
    client?.release();
  }
}
