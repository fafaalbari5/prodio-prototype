import { NextRequest, NextResponse } from "next/server";
import { createGetPresignedUrl, createPutPresignedUrl } from "@/lib/r2";
import { MediaCategory, processAutoWatermark } from "@/lib/watermark-pipeline";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: "presign-original" | "process-watermark";
      fileName?: string;
      contentType?: string;
      originalKey?: string;
      category?: MediaCategory;
    };

    if (body.action === "presign-original") {
      if (!body.fileName || !body.contentType || !body.category) {
        return NextResponse.json(
          { error: "fileName, contentType, dan category wajib diisi." },
          { status: 400 }
        );
      }

      const safeName = body.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
      const key = `poc-wm/originals/${Date.now()}-${safeName}`;
      const putUrl = await createPutPresignedUrl({
        key,
        contentType: body.contentType,
        expiresInSec: 900,
      });

      return NextResponse.json({ putUrl, key });
    }

    if (body.action === "process-watermark") {
      if (!body.originalKey || !body.originalKey.startsWith("poc-wm/originals/") || !body.category) {
        return NextResponse.json(
          { error: "originalKey tidak valid atau category belum dipilih." },
          { status: 400 }
        );
      }

      const result = await processAutoWatermark({
        originalKey: body.originalKey,
        category: body.category,
      });

      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Action tidak dikenal." }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal memproses Auto-Watermark.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const key = req.nextUrl.searchParams.get("key");
    if (!key || !key.startsWith("poc-wm/")) {
      return NextResponse.json(
        { error: "Parameter key tidak valid (harus diawali poc-wm/)." },
        { status: 400 }
      );
    }

    const getUrl = await createGetPresignedUrl({ key, expiresInSec: 300 });
    return NextResponse.json({ getUrl, key });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal membuat Presigned GET URL.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

