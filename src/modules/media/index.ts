import { randomUUID } from "node:crypto";
import {
  CommerceSeam,
  getOrCreateContract,
  resetContractStore,
  updateContract,
  mutateAllContracts,
} from "@/modules/media/adapters/commerce-stub.adapter";
import {
  deleteObjects,
  headObjectSize,
  presignGetObject,
  presignPutObject,
} from "@/modules/media/adapters/r2-storage.adapter";
import { runAutoWatermarkPipeline } from "@/modules/media/domain/watermark-pipeline";
import { bundleCleanVersionsToZip } from "@/modules/media/domain/zip-packager";
import type {
  AnnotationShape,
  AssetCategory,
  AssetVersion,
  ContractSnapshot,
  SafeAssetVersionView,
  UserRole,
} from "@/modules/media/types";

function assertRole(role: UserRole, allowed: UserRole[]) {
  if (!allowed.includes(role)) {
    throw new Error(`FORBIDDEN: Role ${role} tidak diizinkan melakukan aksi ini.`);
  }
}

async function sanitizeVersionForRole(
  v: AssetVersion,
  role: UserRole
): Promise<SafeAssetVersionView> {
  const previewUrl = v.previewKey
    ? await presignGetObject({ key: v.previewKey, expiresInSec: 1800 })
    : null;

  return {
    id: v.id,
    versionNumber: v.versionNumber,
    fileName: v.fileName,
    previewUrl,
    previewSizeBytes: v.previewSizeBytes,
    ...(role !== "CLIENT" ? { originalSizeBytes: v.originalSizeBytes } : {}),
    status: v.status,
    createdAt: v.createdAt,
  };
}

export async function getContractSnapshot(
  contractId: string,
  role: UserRole
): Promise<ContractSnapshot> {
  const contract = await getOrCreateContract(contractId);
  const versions = await Promise.all(
    contract.versions
      .filter((v) => v.status !== "UPLOADING" && v.status !== "FAILED")
      .map((v) => sanitizeVersionForRole(v, role))
  );

  // EDITOR & PM hanya melihat komentar yang sudah dikunci (Submit Revisi) oleh CLIENT
  const visibleComments =
    role === "CLIENT"
      ? contract.comments
      : contract.comments.filter((c) => c.locked);

  const comments = await Promise.all(
    visibleComments.map(async (c) => {
      const voiceNoteUrl = c.voiceNoteKey
        ? await presignGetObject({ key: c.voiceNoteKey, expiresInSec: 1800 })
        : null;
      return {
        ...c,
        voiceNoteKey: undefined,
        voiceNoteUrl,
      };
    })
  );

  const comments = await Promise.all(
    contract.comments.map(async (c) => {
      const voiceNoteUrl = c.voiceNoteKey
        ? await presignGetObject({ key: c.voiceNoteKey, expiresInSec: 1800 })
        : null;
      return {
        ...c,
        voiceNoteKey: undefined,
        voiceNoteUrl,
      };
    })
  );

  return {
    id: contract.id,
    title: contract.title,
    category: contract.category,
    status: contract.status,
    remainingQuota: contract.remainingQuota,
    currentRoundNumber: contract.currentRoundNumber,
    changeOrderPending: contract.changeOrderPending,
    changeOrderAmount: contract.changeOrderAmount,
    finalInvoicePaid: contract.finalInvoicePaid,
    zipReady: Boolean(contract.zipArchiveKey),
    activeVersionId: contract.activeVersionId,
    versions,
    rounds: contract.rounds,
    comments,
  };
}

export async function requestOriginalUpload(params: {
  contractId: string;
  role: UserRole;
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
}): Promise<{ versionId: string; versionNumber: number; putUrl: string }> {
  assertRole(params.role, ["EDITOR", "PM"]);

  const contract = await getOrCreateContract(params.contractId);
  if (contract.status === "APPROVED" || contract.status === "COMPLETED") {
    throw new Error("Kontrak sudah selesai/disetujui, tidak dapat mengunggah versi baru.");
  }

  const nextVersionNumber = contract.versions.filter((v) => v.status !== "FAILED").length + 1;
  const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const versionId = `ver_${randomUUID().slice(0, 8)}`;
  const originalKey = `media/originals/${params.contractId}/v${nextVersionNumber}_${Date.now()}_${safeName}`;

  const putUrl = await presignPutObject({
    key: originalKey,
    contentType: params.contentType,
    expiresInSec: 900,
  });

  await updateContract(params.contractId, (c) => {
    c.versions.push({
      id: versionId,
      contractId: params.contractId,
      versionNumber: nextVersionNumber,
      fileName: params.fileName,
      originalKey,
      previewKey: null,
      originalSizeBytes: params.fileSizeBytes,
      previewSizeBytes: null,
      status: "UPLOADING",
      createdAt: new Date().toISOString(),
    });
  });

  return { versionId, versionNumber: nextVersionNumber, putUrl };
}

export async function confirmAndWatermarkVersion(params: {
  contractId: string;
  role: UserRole;
  versionId: string;
}): Promise<ContractSnapshot> {
  assertRole(params.role, ["EDITOR", "PM"]);

  const contract = await getOrCreateContract(params.contractId);
  const target = contract.versions.find((v) => v.id === params.versionId);
  if (!target) {
    throw new Error("Versi tidak ditemukan.");
  }

  const actualSize = await headObjectSize(target.originalKey);
  if (actualSize <= 0) {
    throw new Error("File asli di R2 kosong atau belum selesai diunggah.");
  }

  await updateContract(params.contractId, (c) => {
    const v = c.versions.find((item) => item.id === params.versionId);
    if (v) v.status = "WATERMARKING";
  });

  try {
    const wm = await runAutoWatermarkPipeline({
      contractId: params.contractId,
      versionNumber: target.versionNumber,
      originalKey: target.originalKey,
      category: contract.category,
    });

    await updateContract(params.contractId, (c) => {
      for (const item of c.versions) {
        if (item.id === params.versionId) {
          item.previewKey = wm.previewKey;
          item.originalSizeBytes = wm.originalSizeBytes;
          item.previewSizeBytes = wm.previewSizeBytes;
          item.status = "IN_REVIEW";
        } else if (item.status === "IN_REVIEW") {
          item.status = "ARCHIVED";
        }
      }
      c.activeVersionId = params.versionId;
      c.status = "IN_REVIEW";

      // Pastikan ada ronde OPEN untuk versi baru ini
      const hasOpen = c.rounds.some((r) => r.status === "OPEN");
      if (!hasOpen) {
        c.rounds.push({
          roundNumber: c.currentRoundNumber,
          status: "OPEN",
          isPaidAddOn: false,
          submittedAt: null,
        });
      }
    });
  } catch (err) {
    await updateContract(params.contractId, (c) => {
      const v = c.versions.find((item) => item.id === params.versionId);
      if (v) v.status = "FAILED";
    });
    throw err;
  }

  return getContractSnapshot(params.contractId, params.role);
}

export async function requestVoiceNoteUpload(params: {
  contractId: string;
  role: UserRole;
  contentType: string;
}): Promise<{ voiceNoteKey: string; putUrl: string }> {
  const contract = await getOrCreateContract(params.contractId);
  if (contract.status !== "IN_REVIEW") {
    throw new Error("Voice note hanya dapat diunggah saat status IN_REVIEW.");
  }
  const safeType = params.contentType.startsWith("audio/")
    ? params.contentType
    : "audio/webm";
  const voiceNoteKey = `media/voice-notes/${params.contractId}/${Date.now()}_${randomUUID().slice(0, 6)}.webm`;
  const putUrl = await presignPutObject({
    key: voiceNoteKey,
    contentType: safeType,
    expiresInSec: 300,
  });
  return { voiceNoteKey, putUrl };
}

export async function addReviewComment(params: {
  contractId: string;
  role: UserRole;
  versionId: string;
  body: string;
  timestampSec?: number | null;
  endTimestampSec?: number | null;
  posX?: number | null;
  posY?: number | null;
  annotations?: AnnotationShape[];
  voiceNoteKey?: string | null;
  voiceNoteDurationSec?: number | null;
}): Promise<ContractSnapshot> {
  const trimmed = params.body.trim();
  const hasVoiceNote = Boolean(params.voiceNoteKey);
  if (!trimmed && !hasVoiceNote) {
    throw new Error("Isi komentar atau voice note tidak boleh kosong.");
  }

  const finalBody =
    trimmed ||
    `Catatan Suara (${Math.max(1, Math.round(params.voiceNoteDurationSec ?? 0))} dtk)`;

  const startSec = params.timestampSec ?? null;
  let endSec = params.endTimestampSec ?? null;
  if (startSec !== null && endSec !== null && endSec < startSec) {
    endSec = startSec;
  }

  await updateContract(params.contractId, (c) => {
    if (c.status !== "IN_REVIEW") {
      throw new Error("Komentar terkunci — hanya bisa menambahkan komentar saat status IN_REVIEW.");
    }
    if (c.activeVersionId !== params.versionId) {
      throw new Error("Komentar hanya dapat ditambahkan pada versi aktif terbaru.");
    }
    const openRound = c.rounds.find(
      (r) => r.roundNumber === c.currentRoundNumber && r.status === "OPEN"
    );
    if (!openRound) {
      throw new Error("Ronde revisi sudah dikunci. Menunggu versi perbaikan dari Editor.");
    }

    const list = params.annotations ?? [];
    const first = list[0];
    const firstPt =
      first?.type === "freehand"
        ? first.points[0] ?? null
        : first?.type === "arrow" || first?.type === "line"
          ? { x: first.x1, y: first.y1 }
          : first
            ? { x: first.x, y: first.y }
            : null;

    c.comments.push({
      id: `cmt_${randomUUID().slice(0, 8)}`,
      contractId: params.contractId,
      versionId: params.versionId,
      roundNumber: c.currentRoundNumber,
      authorRole: params.role,
      body: finalBody,
      timestampSec: startSec,
      endTimestampSec: endSec,
      posX: params.posX ?? firstPt?.x ?? null,
      posY: params.posY ?? firstPt?.y ?? null,
      annotations: list,
      voiceNoteKey: params.voiceNoteKey ?? null,
      voiceNoteDurationSec: params.voiceNoteDurationSec ?? null,
      locked: false,
      createdAt: new Date().toISOString(),
    });
  });

  return getContractSnapshot(params.contractId, params.role);
}

export async function deleteReviewComment(params: {
  contractId: string;
  role: UserRole;
  commentId: string;
}): Promise<ContractSnapshot> {
  assertRole(params.role, ["CLIENT"]);

  let voiceKeyToDelete: string | null = null;
  await updateContract(params.contractId, (c) => {
    if (c.status !== "IN_REVIEW") {
      throw new Error("Komentar hanya dapat dihapus saat fase IN_REVIEW.");
    }
    const idx = c.comments.findIndex((item) => item.id === params.commentId);
    if (idx === -1) {
      throw new Error("Komentar tidak ditemukan.");
    }
    const target = c.comments[idx];
    if (target.locked) {
      throw new Error("Komentar yang sudah disubmit tidak dapat dihapus.");
    }
    voiceKeyToDelete = target.voiceNoteKey ?? null;
    c.comments.splice(idx, 1);
  });

  if (voiceKeyToDelete) {
    await deleteObjects(voiceKeyToDelete).catch(() => undefined);
  }

  return getContractSnapshot(params.contractId, params.role);
}

export async function submitRevisionRound(params: {
  contractId: string;
  role: UserRole;
}): Promise<{ outcome: "QUOTA_DEDUCTED" | "CHANGE_ORDER_REQUIRED"; snapshot: ContractSnapshot }> {
  assertRole(params.role, ["CLIENT"]);

  const current = await getOrCreateContract(params.contractId);
  const draftComments = current.comments.filter(
    (c) => c.roundNumber === current.currentRoundNumber && !c.locked
  );
  if (draftComments.length === 0) {
    throw new Error("Tambahkan minimal 1 komentar revisi sebelum Submit Revisi.");
  }

  const { outcome } = await CommerceSeam.deductQuotaOrTriggerChangeOrder(params.contractId);

  if (outcome === "QUOTA_DEDUCTED") {
    await updateContract(params.contractId, (c) => {
      for (const cmt of c.comments) {
        if (cmt.roundNumber === c.currentRoundNumber) {
          cmt.locked = true;
        }
      }
      const round = c.rounds.find((r) => r.roundNumber === c.currentRoundNumber);
      if (round) {
        round.status = "LOCKED_SUBMITTED";
        round.submittedAt = new Date().toISOString();
      }
      c.currentRoundNumber += 1;
    });
  }

  return {
    outcome,
    snapshot: await getContractSnapshot(params.contractId, params.role),
  };
}

export async function respondChangeOrder(params: {
  contractId: string;
  role: UserRole;
  accept: boolean;
}): Promise<ContractSnapshot> {
  assertRole(params.role, ["CLIENT"]);

  await updateContract(params.contractId, (c) => {
    if (!c.changeOrderPending) {
      throw new Error("Tidak ada Change Order yang menunggu persetujuan.");
    }
    c.changeOrderPending = false;
    if (params.accept) {
      for (const cmt of c.comments) {
        if (cmt.roundNumber === c.currentRoundNumber) {
          cmt.locked = true;
        }
      }
      const round = c.rounds.find((r) => r.roundNumber === c.currentRoundNumber);
      if (round) {
        round.status = "LOCKED_SUBMITTED";
        round.isPaidAddOn = true;
        round.submittedAt = new Date().toISOString();
      }
      c.currentRoundNumber += 1;
      c.status = "REVISION_IN_PROGRESS";
    }
  });

  return getContractSnapshot(params.contractId, params.role);
}

export async function approveFinalVersion(params: {
  contractId: string;
  role: UserRole;
}): Promise<ContractSnapshot> {
  assertRole(params.role, ["CLIENT"]);

  const contract = await getOrCreateContract(params.contractId);
  if (contract.status !== "IN_REVIEW" || !contract.activeVersionId) {
    throw new Error("Approve hanya dapat dilakukan saat status IN_REVIEW.");
  }

  // Kemas semua versi asli (v1..vN) tanpa watermark menjadi 1 file ZIP di R2
  const { zipKey } = await bundleCleanVersionsToZip({
    contractId: params.contractId,
    versions: contract.versions,
  });

  // verifikasi file zip
  const zipSize = await headObjectSize(zipKey);
  if (zipSize <= 0) {
    throw new Error("File ZIP kosong atau belum selesai diunggah.");
  }

  await updateContract(params.contractId, (c) => {
    for (const v of c.versions) {
      if (v.id === c.activeVersionId) {
        v.status = "APPROVED";
      }
    }
    c.zipArchiveKey = zipKey;
    c.status = c.finalInvoicePaid ? "COMPLETED" : "APPROVED";
  });

  //
  const originalKeyToPrune = contract.versions
    .filter((v) => v.status !== "UPLOADING" && v.status !== "FAILED")
    .map((v) => v.originalKey);

  try {
    await deleteObjects(originalKeyToPrune);
  } catch (error) {
    console.log("Error Deleting Original", error);
  }

  return getContractSnapshot(params.contractId, params.role);
}

export async function getProtectedZipDownloadUrl(params: {
  contractId: string;
  role: UserRole;
}): Promise<{ downloadUrl: string }> {
  assertRole(params.role, ["CLIENT", "PM"]);
  const contract = await CommerceSeam.assertCanDownloadMaster(params.contractId);
  const downloadUrl = await presignGetObject({
    key: contract.zipArchiveKey!,
    expiresInSec: 300,
    downloadFileName: `${contract.id}_deliverables_clean.zip`,
  });
  return { downloadUrl };
}

/**
 * Helper khusus simulasi sebelum Modul 2 (Midtrans & Order Form) dibangun.
 */
export async function simulateCommerceAction(params: {
  contractId: string;
  action: "reset" | "pay-final";
  category?: AssetCategory;
  role: UserRole;
}): Promise<ContractSnapshot> {
  if (params.action === "reset") {
    await resetContractStore(params.contractId, params.category ?? "IMAGE");
  } else if (params.action === "pay-final") {
    await updateContract(params.contractId, (c) => {
      c.finalInvoicePaid = true;
      if (c.status === "APPROVED" && c.zipArchiveKey) {
        c.status = "COMPLETED";
      }
    });
  }
  return getContractSnapshot(params.contractId, params.role);
}

export async function cleanupOrphanUploads(maxAgeHours = 2): Promise<{
  deletedKeys: string[];
}> {
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const keysToDelete: string[] = [];

  await mutateAllContracts((store) => {
    for (const contract of Object.values(store)) {
      const keptVersions = [];

      for (const v of contract.versions) {
        const createdAtMs = Date.parse(v.createdAt);
        const isStuckUploading = v.status === "UPLOADING" && createdAtMs < cutoffMs;
        const isFailed = v.status === "FAILED";

        if (isStuckUploading || isFailed) {
          keysToDelete.push(v.originalKey);
          if (v.previewKey) keysToDelete.push(v.previewKey);
        } else {
          keptVersions.push(v);
        }
      }

      contract.versions = keptVersions;
    }
  });

  if (keysToDelete.length > 0) {
    await deleteObjects(keysToDelete).catch((err) => {
      console.error("Gagal menghapus orphan keys di R2:", err);
    });
  }

  return { deletedKeys: keysToDelete };
}
