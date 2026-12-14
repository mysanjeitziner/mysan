import { Pool } from "pg";
import { NextResponse } from "next/server";
import { sql } from "@/lib/neon";
import { getAdminUser } from "@/lib/auth-admin";


const referencePool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

async function checkAuth() {
  const admin = await getAdminUser();
  return Boolean(admin);
}

export async function GET(
  _request: Request,
  { params }: RouteContext
) {
  if (!(await checkAuth())) {
    return NextResponse.json(
      { error: "Nicht angemeldet oder keine Admin-Berechtigung." },
      { status: 401 }
    );
  }

  try {
    const { id } = await params;

    const references = await sql`
      SELECT
        id,
        title,
        slug,
        category_id,
        location,
        year,
        description,
        published,
        featured
      FROM public."references"
      WHERE id = ${id}
      LIMIT 1
    `;

    if (references.length === 0) {
      return NextResponse.json(
        { error: "Referenz nicht gefunden." },
        { status: 404 }
      );
    }

    const categories = await sql`
      SELECT id, name, slug, sort_order, active
      FROM public.categories
      ORDER BY sort_order ASC, name ASC
    `;

    const images = await sql`
      SELECT id, image_url, sort_order
      FROM public.reference_images
      WHERE reference_id = ${id}
      ORDER BY sort_order ASC
    `;

    return NextResponse.json(
      {
        reference: references[0],
        categories,
        images,
      },
      {
        headers: { "Cache-Control": "no-store" },
      }
    );
  } catch (error) {
    console.error("Referenz laden fehlgeschlagen:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : String(error),
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: RouteContext
) {
  if (!(await checkAuth())) {
    return NextResponse.json(
      { error: "Nicht angemeldet oder keine Admin-Berechtigung." },
      { status: 401 }
    );
  }

  try {
    const { id } = await params;
    const body = await request.json();

    const title = String(body.title ?? "").trim();
    const slug = String(body.slug ?? "").trim();
    const categoryId = body.category_id || null;
    const location = String(body.location ?? "").trim() || null;

    const year =
      body.year === null || body.year === ""
        ? null
        : Number(body.year);

    const description =
      String(body.description ?? "").trim() || null;

    const published = body.published === true;
    const featured = body.featured === true;

    if (!title || !slug) {
      return NextResponse.json(
        { error: "Titel und Slug sind erforderlich." },
        { status: 400 }
      );
    }

    if (year !== null && !Number.isInteger(year)) {
      return NextResponse.json(
        { error: "Das Jahr muss eine ganze Zahl sein." },
        { status: 400 }
      );
    }

    const result = await sql`
      UPDATE public."references"
      SET
        title = ${title},
        slug = ${slug},
        category_id = ${categoryId},
        location = ${location},
        year = ${year},
        description = ${description},
        published = ${published},
        featured = ${featured}
      WHERE id = ${id}
      RETURNING
        id,
        title,
        slug,
        description
    `;

    if (result.length === 0) {
      return NextResponse.json(
        { error: "Referenz nicht gefunden." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      reference: result[0],
    });
  } catch (error) {
    console.error("Referenz speichern fehlgeschlagen:", error);

    return NextResponse.json(
      { error: "Die Referenz konnte nicht gespeichert werden." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: RouteContext
) {
  if (!(await checkAuth())) {
    return NextResponse.json(
      { error: "Nicht angemeldet oder keine Admin-Berechtigung." },
      { status: 401 }
    );
  }

  const { id } = await params;

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuidPattern.test(id)) {
    return NextResponse.json(
      { error: "Ungültige Referenz-ID." },
      { status: 400 }
    );
  }

  const client = await referencePool.connect();

  try {
    await client.query("BEGIN");

    const referenceResult = await client.query(
      `SELECT id, title
       FROM public."references"
       WHERE id = $1
       FOR UPDATE`,
      [id]
    );

    if (referenceResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Referenz nicht gefunden." },
        { status: 404 }
      );
    }

    const imagesResult = await client.query(
      `SELECT image_url
       FROM public.reference_images
       WHERE reference_id = $1`,
      [id]
    );

    const imageIds = imagesResult.rows
      .map((row: { image_url: string }) => {
        const match = row.image_url?.match(
          /^\/api\/media\/([0-9a-f-]{36})$/i
        );
        return match ? match[1] : null;
      })
      .filter((value: string | null): value is string =>
        value !== null && uuidPattern.test(value)
      );

    await client.query(
      `DELETE FROM public."references"
       WHERE id = $1`,
      [id]
    );

    let deletedFiles = 0;

    for (const imageId of new Set(imageIds)) {
      const result = await client.query(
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
        [imageId, `/api/media/${imageId}`]
      );

      deletedFiles += result.rowCount ?? 0;
    }

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
      message: "Referenz erfolgreich gelöscht.",
      deletedReference: referenceResult.rows[0],
      deletedImageRecords: imagesResult.rows.length,
      deletedImageFiles: deletedFiles,
    });

  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Referenz löschen fehlgeschlagen:", error);

    return NextResponse.json(
      { error: "Die Referenz konnte nicht gelöscht werden." },
      { status: 500 }
    );

  } finally {
    client.release();
  }
}
