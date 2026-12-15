import { NextRequest, NextResponse } from "next/server";
import { createGetPresignedUrl, createPutPresignedUrl } from "@/lib/r2";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      fileName?: string;
      contentType?: string;
    };

    if (!body.fileName || !body.contentType) {
      return NextResponse.json(
        { error: "fileName dan contentType wajib diisi." },
        { status: 400 }
      );
    }

    if (!body.contentType.startsWith("video/")) {
      return NextResponse.json(
        { error: "Hanya file video yang diizinkan untuk PoC ini." },
        { status: 400 }
      );
    }

    const safeName = body.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const key = `poc/${Date.now()}-${safeName}`;

    const putUrl = await createPutPresignedUrl({
      key,
      contentType: body.contentType,
      expiresInSec: 900,
    });

    return NextResponse.json({ putUrl, key });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal membuat Presigned PUT URL";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const key = req.nextUrl.searchParams.get("key");
    if (!key || !key.startsWith("poc/")) {
      return NextResponse.json(
        { error: "Parameter key tidak valid (harus diawali poc/)." },
        { status: 400 }
      );
    }

    const getUrl = await createGetPresignedUrl({
      key,
      expiresInSec: 1800,
    });

    return NextResponse.json({ getUrl, key });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal membuat Presigned GET URL";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

