"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type AnnotationTool,
  formatTimecode,
  MultiFormatReviewer,
} from "@/modules/media/components/MultiFormatReviewer";
import { VersionComparisonPlayer } from "@/modules/media/components/VersionComparisonPlayer";
import type {
  AnnotationShape,
  AssetCategory,
  ContractSnapshot,
  UserRole,
} from "@/modules/media/types";
import { ThemeToggle } from "@/shared/ui/ThemeToggle";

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
  const [annotationColor, setAnnotationColor] = useState<string>("#8A05FF");
  const [pendingAnnotations, setPendingAnnotations] = useState<AnnotationShape[]>([]);
  const [redoStack, setRedoStack] = useState<AnnotationShape[]>([]);
  const [seekRequest, setSeekRequest] = useState<{
    sec: number;
    pause?: boolean;
    nonce: number;
  } | null>(null);

  // Feedback / Busy
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showApproveModal, setShowApproveModal] = useState(false);
  const [copiedHashKey, setCopiedHashKey] = useState<string | null>(null);

  const handleCopySha256 = async (key: string, hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHashKey(key);
      setTimeout(() => {
        setCopiedHashKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      // ignore clipboard errors
    }
  };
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

  useEffect(() => {
    if (!showApproveModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowApproveModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showApproveModal]);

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
        text: `v${presign.versionNumber} berhasil diunggah (asli) & diproses Auto-Watermark untuk Klien.`,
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

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingVersion || !commentBody.trim() || !snapshot) return;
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
        }),
      });
      setSnapshot(updated);
      setCommentBody("");
      setPendingAnnotations([]);
      setRedoStack([]);
      setPendingRange(null);
      setIsDrawingActive(false);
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
      setShowApproveModal(false);
      setBanner({
        type: "info",
        text: "Versi final di-Approve! Semua versi file asli tanpa watermark telah dikemas menjadi arsip ZIP di R2 (terkunci hingga pelunasan).",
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
        text: `Kontrak di-reset ke kategori ${category} (Kuota: 3/3).`,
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
    <main className="min-h-screen bg-canvas text-ink">
      {/* Centered 1280px frame with continuous vertical rails */}
      <div className="mx-auto max-w-[1280px] min-h-screen border-x border-grid flex flex-col">
        {/* Top Studio Ledger Header */}
        <header className="border-b border-grid bg-canvas">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-px bg-grid">
            <div className="lg:col-span-7 bg-canvas p-5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-medium uppercase tracking-[0.075em] text-accent-ink">
                  01 / MODUL PROTEKSI ASET &amp; REVIEW
                </span>
                {snapshot && (
                  <>
                    <span className="bg-state-info-bg px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] text-state-info-ink">
                      ■ {snapshot.status}
                    </span>
                    <span className="bg-muted-surface px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted">
                      {snapshot.category}
                    </span>
                  </>
                )}
              </div>
              <h1 className="text-2xl font-normal tracking-tight text-ink">
                {snapshot?.title ?? "Memuat kontrak produksi..."}
              </h1>
            </div>

            {/* Quota + Role + Theme + Category Reset Cell */}
            <div className="lg:col-span-5 bg-subtle p-5 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* 3 Square 12px Quota Slots */}
                {snapshot && (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted">
                      KUOTA
                    </span>
                    <div className="flex items-center gap-1" aria-label={`Sisa kuota ${snapshot.remainingQuota} dari 3`}>
                      {[0, 1, 2].map((slot) => (
                        <span
                          key={slot}
                          className={`inline-block h-3 w-3 border ${
                            slot < snapshot.remainingQuota
                              ? "border-accent-electric bg-accent-electric"
                              : "border-input-border bg-canvas"
                          }`}
                        />
                      ))}
                    </div>
                    <span className="font-mono text-xs font-medium text-ink">
                      {snapshot.remainingQuota}/3
                    </span>
                  </div>
                )}

                <ThemeToggle />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-grid">
                <div className="inline-flex border border-grid bg-canvas">
                  {(["EDITOR", "CLIENT", "PM"] as UserRole[]).map((r, i) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRole(r)}
                      className={`min-h-[34px] px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.075em] transition-colors ${
                        i > 0 ? "border-l border-grid" : ""
                      } ${
                        role === r
                          ? "bg-ink text-canvas font-medium"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>

                <div className="inline-flex border border-grid bg-canvas">
                  {(["IMAGE", "VIDEO", "AUDIO"] as AssetCategory[]).map((cat, i) => (
                    <button
                      key={cat}
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleReset(cat)}
                      title={`Reset kontrak ke kategori ${cat}`}
                      className={`min-h-[34px] px-2 py-1 font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted hover:bg-muted-surface hover:text-ink ${
                        i > 0 ? "border-l border-grid" : ""
                      }`}
                    >
                      ↺ {cat}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Banner Notification */}
        {banner && (
          <div
            className={`border-b border-grid px-5 py-3 font-mono text-xs ${
              banner.type === "error"
                ? "bg-state-error-bg text-state-error-ink"
                : "bg-state-info-bg text-state-info-ink"
            }`}
          >
            ■ {banner.text}
          </div>
        )}

        {/* Panel Upload Editor */}
        {snapshot && (role === "EDITOR" || role === "PM") && snapshot.status !== "COMPLETED" && (
          <section className="border-b border-grid bg-subtle px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5">
              <p className="font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted">
                02 / UNGGAH BERKAS ASLI (TANPA WATERMARK → AUTO-WATERMARK PREVIEW)
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept={acceptMap[snapshot.category]}
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="text-xs text-ink-muted file:mr-3 file:min-h-[40px] file:border file:border-input-border file:bg-canvas file:px-3 file:py-1.5 file:font-mono file:text-xs file:uppercase file:tracking-[0.075em] file:text-ink hover:file:bg-muted-surface"
                />
                <button
                  type="button"
                  disabled={!file || uploadStage !== "idle"}
                  onClick={handleUploadAndWatermark}
                  className="min-h-[44px] bg-brand-action px-5 py-2 text-xs font-medium uppercase tracking-[0.075em] text-brand-action-ink hover:bg-brand-action-hover disabled:opacity-40 transition-colors"
                >
                  {uploadStage === "uploading"
                    ? `Uploading Asli (${uploadPct}%)...`
                    : uploadStage === "watermarking"
                    ? "Memproses Watermark..."
                    : `Upload v${snapshot.versions.length + 1} & Proses →`}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Change Order Banner */}
        {snapshot?.changeOrderPending && (
          <section className="border-b border-grid bg-state-warn-bg px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="font-mono text-xs font-medium uppercase tracking-[0.075em] text-state-warn-ink">
                ■ KUOTA REVISI 3/3 HABIS — CHANGE ORDER DIPERLUKAN
              </p>
              <p className="text-sm text-ink">
                Tambahan 1 ronde revisi dikenakan biaya{" "}
                <span className="font-mono font-medium">
                  Rp {snapshot.changeOrderAmount.toLocaleString("id-ID")}
                </span>
                .
              </p>
            </div>
            {role === "CLIENT" && (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleRespondChangeOrder(true)}
                  className="min-h-[44px] bg-brand-action px-4 py-2 text-xs font-medium uppercase tracking-[0.075em] text-brand-action-ink hover:bg-brand-action-hover"
                >
                  Setuju &amp; Buka Ronde Baru
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleRespondChangeOrder(false)}
                  className="min-h-[44px] border border-input-border bg-canvas px-4 py-2 text-xs font-medium uppercase tracking-[0.075em] text-ink hover:bg-muted-surface"
                >
                  Tolak
                </button>
              </div>
            )}
          </section>
        )}

        {/* Finalization & Auto-Release ZIP Banner */}
        {snapshot && (snapshot.status === "APPROVED" || snapshot.status === "COMPLETED") && (
          <section
            className={`border-b border-grid px-5 py-4 flex flex-wrap items-center justify-between gap-3 ${
              snapshot.status === "COMPLETED" ? "bg-state-success-bg" : "bg-state-warn-bg"
            }`}
          >
            <div className="space-y-0.5">
              <p
                className={`font-mono text-xs font-medium uppercase tracking-[0.075em] ${
                  snapshot.status === "COMPLETED"
                    ? "text-state-success-ink"
                    : "text-state-warn-ink"
                }`}
              >
                {snapshot.status === "COMPLETED"
                  ? "■ LUNAS — PAKET ZIP BERSIH SIAP DIUNDUH"
                  : "■ ZIP TERKUNCI — MENUNGGU PELUNASAN MIDTRANS"}
              </p>
              <p className="text-sm text-ink">
                Paket arsip ZIP berisi seluruh {snapshot.versions.length} versi berkas asli tanpa
                watermark pada resolusi penuh beserta manifes <code>CHECKSUMS.sha256</code>.
              </p>
              {snapshot.zipArchiveSha256 && (
                <div className="flex flex-wrap items-center gap-2 pt-1 font-mono text-[11px] text-ink-muted">
                  <span className="text-state-success-ink font-medium">
                    ■ SHA-256 VERIFIED
                  </span>
                  <span>
                    ZIP: {snapshot.zipArchiveSha256.slice(0, 16)}…
                    {snapshot.zipArchiveSha256.slice(-8)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySha256("zip", snapshot.zipArchiveSha256!)}
                    className="border border-input-border bg-canvas px-2 py-0.5 text-[10px] uppercase tracking-[0.075em] text-ink hover:bg-subtle"
                  >
                    {copiedHashKey === "zip" ? "TERSALIN ✓" : "COPY SHA-256"}
                  </button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!snapshot.finalInvoicePaid && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleSimulatePayFinal}
                  className="min-h-[44px] bg-brand-action px-4 py-2 text-xs font-medium uppercase tracking-[0.075em] text-brand-action-ink hover:bg-brand-action-hover"
                >
                  Simulasi Pelunasan (PAID) →
                </button>
              )}
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleDownloadZip}
                className={`min-h-[44px] px-4 py-2 text-xs font-medium uppercase tracking-[0.075em] ${
                  snapshot.finalInvoicePaid
                    ? "bg-ink text-canvas hover:opacity-90"
                    : "border border-input-border bg-canvas text-ink hover:bg-muted-surface"
                }`}
              >
                {snapshot.finalInvoicePaid
                  ? "Download ZIP (Clean) ↓"
                  : "Tes Download ZIP (Terkunci)"}
              </button>
            </div>
          </section>
        )}

        {/* Main 60/40 Workspace Split with single 1px seam */}
        {snapshot && (
          <section className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-px bg-grid">
            {/* Left 7/12 (~60%): Media Player & Version Switcher */}
            <div className="lg:col-span-7 bg-canvas p-5 space-y-4 min-w-0">
              {/* Version Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border border-grid bg-subtle px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted mr-1">
                    VERSI
                  </span>
                  {snapshot.versions.length === 0 ? (
                    <span className="font-mono text-xs text-ink-muted">BELUM ADA</span>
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
                          className={`min-h-[32px] px-2.5 py-1 font-mono text-xs transition-colors ${
                            isSelected
                              ? "border border-accent-electric bg-state-active-bg text-state-active-ink font-medium"
                              : "border border-grid bg-canvas text-ink-muted hover:text-ink"
                          }`}
                        >
                          v{v.versionNumber}
                          {v.id === snapshot.activeVersionId ? " · AKTIF" : ""}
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
                      className={`min-h-[34px] px-3 py-1 font-mono text-[11px] uppercase tracking-[0.075em] transition-colors ${
                        compareMode
                          ? "bg-brand-action text-brand-action-ink font-medium"
                          : "border border-input-border bg-canvas text-ink hover:bg-muted-surface"
                      }`}
                    >
                      {compareMode ? "Tutup Bandingkan" : "Bandingkan Versi"}
                    </button>
                  )}

                  {role === "CLIENT" &&
                    snapshot.status === "IN_REVIEW" &&
                    isViewingActive && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setShowApproveModal(true)}
                        className="min-h-[34px] bg-ink px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.075em] text-canvas hover:opacity-90"
                      >
                        Approve Final ✓
                      </button>
                    )}
                </div>
              </div>

              {/* Player / Comparison / Empty Graph Paper State */}
              {!viewingVersion ? (
                <div className="aspect-video w-full border border-grid bg-graph-paper flex flex-col items-center justify-center p-6 text-center space-y-2">
                  <span className="font-mono text-xs uppercase tracking-[0.075em] text-accent-ink">
                    ■ MENUNGGU DRAF PERTAMA
                  </span>
                  <p className="text-sm text-ink-muted max-w-md">
                    Pilih peran <strong>EDITOR</strong> di kanan atas, lalu unggah berkas asli untuk
                    memulai pemrosesan <em>auto-watermark</em> dan peninjauan.
                  </p>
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
                <div className="border border-grid bg-subtle divide-y divide-grid font-mono text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-ink-muted">
                    <div className="flex flex-wrap gap-4">
                      <span>
                        PREVIEW (WATERMARKED): {formatBytes(viewingVersion.previewSizeBytes ?? 0)}
                      </span>
                      {role !== "CLIENT" && viewingVersion.originalSizeBytes !== undefined && (
                        <span>
                          ORIGINAL (CLEAN): {formatBytes(viewingVersion.originalSizeBytes)}
                        </span>
                      )}
                    </div>
                    {viewingVersion.originalSha256 && (
                      <span className="text-state-success-ink text-[11px] uppercase tracking-[0.075em]">
                        ■ SHA-256 RECORDED
                      </span>
                    )}
                  </div>

                  {viewingVersion.watermarkLabel && (
                    <div className="px-3 py-2 flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="uppercase tracking-[0.075em] text-ink-muted">
                        DYNAMIC WATERMARK:
                      </span>
                      <span className="text-ink break-all">{viewingVersion.watermarkLabel}</span>
                    </div>
                  )}

                  {viewingVersion.originalSha256 && (
                    <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="uppercase tracking-[0.075em] text-ink-muted">
                          MASTER SHA-256:
                        </span>
                        <code
                          title={viewingVersion.originalSha256}
                          className="text-accent-ink break-all"
                        >
                          {viewingVersion.originalSha256.slice(0, 20)}…
                          {viewingVersion.originalSha256.slice(-12)}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopySha256(viewingVersion.id, viewingVersion.originalSha256!)
                        }
                        className="border border-input-border bg-canvas px-2 py-0.5 text-[10px] uppercase tracking-[0.075em] text-ink hover:bg-muted-surface shrink-0"
                      >
                        {copiedHashKey === viewingVersion.id ? "TERSALIN ✓" : "COPY HASH"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right 5/12 (~40%): Review Ledger & Comment Composer */}
            <aside className="lg:col-span-5 bg-subtle p-5 flex flex-col space-y-4 min-w-0">
              <div className="flex items-center justify-between border-b border-grid pb-3">
                <h2 className="text-base font-medium text-ink">
                  Catatan Revisi {viewingVersion ? `v${viewingVersion.versionNumber}` : ""} (
                  {viewingComments.length})
                </h2>
                <span className="font-mono text-xs uppercase tracking-[0.075em] text-ink-muted">
                  RONDE #{snapshot.currentRoundNumber}
                </span>
              </div>

              {viewingVersion && !isViewingActive && (
                <div className="border border-grid bg-muted-surface px-3 py-2 font-mono text-xs text-ink-muted">
                  ■ ARSIP (READ-ONLY) — Komentar baru hanya pada versi aktif.
                </div>
              )}

              {canAnnotate && (
                <form
                  onSubmit={handleAddComment}
                  className="border border-input-border bg-canvas p-3 space-y-2.5"
                >
                  <div className="flex items-start gap-2">
                    {snapshot.category !== "IMAGE" && (
                      <div className="shrink-0 pt-0.5">
                        {pendingRange ? (
                          <span className="inline-flex items-center gap-1 bg-state-active-bg border border-accent-electric px-2 py-0.5 font-mono text-[11px] text-state-active-ink">
                            {formatTimecode(pendingRange.start)} -{" "}
                            {formatTimecode(pendingRange.end)}
                            <button
                              type="button"
                              onClick={() => setPendingRange(null)}
                              title="Kembali ke single timestamp"
                              className="ml-0.5 hover:opacity-70"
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
                            title="Klik atau geser jalur bawah seekbar untuk rentang waktu"
                            className="bg-state-active-bg px-2 py-0.5 font-mono text-[11px] text-state-active-ink hover:opacity-80"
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
                      placeholder="Tinggalkan catatan revisi..."
                      className="w-full resize-none border border-grid bg-canvas p-2 text-sm text-ink placeholder:text-ink-muted focus:border-input-border focus:outline-none"
                    />
                  </div>

                  {/* Toolbar Anotasi: Shapes | Colors | Undo/Redo */}
                  {isDrawingActive && snapshot.category !== "AUDIO" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border border-grid bg-subtle px-2 py-1.5 text-xs">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("arrow")}
                          title="Panah"
                          className={`p-1.5 ${
                            annotationTool === "arrow"
                              ? "bg-brand-action text-brand-action-ink"
                              : "text-ink-muted hover:bg-muted-surface hover:text-ink"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <line x1="5" y1="19" x2="19" y2="5" />
                            <polyline points="9 5 19 5 19 15" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("line")}
                          title="Garis"
                          className={`p-1.5 ${
                            annotationTool === "line"
                              ? "bg-brand-action text-brand-action-ink"
                              : "text-ink-muted hover:bg-muted-surface hover:text-ink"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <line x1="5" y1="19" x2="19" y2="5" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("rect")}
                          title="Kotak"
                          className={`p-1.5 ${
                            annotationTool === "rect"
                              ? "bg-brand-action text-brand-action-ink"
                              : "text-ink-muted hover:bg-muted-surface hover:text-ink"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <rect x="4" y="4" width="16" height="16" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("circle")}
                          title="Lingkaran"
                          className={`p-1.5 ${
                            annotationTool === "circle"
                              ? "bg-brand-action text-brand-action-ink"
                              : "text-ink-muted hover:bg-muted-surface hover:text-ink"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <circle cx="12" cy="12" r="8" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setAnnotationTool("freehand")}
                          title="Kuas Bebas"
                          className={`p-1.5 ${
                            annotationTool === "freehand"
                              ? "bg-brand-action text-brand-action-ink"
                              : "text-ink-muted hover:bg-muted-surface hover:text-ink"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <path d="M12 19l7-7 3 3-7 7-3-3z" />
                            <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                          </svg>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 border-x border-grid px-2">
                        {["#8A05FF", "#f472b6", "#eab308", "#22c55e"].map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setAnnotationColor(hex)}
                            aria-label={`Warna ${hex}`}
                            style={{ backgroundColor: hex }}
                            className={`h-3.5 w-3.5 transition-transform ${
                              annotationColor === hex
                                ? "ring-2 ring-ink ring-offset-1 ring-offset-canvas scale-110"
                                : "opacity-80 hover:opacity-100"
                            }`}
                          />
                        ))}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={pendingAnnotations.length === 0}
                          onClick={handleUndoAnnotation}
                          title="Undo"
                          className="p-1.5 text-ink-muted hover:bg-muted-surface hover:text-ink disabled:opacity-30"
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
                          className="p-1.5 text-ink-muted hover:bg-muted-surface hover:text-ink disabled:opacity-30"
                        >
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                            <path d="M15 14l5-5-5-5" />
                            <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    {snapshot.category !== "AUDIO" ? (
                      <button
                        type="button"
                        onClick={() => setIsDrawingActive((v) => !v)}
                        title="Draw an annotation"
                        className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1 font-mono text-xs uppercase tracking-[0.075em] transition-colors ${
                          isDrawingActive
                            ? "bg-state-active-bg border border-accent-electric text-state-active-ink"
                            : "border border-input-border bg-canvas text-ink hover:bg-muted-surface"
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
                    ) : (
                      <span />
                    )}

                    <button
                      type="submit"
                      disabled={!commentBody.trim() || busyAction !== null}
                      className="min-h-[36px] bg-ink px-4 py-1 font-mono text-xs font-medium uppercase tracking-[0.075em] text-canvas hover:opacity-90 disabled:opacity-40"
                    >
                      Kirim
                    </button>
                  </div>
                </form>
              )}

              {/* Daftar Komentar (Ledger Rows) */}
              <div className="flex-1 border border-grid bg-canvas divide-y divide-grid overflow-y-auto max-h-80">
                {viewingComments.length === 0 ? (
                  <p className="p-4 text-xs text-ink-muted">
                    Belum ada catatan pada versi ini.
                  </p>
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
                      className="w-full text-left p-3 hover:bg-subtle transition-colors"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] mb-1">
                        <span className="text-accent-ink font-medium">
                          #{idx + 1} · {c.authorRole}
                          {c.timestampSec !== null
                            ? c.endTimestampSec !== null && c.endTimestampSec > c.timestampSec
                              ? ` @ ${formatTimecode(c.timestampSec)}–${formatTimecode(c.endTimestampSec)}`
                              : ` @ ${formatTimecode(c.timestampSec)}`
                            : ""}
                          {c.annotations && c.annotations.length > 0
                            ? ` [${c.annotations.length} ANOTASI]`
                            : c.posX !== null
                            ? ` (${c.posX}%, ${c.posY}%)`
                            : ""}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-ink-muted uppercase">
                            {c.locked ? "■ TERKUNCI" : "□ DRAFT"}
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
                              className="text-state-error-ink hover:underline cursor-pointer"
                            >
                              HAPUS
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-ink">{c.body}</p>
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
                    className="min-h-[44px] w-full bg-brand-action py-2.5 font-mono text-xs font-medium uppercase tracking-[0.075em] text-brand-action-ink hover:bg-brand-action-hover disabled:opacity-40 transition-colors"
                  >
                    Submit Revisi ({draftCommentsCount} Catatan) — Potong Kuota →
                  </button>
                )}
            </aside>
          </section>
        )}
      </div>

      {/* Modal Konfirmasi Approve Final (Rectangular Dialog over scrim) */}
      {showApproveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md border border-input-border bg-canvas text-ink"
          >
            <div className="border-b border-grid bg-subtle px-5 py-3.5">
              <h3 className="font-mono text-xs font-medium uppercase tracking-[0.075em] text-ink">
                ■ KONFIRMASI APPROVE FINAL
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-ink-muted">
                Anda akan menyetujui versi ini sebagai hasil akhir. Sistem akan mengemas seluruh
                versi asli tanpa watermark menjadi arsip ZIP dan menutup sesi revisi.
              </p>
              {draftCommentsCount > 0 && (
                <div className="border border-grid bg-state-warn-bg p-3 text-xs text-state-warn-ink">
                  ■ Perhatian: Anda memiliki <strong>{draftCommentsCount} catatan draft</strong>{" "}
                  yang belum disubmit. Catatan draft tersebut akan dihapus dan tidak diproses.
                </div>
              )}
            </div>
            <div className="border-t border-grid bg-subtle px-5 py-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setShowApproveModal(false)}
                className="min-h-[44px] border border-input-border bg-canvas px-4 py-2 font-mono text-xs uppercase tracking-[0.075em] text-ink hover:bg-muted-surface"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleApprove()}
                className="min-h-[44px] bg-brand-action px-4 py-2 font-mono text-xs font-medium uppercase tracking-[0.075em] text-brand-action-ink hover:bg-brand-action-hover disabled:opacity-40"
              >
                {busyAction === "approve" ? "Memproses ZIP..." : "Ya, Approve Final →"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
