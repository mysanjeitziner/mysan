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

type RouteContext = {
  params: Promise<{ id: string }>;
};

type ImageInput = {
  id?: string;
  image_url?: string;
  sort_order?: number;
};

const MAX_FILE_SIZE = 4 * 1024 * 1024;

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/avif": ".avif",
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function getNeonImageId(url: string): string | null {
  const match = url.match(
    /^\/api\/media\/([0-9a-f-]{36})$/i
  );

  if (!match || !isValidUuid(match[1])) {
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

async function authorizeAdmin() {
  const admin = await getAdminUser();

  if (!admin) {
    return NextResponse.json(
      { error: "Keine Admin-Berechtigung." },
      { status: 401 }
    );
  }

  return null;
}

function validSortOrder(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0
  );
}

/* =========================================================
 POST - REFERENZBILDER HOCHLADEN
========================================================= */

export async function POST(
  request: Request,
  { params }: RouteContext
) {
  const authResponse = await authorizeAdmin();
  if (authResponse) return authResponse;

  const { id } = await params;

  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: "Ungültige Referenz-ID." },
      { status: 400 }
    );
  }

  const client = await pool.connect();

  try {
    const contentType =
      request.headers.get("content-type") || "";

    type PreparedImage = {
      id: string;
      filename: string;
      mimeType: string;
      buffer: Buffer;
      sortOrder: number;
    };

    const preparedImages: PreparedImage[] = [];
    const jsonImages: {
      imageUrl: string;
      sortOrder: number;
    }[] = [];

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const files = formData.getAll("images");

      if (files.length === 0) {
        return NextResponse.json(
          { error: "Keine Bilder ausgewählt." },
          { status: 400 }
        );
      }

      for (let i = 0; i < files.length; i++) {
        const file = files[i];

        if (!(file instanceof File) || file.size === 0) {
          return NextResponse.json(
            { error: "Ungültige Bilddatei." },
            { status: 400 }
          );
        }

        if (!MIME_EXTENSIONS[file.type]) {
          return NextResponse.json(
            {
              error:
                "Nur JPG, PNG, WebP und AVIF sind erlaubt.",
            },
            { status: 400 }
          );
        }

        if (file.size > MAX_FILE_SIZE) {
          return NextResponse.json(
            {
              error:
                "Ein Bild darf maximal 4 MB gross sein.",
            },
            { status: 400 }
          );
        }

        const buffer = Buffer.from(
          await file.arrayBuffer()
        );

        if (!validImageSignature(buffer, file.type)) {
          return NextResponse.json(
            { error: "Ungültiges Bildformat." },
            { status: 400 }
          );
        }

        const imageId = randomUUID();

        const parsedOrder = Number(
          formData.get(`sort_order_${i}`)
        );

        const sortOrder =
          Number.isInteger(parsedOrder) &&
          parsedOrder >= 0
            ? parsedOrder
            : i;

        preparedImages.push({
          id: imageId,
          filename:
            imageId + MIME_EXTENSIONS[file.type],
          mimeType: file.type,
          buffer,
          sortOrder,
        });
      }
    } else if (contentType.includes("application/json")) {
      const body = await request.json();

      if (!Array.isArray(body.images)) {
        return NextResponse.json(
          { error: "Ungültige Bilddaten." },
          { status: 400 }
        );
      }

      for (let i = 0; i < body.images.length; i++) {
        const image = body.images[i] as ImageInput;
        const imageUrl = String(
          image?.image_url || ""
        ).trim();

        const imageId = getNeonImageId(imageUrl);

        if (!imageId) {
          return NextResponse.json(
            {
              error:
                "Nur bereits in Neon gespeicherte Bilder können zugeordnet werden.",
            },
            { status: 400 }
          );
        }

        jsonImages.push({
          imageUrl,
          sortOrder: validSortOrder(image.sort_order)
            ? image.sort_order
            : i,
        });
      }
    } else {
      return NextResponse.json(
        { error: "Nicht unterstütztes Anfrageformat." },
        { status: 415 }
      );
    }

    await client.query("BEGIN");

    const referenceResult = await client.query(
      `SELECT id
       FROM public."references"
       WHERE id = $1
       FOR UPDATE`,
      [id]
    );

    if (referenceResult.rowCount === 0) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Referenz nicht gefunden." },
        { status: 404 }
      );
    }

    const insertedImages = [];

    for (const image of preparedImages) {
      await client.query(
        `INSERT INTO public.media_files
         (id, filename, mime_type, file_size, data)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          image.id,
          image.filename,
          image.mimeType,
          image.buffer.length,
          image.buffer,
        ]
      );

      const imageUrl = `/api/media/${image.id}`;

      const result = await client.query(
        `INSERT INTO public.reference_images
         (reference_id, image_url, sort_order)
         VALUES ($1, $2, $3)
         RETURNING id, image_url, sort_order`,
        [id, imageUrl, image.sortOrder]
      );

      insertedImages.push(result.rows[0]);
    }

    for (const image of jsonImages) {
      const imageId = getNeonImageId(image.imageUrl);

      const fileResult = await client.query(
        `SELECT id FROM public.media_files
         WHERE id = $1`,
        [imageId]
      );

      if (fileResult.rowCount === 0) {
        throw new Error(
          "Das zugeordnete Bild existiert nicht in Neon."
        );
      }

      const result = await client.query(
        `INSERT INTO public.reference_images
         (reference_id, image_url, sort_order)
         VALUES ($1, $2, $3)
         RETURNING id, image_url, sort_order`,
        [id, image.imageUrl, image.sortOrder]
      );

      insertedImages.push(result.rows[0]);
    }

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
      image: insertedImages[0] ?? null,
      images: insertedImages,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    console.error(
      "Referenzbilder speichern fehlgeschlagen:",
      error
    );

    return NextResponse.json(
      {
        error:
          "Die Referenzbilder konnten nicht gespeichert werden.",
      },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}

/* =========================================================
 PATCH - BILDREIHENFOLGE ÄNDERN
========================================================= */

export async function PATCH(
  request: Request,
  { params }: RouteContext
) {
  const authResponse = await authorizeAdmin();
  if (authResponse) return authResponse;

  const { id } = await params;

  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: "Ungültige Referenz-ID." },
      { status: 400 }
    );
  }

  const client = await pool.connect();

  try {
    const body = await request.json();

    if (!Array.isArray(body.images)) {
      return NextResponse.json(
        { error: "Ungültige Bilddaten." },
        { status: 400 }
      );
    }

    const images = body.images as ImageInput[];

    for (const image of images) {
      if (
        !isValidUuid(String(image?.id || "")) ||
        !validSortOrder(image?.sort_order)
      ) {
        return NextResponse.json(
          {
            error:
              "Ungültige Bild-ID oder Sortierung.",
          },
          { status: 400 }
        );
      }
    }

    await client.query("BEGIN");

    for (const image of images) {
      const result = await client.query(
        `UPDATE public.reference_images
         SET sort_order = $1
         WHERE id = $2
         AND reference_id = $3`,
        [image.sort_order, image.id, id]
      );

      if (result.rowCount !== 1) {
        throw new Error(
          "Ein Referenzbild wurde nicht gefunden."
        );
      }
    }

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    console.error(
      "Bildreihenfolge ändern fehlgeschlagen:",
      error
    );

    return NextResponse.json(
      {
        error:
          "Die Bildreihenfolge konnte nicht gespeichert werden.",
      },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}

/* =========================================================
 DELETE - EINZELNES REFERENZBILD LÖSCHEN
========================================================= */

export async function DELETE(
  request: Request,
  { params }: RouteContext
) {
  const authResponse = await authorizeAdmin();
  if (authResponse) return authResponse;

  const { id } = await params;

  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: "Ungültige Referenz-ID." },
      { status: 400 }
    );
  }

  const client = await pool.connect();

  try {
    const body = await request.json();
    const imageId = String(
      body?.imageId || ""
    ).trim();

    if (!isValidUuid(imageId)) {
      return NextResponse.json(
        { error: "Ungültige Bild-ID." },
        { status: 400 }
      );
    }

    await client.query("BEGIN");

    const result = await client.query(
      `SELECT id, image_url
       FROM public.reference_images
       WHERE id = $1
       AND reference_id = $2
       FOR UPDATE`,
      [imageId, id]
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Bild nicht gefunden." },
        { status: 404 }
      );
    }

    const imageUrl = String(
      result.rows[0].image_url || ""
    );

    await client.query(
      `DELETE FROM public.reference_images
       WHERE id = $1
       AND reference_id = $2`,
      [imageId, id]
    );

    const neonImageId = getNeonImageId(imageUrl);

    if (neonImageId) {
      await client.query(
        `DELETE FROM public.media_files
         WHERE id = $1
         AND NOT EXISTS (
           SELECT 1 FROM public.reference_images
           WHERE image_url = $2
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.page_media
           WHERE public_url = $2
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.news
           WHERE image_url = $2
         )`,
        [neonImageId, imageUrl]
      );
    }

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    console.error(
      "Referenzbild löschen fehlgeschlagen:",
      error
    );

    return NextResponse.json(
      {
        error:
          "Das Referenzbild konnte nicht gelöscht werden.",
      },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
