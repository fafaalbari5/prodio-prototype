"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AnnotationTool,
  formatTimecode,
  MultiFormatReviewer,
} from "@/modules/media/components/MultiFormatReviewer";
import { VersionComparisonPlayer } from "@/modules/media/components/VersionComparisonPlayer";
import { pauseOtherMediaElements } from "@/modules/media/utils/media-exclusivity";
import type {
  AnnotationShape,
  AssetCategory,
  ContractSnapshot,
  UserRole,
} from "@/modules/media/types";

const CONTRACT_ID = "demo-contract-01";

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(1)} ${units[idx]}`;
}

export default function Modul1MediaWorkspacePage() {
  const [role, setRole] = useState<UserRole>("EDITOR");
  const [snapshot, setSnapshot] = useState<ContractSnapshot | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareLeftId, setCompareLeftId] = useState<string | null>(null);

  // Upload state (EDITOR)
  const [file, setFile] = useState<File | null>(null);
  const [uploadStage, setUploadStage] = useState<"idle" | "uploading" | "watermarking">("idle");
  const [uploadPct, setUploadPct] = useState(0);

  // Review / Annotation state
  const [commentBody, setCommentBody] = useState("");
  const [currentSec, setCurrentSec] = useState(0);
  const [pendingRange, setPendingRange] = useState<{ start: number; end: number } | null>(null);
  const [isDrawingActive, setIsDrawingActive] = useState(false);
  const [annotationTool, setAnnotationTool] = useState<AnnotationTool>("freehand");
  const [annotationColor, setAnnotationColor] = useState<string>("#f97316");
  const [pendingAnnotations, setPendingAnnotations] = useState<AnnotationShape[]>([]);
  const [redoStack, setRedoStack] = useState<AnnotationShape[]>([]);
  const [seekRequest, setSeekRequest] = useState<{
    sec: number;
    pause?: boolean;
    nonce: number;
  } | null>(null);

  // Voice Note state (max 30s ala WhatsApp)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [voiceNoteBlob, setVoiceNoteBlob] = useState<Blob | null>(null);
  const [voiceNotePreviewUrl, setVoiceNotePreviewUrl] = useState<string | null>(null);
  const [voiceNoteDuration, setVoiceNoteDuration] = useState(0);

  // Feedback / Busy
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "info" | "error"; text: string } | null>(null);

  const apiCall = useCallback(
    async <T,>(url: string, options?: RequestInit): Promise<T> => {
      const res = await fetch(url, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          "x-demo-role": role,
          ...(options?.headers ?? {}),
        },
      });
      const data = (await res.json()) as T & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      return data;
    },
    [role]
  );

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/media/contracts/${CONTRACT_ID}`, {
      headers: { "x-demo-role": role },
    })
      .then(async (res) => {
        const data = (await res.json()) as ContractSnapshot & { error?: string };
        if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setSnapshot(data);
        setSelectedVersionId((prev) =>
          prev && data.versions.some((v) => v.id === prev) ? prev : data.activeVersionId
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBanner({
          type: "error",
          text: err instanceof Error ? err.message : "Gagal memuat kontrak.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [role]);

  const viewingVersion = useMemo(() => {
    if (!snapshot) return null;
    return (
      snapshot.versions.find((v) => v.id === selectedVersionId) ??
      snapshot.versions[snapshot.versions.length - 1] ??
      null
    );
  }, [snapshot, selectedVersionId]);

  const compareLeftVersion = useMemo(() => {
    if (!snapshot || snapshot.versions.length < 2) return null;
    return (
      snapshot.versions.find((v) => v.id === compareLeftId) ??
      snapshot.versions[0] ??
      null
    );
  }, [snapshot, compareLeftId]);

  const isViewingActive = Boolean(
    snapshot && viewingVersion && viewingVersion.id === snapshot.activeVersionId
  );

  const canAnnotate = Boolean(
    snapshot &&
      role === "CLIENT" &&
      snapshot.status === "IN_REVIEW" &&
      isViewingActive &&
      !snapshot.changeOrderPending
  );

  const viewingComments = useMemo(() => {
    if (!snapshot || !viewingVersion) return [];
    return snapshot.comments.filter((c) => c.versionId === viewingVersion.id);
  }, [snapshot, viewingVersion]);

  const draftCommentsCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.comments.filter(
      (c) => c.roundNumber === snapshot.currentRoundNumber && !c.locked
    ).length;
  }, [snapshot]);

  const handleUploadAndWatermark = async () => {
    if (!file || !snapshot) return;
    setBanner(null);

    try {
      setUploadStage("uploading");
      setUploadPct(0);

      const presign = await apiCall<{ versionId: string; versionNumber: number; putUrl: string }>(
        `/api/media/contracts/${CONTRACT_ID}`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "request-upload",
            fileName: file.name,
            contentType: file.type || "application/octet-stream",
            fileSizeBytes: file.size,
          }),
        }
      );

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", presign.putUrl);
        xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) setUploadPct(Math.round((ev.loaded / ev.total) * 100));
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error(`Upload ke R2 gagal (HTTP ${xhr.status}).`));
        };
        xhr.onerror = () => reject(new Error("Network/CORS error saat upload ke R2."));
        xhr.send(file);
      });

      setUploadStage("watermarking");
      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({
          action: "confirm-watermark",
          versionId: presign.versionId,
        }),
      });

      setSnapshot(updated);
      setSelectedVersionId(updated.activeVersionId);
      setFile(null);
      setBanner({
        type: "info",
        text: `v${presign.versionNumber} berhasil diunggah (asli) & diproses Auto-Watermark untuk Klien!`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Upload gagal.",
      });
    } finally {
      setUploadStage("idle");
    }
  };

  const handleCommitAnnotation = (shape: AnnotationShape) => {
    setPendingAnnotations((prev) => [...prev, shape]);
    setRedoStack([]);
  };

  const handleUndoAnnotation = () => {
    setPendingAnnotations((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, last]);
      return prev.slice(0, -1);
    });
  };

  const handleRedoAnnotation = () => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setPendingAnnotations((a) => [...a, last]);
      return prev.slice(0, -1);
    });
  };

  const clearVoiceNote = () => {
    if (voiceNotePreviewUrl) {
      URL.revokeObjectURL(voiceNotePreviewUrl);
    }
    setVoiceNoteBlob(null);
    setVoiceNotePreviewUrl(null);
    setVoiceNoteDuration(0);
  };

  const stopVoiceRecording = () => {
    if (voiceTimerRef.current) {
      clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecordingVoice(false);
  };

  const startVoiceRecording = async () => {
    setBanner(null);
    clearVoiceNote();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      let elapsed = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        setVoiceNoteBlob(blob);
        setVoiceNotePreviewUrl(URL.createObjectURL(blob));
        setVoiceNoteDuration(Math.max(1, elapsed));
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingVoice(true);
      setRecordingSec(0);

      voiceTimerRef.current = setInterval(() => {
        elapsed += 1;
        setRecordingSec(elapsed);
        if (elapsed >= 30) {
          stopVoiceRecording();
        }
      }, 1000);
    } catch {
      setBanner({
        type: "error",
        text: "Izin mikrofon ditolak atau perangkat audio tidak tersedia.",
      });
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingVersion || (!commentBody.trim() && !voiceNoteBlob) || !snapshot) return;
    setBusyAction("comment");
    setBanner(null);

    const startSec =
      snapshot.category === "IMAGE"
        ? null
        : pendingRange
        ? pendingRange.start
        : Math.floor(currentSec);
    const endSec =
      snapshot.category === "IMAGE" || !pendingRange ? null : pendingRange.end;

    const first = pendingAnnotations[0];
    const anchorPt =
      first?.type === "freehand"
        ? first.points[0] ?? null
        : first?.type === "arrow" || first?.type === "line"
        ? { x: first.x1, y: first.y1 }
        : first
        ? { x: first.x, y: first.y }
        : null;

    try {
      let uploadedVoiceKey: string | null = null;
      if (voiceNoteBlob) {
        const presignVoice = await apiCall<{ voiceNoteKey: string; putUrl: string }>(
          `/api/media/contracts/${CONTRACT_ID}`,
          {
            method: "POST",
            body: JSON.stringify({
              action: "request-voice-note-upload",
              contentType: voiceNoteBlob.type || "audio/webm",
            }),
          }
        );

        const putRes = await fetch(presignVoice.putUrl, {
          method: "PUT",
          headers: { "Content-Type": voiceNoteBlob.type || "audio/webm" },
          body: voiceNoteBlob,
        });
        if (!putRes.ok) {
          throw new Error(`Upload voice note ke R2 gagal (HTTP ${putRes.status}).`);
        }
        uploadedVoiceKey = presignVoice.voiceNoteKey;
      }

      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({
          action: "add-comment",
          versionId: viewingVersion.id,
          body: commentBody,
          timestampSec: startSec,
          endTimestampSec: endSec,
          posX: snapshot.category === "AUDIO" ? null : anchorPt?.x ?? null,
          posY: snapshot.category === "AUDIO" ? null : anchorPt?.y ?? null,
          annotations: snapshot.category === "AUDIO" ? [] : pendingAnnotations,
          voiceNoteKey: uploadedVoiceKey,
          voiceNoteDurationSec: uploadedVoiceKey ? voiceNoteDuration : null,
        }),
      });
      setSnapshot(updated);
      setCommentBody("");
      setPendingAnnotations([]);
      setRedoStack([]);
      setPendingRange(null);
      setIsDrawingActive(false);
      clearVoiceNote();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal menambah komentar.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    setBusyAction("delete-comment");
    setBanner(null);
    try {
      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({ action: "delete-comment", commentId }),
      });
      setSnapshot(updated);
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal menghapus komentar.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitRevision = async () => {
    setBusyAction("submit-revision");
    setBanner(null);
    try {
      const res = await apiCall<{
        outcome: "QUOTA_DEDUCTED" | "CHANGE_ORDER_REQUIRED";
        snapshot: ContractSnapshot;
      }>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({ action: "submit-revision" }),
      });
      setSnapshot(res.snapshot);
      setBanner({
        type: "info",
        text:
          res.outcome === "QUOTA_DEDUCTED"
            ? "Revisi disubmit! Kuota dipotong 1 & komentar ronde ini dikunci."
            : "Kuota revisi gratis habis (0)! Change Order diterbitkan.",
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Gagal submit revisi.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRespondChangeOrder = async (accept: boolean) => {
    setBusyAction("change-order");
    setBanner(null);
    try {
      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({ action: "respond-change-order", accept }),
      });
      setSnapshot(updated);
      setBanner({
        type: "info",
        text: accept
          ? "Change Order disetujui! Ronde revisi tambahan dibuka untuk Editor."
          : "Change Order ditolak. Klien tetap pada status IN_REVIEW.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Gagal." });
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprove = async () => {
    setBusyAction("approve");
    setBanner(null);
    try {
      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({ action: "approve" }),
      });
      setSnapshot(updated);
      setBanner({
        type: "info",
        text: "Versi final di-Approve! Semua versi file asli tanpa watermark telah dikemas menjadi 1 file ZIP di R2 (masih terkunci hingga pelunasan PAID).",
      });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Gagal approve." });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadZip = async () => {
    setBusyAction("download-zip");
    setBanner(null);
    try {
      const res = await apiCall<{ downloadUrl: string }>(
        `/api/media/contracts/${CONTRACT_ID}/download-zip`
      );
      window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Unduhan ditolak oleh Auto-Release Guard.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleReset = async (category: AssetCategory) => {
    setBusyAction("reset");
    setBanner(null);
    setCompareMode(false);
    setSelectedVersionId(null);
    try {
      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({ action: "simulate-reset", category }),
      });
      setSnapshot(updated);
      setBanner({
        type: "info",
        text: `Kontrak di-reset ke kategori ${category} (Kuota: 3x).`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Reset gagal." });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulatePayFinal = async () => {
    setBusyAction("pay");
    setBanner(null);
    try {
      const updated = await apiCall<ContractSnapshot>(`/api/media/contracts/${CONTRACT_ID}`, {
        method: "POST",
        body: JSON.stringify({ action: "simulate-pay-final" }),
      });
      setSnapshot(updated);
      setBanner({
        type: "info",
        text: "Simulasi Webhook Midtrans: Pelunasan PAID! Tombol Download ZIP bersih sekarang terbuka.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err instanceof Error ? err.message : "Gagal." });
    } finally {
      setBusyAction(null);
    }
  };

  const acceptMap: Record<AssetCategory, string> = {
    IMAGE: "image/png,image/jpeg,image/webp",
    VIDEO: "video/mp4,video/quicktime,video/webm",
    AUDIO: "audio/mpeg,audio/wav,audio/mp3,audio/ogg",
  };

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-5 py-6">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Header & Role / Category Switcher */}
        <header className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-wider text-amber-400">
                Modul 1 — Media &amp; Auto-Watermark
              </span>
              {snapshot && (
                <>
                  <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-xs font-mono text-emerald-300">
                    {snapshot.status}
                  </span>
                  <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-xs font-mono text-zinc-300">
                    Kategori: {snapshot.category}
                  </span>
                  <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-xs font-mono text-amber-300">
                    Sisa Kuota: {snapshot.remainingQuota}/3
                  </span>
                </>
              )}
            </div>
            <h1 className="text-lg font-semibold">
              {snapshot?.title ?? "Memuat kontrak..."}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400">Role:</span>
            {(["EDITOR", "CLIENT", "PM"] as UserRole[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`rounded px-2.5 py-1 text-xs font-semibold ${
                  role === r ? "bg-amber-500 text-zinc-950" : "bg-zinc-800 text-zinc-300"
                }`}
              >
                {r}
              </button>
            ))}

            <span className="text-xs text-zinc-500 ml-2">Reset Kategori:</span>
            {(["IMAGE", "VIDEO", "AUDIO"] as AssetCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleReset(cat)}
                className="rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                {cat}
              </button>
            ))}
          </div>
        </header>

        {banner && (
          <div
            className={`rounded-md border px-4 py-2.5 text-sm ${
              banner.type === "error"
                ? "border-red-800 bg-red-950/60 text-red-200"
                : "border-amber-500/40 bg-amber-500/10 text-amber-200"
            }`}
          >
            {banner.text}
          </div>
        )}

        {/* Panel Upload Editor (hanya tampil untuk EDITOR/PM saat produksi/revisi/review) */}
        {snapshot && (role === "EDITOR" || role === "PM") && snapshot.status !== "COMPLETED" && (
          <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium">
                Upload Versi v{snapshot.versions.length + 1} (File Asli Tanpa Watermark → Auto-Watermark Preview)
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept={acceptMap[snapshot.category]}
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="text-xs text-zinc-300 file:mr-3 file:rounded file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-zinc-100"
                />
                <button
                  type="button"
                  disabled={!file || uploadStage !== "idle"}
                  onClick={handleUploadAndWatermark}
                  className="rounded bg-amber-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                >
                  {uploadStage === "uploading"
                    ? `Uploading Asli (${uploadPct}%)...`
                    : uploadStage === "watermarking"
                    ? "Menjalankan Auto-Watermark..."
                    : `Upload v${snapshot.versions.length + 1} & Proses Watermark`}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Change Order Alert */}
        {snapshot?.changeOrderPending && (
          <section className="rounded-lg border border-orange-500/60 bg-orange-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-orange-300">
                Kuota Revisi 3x Habis — Change Order Diperlukan
              </h3>
              <p className="text-xs text-zinc-300">
                Tambahan 1 ronde revisi dikenakan biaya Rp {snapshot.changeOrderAmount.toLocaleString("id-ID")}.
              </p>
            </div>
            {role === "CLIENT" && (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleRespondChangeOrder(true)}
                  className="rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950"
                >
                  Setuju &amp; Buka Ronde Baru
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleRespondChangeOrder(false)}
                  className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300"
                >
                  Tolak
                </button>
              </div>
            )}
          </section>
        )}

        {/* Banner Finalisasi & Auto-Release ZIP */}
        {snapshot && (snapshot.status === "APPROVED" || snapshot.status === "COMPLETED") && (
          <section className="rounded-lg border border-emerald-700/60 bg-emerald-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-emerald-300">
                {snapshot.status === "COMPLETED"
                  ? "Pelunasan Terverifikasi (PAID) — Paket ZIP Clean Siap Diunduh"
                  : "Versi Final Di-Approve — Menunggu Pelunasan Midtrans"}
              </h3>
              <p className="text-xs text-zinc-300">
                Paket ZIP berisi seluruh {snapshot.versions.length} versi file asli tanpa watermark &amp; resolusi penuh.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!snapshot.finalInvoicePaid && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleSimulatePayFinal}
                  className="rounded bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
                >
                  Simulasi Bayar Pelunasan (PAID)
                </button>
              )}
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleDownloadZip}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold ${
                  snapshot.finalInvoicePaid
                    ? "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
                    : "bg-zinc-800 text-zinc-300 border border-zinc-700"
                }`}
              >
                {snapshot.finalInvoicePaid
                  ? "Download ZIP (Clean Full-Res)"
                  : "Tes Download ZIP (Terkunci 403)"}
              </button>
            </div>
          </section>
        )}

        {/* Workspace Review & Comparison */}
        {snapshot && (
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-3">
              {/* Tab Versi v1, v2, v3 + Tombol Compare */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-zinc-400 mr-1">Versi:</span>
                  {snapshot.versions.length === 0 ? (
                    <span className="text-xs font-mono text-zinc-500">
                      Belum ada versi diunggah
                    </span>
                  ) : (
                    snapshot.versions.map((v) => {
                      const isSelected = viewingVersion?.id === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            setSelectedVersionId(v.id);
                            setCompareMode(false);
                          }}
                          className={`rounded px-2.5 py-1 text-xs font-mono ${
                            isSelected
                              ? "bg-amber-500 text-zinc-950 font-semibold"
                              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                          }`}
                        >
                          v{v.versionNumber}
                          {v.id === snapshot.activeVersionId ? " (Aktif)" : ""}
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {snapshot.versions.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setCompareMode((m) => !m)}
                      className={`rounded px-3 py-1 text-xs font-medium ${
                        compareMode
                          ? "bg-amber-500 text-zinc-950"
                          : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                      }`}
                    >
                      {compareMode ? "Tutup Perbandingan" : "Bandingkan Versi"}
                    </button>
                  )}

                  {role === "CLIENT" &&
                    snapshot.status === "IN_REVIEW" &&
                    isViewingActive && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleApprove}
                        className="rounded bg-emerald-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                      >
                        Approve Final
                      </button>
                    )}
                </div>
              </div>

              {/* Player / Comparison */}
              {!viewingVersion ? (
                <div className="aspect-video w-full rounded-lg border border-zinc-800 bg-black flex items-center justify-center text-sm text-zinc-500">
                  Pilih role EDITOR di kanan atas lalu unggah file asli untuk memulai.
                </div>
              ) : compareMode && compareLeftVersion ? (
                <VersionComparisonPlayer
                  category={snapshot.category}
                  versions={snapshot.versions}
                  leftVersion={compareLeftVersion}
                  rightVersion={viewingVersion}
                  onChangeLeft={setCompareLeftId}
                  onChangeRight={setSelectedVersionId}
                  onClose={() => setCompareMode(false)}
                />
              ) : (
                <MultiFormatReviewer
                  category={snapshot.category}
                  version={viewingVersion}
                  comments={viewingComments}
                  canAnnotate={canAnnotate}
                  isDrawingActive={isDrawingActive}
                  annotationTool={annotationTool}
                  annotationColor={annotationColor}
                  pendingAnnotations={pendingAnnotations}
                  onCommitAnnotation={handleCommitAnnotation}
                  pendingRange={pendingRange}
                  onSetPendingRange={setPendingRange}
                  onTimeUpdateExternal={setCurrentSec}
                  seekRequest={seekRequest}
                />
              )}

              {viewingVersion && (
                <div className="flex flex-wrap gap-4 text-xs font-mono text-zinc-400">
                  <span>Preview (Watermarked): {formatBytes(viewingVersion.previewSizeBytes ?? 0)}</span>
                  {role !== "CLIENT" && viewingVersion.originalSizeBytes !== undefined && (
                    <span>Original (Clean): {formatBytes(viewingVersion.originalSizeBytes)}</span>
                  )}
                </div>
              )}
            </div>

            {/* Panel Komentar & Submit Revisi */}
            <aside className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 flex flex-col space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  Komentar {viewingVersion ? `v${viewingVersion.versionNumber}` : ""} (
                  {viewingComments.length})
                </h2>
                <span className="text-[11px] font-mono text-zinc-400">
                  Ronde #{snapshot.currentRoundNumber}
                </span>
              </div>

              {viewingVersion && !isViewingActive && (
                <p className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-400">
                  Versi Arsip (Read-Only). Komentar baru hanya pada versi aktif.
                </p>
              )}

              {canAnnotate && (
                <form
                  onSubmit={handleAddComment}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/90 p-2.5 space-y-2"
                >
                  {/* Input area ala Frame.io: Pill timestamp otomatis (Single / Range dari seekbar) + Textarea */}
                  <div className="flex items-start gap-2">
                    {snapshot.category !== "IMAGE" && (
                      <div className="shrink-0 pt-1">
                        {pendingRange ? (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                            {formatTimecode(pendingRange.start)} - {formatTimecode(pendingRange.end)}
                            <button
                              type="button"
                              onClick={() => setPendingRange(null)}
                              title="Kembali ke single timestamp"
                              className="ml-0.5 text-amber-200 hover:text-white"
                            >
                              ×
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              const now = Math.floor(currentSec);
                              setPendingRange({ start: now, end: now + 3 });
                            }}
                            title="Klik atau geser jalur bawah seekbar untuk membuat rentang waktu"
                            className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] text-amber-300 hover:bg-amber-500/25"
                          >
                            {formatTimecode(currentSec)}
                          </button>
                        )}
                      </div>
                    )}

                    <textarea
                      rows={2}
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Tinggalkan komentar..."
                      className="w-full resize-none rounded border border-zinc-800 bg-zinc-900/70 p-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                    />
                  </div>

                  {/* Toolbar Anotasi ala Frame.io: Shapes | Colors | Undo/Redo */}
                  {isDrawingActive && snapshot.category !== "AUDIO" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-900/90 px-2 py-1.5 text-xs">
                      <div className="flex items-center gap-1">
                        {/* Arrow */}
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("arrow")}
                          title="Panah"
                          className={`rounded p-1 ${
                            annotationTool === "arrow"
                              ? "bg-amber-500 text-zinc-950"
                              : "text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <line x1="5" y1="19" x2="19" y2="5" />
                            <polyline points="9 5 19 5 19 15" />
                          </svg>
                        </button>
                        {/* Line */}
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("line")}
                          title="Garis"
                          className={`rounded p-1 ${
                            annotationTool === "line"
                              ? "bg-amber-500 text-zinc-950"
                              : "text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <line x1="5" y1="19" x2="19" y2="5" />
                          </svg>
                        </button>
                        {/* Rect */}
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("rect")}
                          title="Kotak"
                          className={`rounded p-1 ${
                            annotationTool === "rect"
                              ? "bg-amber-500 text-zinc-950"
                              : "text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <rect x="4" y="4" width="16" height="16" rx="1" />
                          </svg>
                        </button>
                        {/* Circle */}
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("circle")}
                          title="Lingkaran"
                          className={`rounded p-1 ${
                            annotationTool === "circle"
                              ? "bg-amber-500 text-zinc-950"
                              : "text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <circle cx="12" cy="12" r="8" />
                          </svg>
                        </button>
                        {/* Freehand Pen */}
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("freehand")}
                          title="Kuas Bebas"
                          className={`rounded p-1 ${
                            annotationTool === "freehand"
                              ? "bg-amber-500 text-zinc-950"
                              : "text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <path d="M12 19l7-7 3 3-7 7-3-3z" />
                            <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                          </svg>
                        </button>
                      </div>

                      {/* Warna */}
                      <div className="flex items-center gap-1.5 border-x border-zinc-800 px-2">
                        {["#f472b6", "#eab308", "#22c55e", "#f97316"].map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setAnnotationColor(hex)}
                            aria-label={`Warna ${hex}`}
                            style={{ backgroundColor: hex }}
                            className={`h-3.5 w-3.5 rounded-full transition-transform ${
                              annotationColor === hex
                                ? "ring-2 ring-white ring-offset-1 ring-offset-zinc-900 scale-110"
                                : "opacity-80 hover:opacity-100"
                            }`}
                          />
                        ))}
                      </div>

                      {/* Undo & Redo */}
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={pendingAnnotations.length === 0}
                          onClick={handleUndoAnnotation}
                          title="Undo"
                          className="rounded p-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <path d="M9 14L4 9l5-5" />
                            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          disabled={redoStack.length === 0}
                          onClick={handleRedoAnnotation}
                          title="Redo"
                          className="rounded p-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-30"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <path d="M15 14l5-5-5-5" />
                            <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Preview Voice Note yang baru direkam (ala WhatsApp) */}
                  {voiceNotePreviewUrl && (
                    <div className="flex items-center gap-2 rounded border border-emerald-500/40 bg-emerald-950/30 px-2 py-1.5">
                      <audio
                        controls
                        src={voiceNotePreviewUrl}
                        onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
                        className="h-7 flex-1"
                      />
                      <button
                        type="button"
                        onClick={clearVoiceNote}
                        title="Hapus voice note"
                        className="rounded px-1.5 py-0.5 text-xs text-red-300 hover:bg-red-950/60"
                      >
                        ×
                      </button>
                    </div>
                  )}

                  {/* Bottom Bar ala Frame.io: Tombol Draw + Rekam Voice Note + Kirim */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      {snapshot.category !== "AUDIO" && (
                        <button
                          type="button"
                          onClick={() => setIsDrawingActive((v) => !v)}
                          title="Draw an annotation"
                          className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                            isDrawingActive
                              ? "bg-amber-500 text-zinc-950"
                              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                          }`}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            className="h-3.5 w-3.5"
                          >
                            <path d="M12 20h9" />
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                          </svg>
                          <span>
                            {pendingAnnotations.length > 0
                              ? `${pendingAnnotations.length} Anotasi`
                              : isDrawingActive
                              ? "Selesai"
                              : "Draw"}
                          </span>
                        </button>
                      )}

                      {/* Tombol Rekam Voice Note (maks 30 dtk) */}
                      {isRecordingVoice ? (
                        <button
                          type="button"
                          onClick={stopVoiceRecording}
                          className="inline-flex items-center gap-1.5 rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500"
                        >
                          <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                          <span>Stop ({formatTimecode(recordingSec)}/00:30)</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void startVoiceRecording()}
                          title="Rekam catatan suara (maks 30 detik)"
                          className="inline-flex items-center gap-1 rounded bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            className="h-3.5 w-3.5"
                          >
                            <rect x="9" y="2" width="6" height="11" rx="3" />
                            <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
                            <line x1="12" y1="18" x2="12" y2="22" />
                          </svg>
                          <span>Voice</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={(!commentBody.trim() && !voiceNoteBlob) || isRecordingVoice || busyAction !== null}
                      className="rounded bg-amber-500 px-3.5 py-1 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                    >
                      Kirim
                    </button>
                  </div>
                </form>
              )}

              <div className="flex-1 space-y-2 overflow-y-auto max-h-80 pr-1">
                {viewingComments.length === 0 ? (
                  <p className="text-xs text-zinc-500">Belum ada komentar pada versi ini.</p>
                ) : (
                  viewingComments.map((c, idx) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (c.timestampSec !== null) {
                          setSeekRequest({
                            sec: c.timestampSec,
                            pause: true,
                            nonce: Date.now(),
                          });
                        }
                      }}
                      className="w-full text-left rounded border border-zinc-800 bg-zinc-950/70 p-2.5 hover:border-zinc-700"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                        <span className="text-amber-400">
                          #{idx + 1} · {c.authorRole}
                          {c.timestampSec !== null
                            ? c.endTimestampSec !== null && c.endTimestampSec > c.timestampSec
                              ? ` @ ${formatTimecode(c.timestampSec)}–${formatTimecode(c.endTimestampSec)}`
                              : ` @ ${formatTimecode(c.timestampSec)}`
                            : ""}
                          {c.annotations && c.annotations.length > 0
                            ? ` [${c.annotations.length} anotasi]`
                            : c.posX !== null
                            ? ` (${c.posX}%, ${c.posY}%)`
                            : ""}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-zinc-500">
                            {c.locked ? "Terkunci" : "Draft (Belum Terkirim)"}
                          </span>
                          {!c.locked && role === "CLIENT" && snapshot.status === "IN_REVIEW" && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteComment(c.id);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.stopPropagation();
                                  void handleDeleteComment(c.id);
                                }
                              }}
                              className="text-red-400 hover:text-red-300 hover:underline cursor-pointer"
                            >
                              Hapus
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-zinc-200">{c.body}</p>
                      {c.voiceNoteUrl && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="mt-2 rounded bg-zinc-900/90 p-1"
                        >
                          <audio
                            controls
                            src={c.voiceNoteUrl}
                            onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}
                            className="h-7 w-full"
                          />
                        </div>
                      )}
                    </button>
                  ))
                )}
              </div>

              {role === "CLIENT" &&
                snapshot.status === "IN_REVIEW" &&
                isViewingActive &&
                !snapshot.changeOrderPending && (
                  <button
                    type="button"
                    disabled={busyAction !== null || draftCommentsCount === 0}
                    onClick={handleSubmitRevision}
                    className="w-full rounded bg-amber-500 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
                  >
                    Submit Revisi ({draftCommentsCount} catatan) — Kunci &amp; Potong Kuota
                  </button>
                )}
            </aside>
          </section>
        )}
      </div>
    </main>
  );
}

