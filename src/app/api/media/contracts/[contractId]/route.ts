import { NextRequest, NextResponse } from "next/server";
import {
  addReviewComment,
  approveFinalVersion,
  confirmAndWatermarkVersion,
  deleteReviewComment,
  getContractSnapshot,
  requestOriginalUpload,
  requestVoiceNoteUpload,
  respondChangeOrder,
  simulateCommerceAction,
  submitRevisionRound,
} from "@/modules/media";
import type { AnnotationShape, AssetCategory, UserRole } from "@/modules/media/types";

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
    const snapshot = await getContractSnapshot(contractId, role);
    return NextResponse.json(snapshot);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal memuat kontrak.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ contractId: string }> }
) {
  try {
    const { contractId } = await context.params;
    const role = parseRole(req);
    const body = (await req.json()) as {
      action: string;
      fileName?: string;
      contentType?: string;
      fileSizeBytes?: number;
      versionId?: string;
      commentId?: string;
      body?: string;
      timestampSec?: number | null;
      endTimestampSec?: number | null;
      posX?: number | null;
      posY?: number | null;
      annotations?: AnnotationShape[];
      voiceNoteKey?: string | null;
      voiceNoteDurationSec?: number | null;
      accept?: boolean;
      category?: AssetCategory;
    };

    switch (body.action) {
      case "request-upload": {
        const res = await requestOriginalUpload({
          contractId,
          role,
          fileName: body.fileName ?? "asset.bin",
          contentType: body.contentType ?? "application/octet-stream",
          fileSizeBytes: body.fileSizeBytes ?? 0,
        });
        return NextResponse.json(res);
      }

      case "confirm-watermark": {
        if (!body.versionId) {
          return NextResponse.json({ error: "versionId wajib diisi." }, { status: 400 });
        }
        const snapshot = await confirmAndWatermarkVersion({
          contractId,
          role,
          versionId: body.versionId,
        });
        return NextResponse.json(snapshot);
      }

      case "request-voice-note-upload": {
        const res = await requestVoiceNoteUpload({
          contractId,
          role,
          contentType: body.contentType ?? "audio/webm",
        });
        return NextResponse.json(res);
      }

      case "add-comment": {
        if (!body.versionId || (!body.body?.trim() && !body.voiceNoteKey)) {
          return NextResponse.json(
            { error: "versionId dan isi komentar atau voice note wajib diisi." },
            { status: 400 }
          );
        }
        const snapshot = await addReviewComment({
          contractId,
          role,
          versionId: body.versionId,
          body: body.body ?? "",
          timestampSec: body.timestampSec ?? null,
          endTimestampSec: body.endTimestampSec ?? null,
          posX: body.posX ?? null,
          posY: body.posY ?? null,
          annotations: body.annotations ?? [],
          voiceNoteKey: body.voiceNoteKey ?? null,
          voiceNoteDurationSec: body.voiceNoteDurationSec ?? null,
        });
        return NextResponse.json(snapshot);
      }

      case "delete-comment": {
        if (!body.commentId) {
          return NextResponse.json({ error: "commentId wajib diisi." }, { status: 400 });
        }
        const snapshot = await deleteReviewComment({
          contractId,
          role,
          commentId: body.commentId,
        });
        return NextResponse.json(snapshot);
      }

      case "submit-revision": {
        const res = await submitRevisionRound({ contractId, role });
        return NextResponse.json(res);
      }

      case "respond-change-order": {
        const snapshot = await respondChangeOrder({
          contractId,
          role,
          accept: Boolean(body.accept),
        });
        return NextResponse.json(snapshot);
      }

      case "approve": {
        const snapshot = await approveFinalVersion({ contractId, role });
        return NextResponse.json(snapshot);
      }

      case "simulate-reset": {
        const snapshot = await simulateCommerceAction({
          contractId,
          action: "reset",
          category: body.category,
          role,
        });
        return NextResponse.json(snapshot);
      }

      case "simulate-pay-final": {
        const snapshot = await simulateCommerceAction({
          contractId,
          action: "pay-final",
          role,
        });
        return NextResponse.json(snapshot);
      }

      default:
        return NextResponse.json({ error: "Action tidak dikenal." }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Terjadi kesalahan.";
    const status = message.startsWith("FORBIDDEN") ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

