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

const MAX_FILE_SIZE = 4 * 1024 * 1024;

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

function createSlug(text: string) {
  return text
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

  return false;
}

/* =========================================================
 POST - NEWS MIT OPTIONALEN BILDERN ERSTELLEN
========================================================= */

export async function POST(request: Request) {
  const admin = await getAdminUser();

  if (!admin) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Nicht angemeldet oder keine Admin-Berechtigung.",
      },
      { status: 401 }
    );
  }

  let client;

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

    const fileValue = formData.get("file");

    const file =
      fileValue instanceof File &&
      fileValue.size > 0
        ? fileValue
        : null;

    if (!title) {
      return NextResponse.json(
        {
          success: false,
          error: "Bitte einen Titel eingeben.",
        },
        { status: 400 }
      );
    }

    const slug = createSlug(title);

    if (!slug) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Aus dem Titel konnte kein gültiger Slug erstellt werden.",
        },
        { status: 400 }
      );
    }

    if (file && !MIME_EXTENSIONS[file.type]) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Nur JPG, PNG und WebP sind erlaubt.",
        },
        { status: 400 }
      );
    }

    if (file && file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        {
          success: false,
          error:
            "Das Bild darf maximal 4 MB gross sein.",
        },
        { status: 400 }
      );
    }

    let buffer: Buffer | null = null;

    if (file) {
      buffer = Buffer.from(
        await file.arrayBuffer()
      );

      if (!validImageSignature(buffer, file.type)) {
        return NextResponse.json(
          {
            success: false,
            error: "Ungültige Bilddatei.",
          },
          { status: 400 }
        );
      }
    }

    const newsId = randomUUID();
    const imageId = file ? randomUUID() : null;

    const imageUrl = imageId
      ? `/api/media/${imageId}`
      : null;

    client = await pool.connect();

    await client.query("BEGIN");

    /* =====================================================
       BILD IN NEON SPEICHERN
    ===================================================== */

    if (file && buffer && imageId) {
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
    }

    /* =====================================================
       NEWS IN NEON SPEICHERN
    ===================================================== */

    const result = await client.query(
      `INSERT INTO public.news
       (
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
       )
       VALUES
       (
         $1, $2, $3, $4, $5,
         $6, $7, $8, NOW(), NOW()
       )
       RETURNING id, slug`,
      [
        newsId,
        title,
        slug,
        excerpt || null,
        content || null,
        imageUrl,
        published,
        featured,
      ]
    );

    if (result.rowCount !== 1) {
      throw new Error(
        "Die News konnte nicht gespeichert werden."
      );
    }

    await client.query("COMMIT");

    return NextResponse.json(
      {
        success: true,
        id: result.rows[0].id,
        slug: result.rows[0].slug,
      },
      { status: 201 }
    );

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error(
      "ADMIN NEWS CREATE ERROR:",
      error
    );

    const message =
      error instanceof Error
        ? error.message
        : "Die News konnte nicht gespeichert werden.";

    const isDuplicate =
      /duplicate key|unique constraint/i.test(message);

    return NextResponse.json(
      {
        success: false,
        error: isDuplicate
          ? "Dieser News-Slug existiert bereits. Bitte ändere den Titel."
          : "Die News konnte nicht gespeichert werden.",
      },
      { status: isDuplicate ? 409 : 500 }
    );

  } finally {
    if (client) {
      client.release();
    }
  }
}
