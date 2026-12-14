import { NextResponse } from "next/server";
import { sql } from "@/lib/neon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(
  _request: Request,
  context: RouteContext
) {
  try {
    const { id } = await context.params;

    // Nur gueltige UUIDs erlauben.
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidPattern.test(id)) {
      return NextResponse.json(
        { error: "Ungueltige Bild-ID." },
        { status: 400 }
      );
    }

    const rows = await sql`
      SELECT
        mime_type,
        encode(data, 'base64') AS image_base64
      FROM public.media_files
      WHERE id = ${id}::uuid
      LIMIT 1
    `;

    const image = rows[0];

    if (!image) {
      return NextResponse.json(
        { error: "Bild nicht gefunden." },
        { status: 404 }
      );
    }

    const buffer = Buffer.from(
      String(image.image_base64),
      "base64"
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": String(image.mime_type),
        "Content-Length": String(buffer.length),
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("NEON MEDIA GET ERROR:", error);

    return NextResponse.json(
      { error: "Bild konnte nicht geladen werden." },
      { status: 500 }
    );
  }
}
