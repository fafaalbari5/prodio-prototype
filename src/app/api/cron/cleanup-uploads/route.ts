import { NextRequest, NextResponse } from "next/server";
import { cleanupOrphanUploads } from "@/modules/media";

export async function POST(req: NextRequest) {
    const secret = process.env.CRON_SECRET;
    const authHeader = req.headers.get("authorization");

    // Lindungi endpoint cron agar tidak bisa dipanggil sembarang orang
    if (secret && authHeader !== `Bearer ${secret}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const result = await cleanupOrphanUploads(2);
        return NextResponse.json({
            ok: true,
            deletedCount: result.deletedKeys.length,
            deletedKeys: result.deletedKeys,
        });
    } catch (err) {
        const message = err instanceof Error ? err.message : "Cleanup gagal.";
        return NextResponse.json({ error: message }, { status: 500 });
    }
}