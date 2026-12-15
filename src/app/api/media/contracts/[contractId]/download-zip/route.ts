import { NextRequest, NextResponse } from "next/server";
import { getProtectedZipDownloadUrl } from "@/modules/media";
import type { UserRole } from "@/modules/media/types";

function parseRole(req: NextRequest): UserRole {
  const header = req.headers.get("x-demo-role");
  if (header === "EDITOR" || header === "PM" || header === "CLIENT") {
    return header;
  }
  return "CLIENT";
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ contractId: string }> }
) {
  try {
    const { contractId } = await context.params;
    const role = parseRole(req);
    const { downloadUrl } = await getProtectedZipDownloadUrl({ contractId, role });
    return NextResponse.json({ downloadUrl });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Akses unduhan ditolak.";
    const status = message.startsWith("FORBIDDEN") ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

