"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Role = "PRODUCER" | "EDITOR" | "CLIENT";

type ProjectStatus =
  | "WAITING_DP"
  | "IN_PRODUCTION"
  | "IN_REVIEW"
  | "REVISION_IN_PROGRESS"
  | "APPROVED"
  | "PAID_AWAITING_MASTER"
  | "COMPLETED";

type VersionItem = {
  id: string;
  versionNumber: number;
  label: string;
  status: "INTERNAL_DRAFT" | "PUBLISHED_TO_CLIENT" | "ARCHIVED" | "APPROVED";
  videoSrc: string;
  notes: string;
};

type CommentItem = {
  id: string;
  versionId: string;
  roundNumber: number;
  seconds: number;
  authorRole: Role;
  text: string;
  locked: boolean;
};

type ChangeOrderState = {
  active: boolean;
  amount: number;
  acceptedTotal: number;
};

const CONTRACT_VALUE = 10_000_000;
const DP_AMOUNT = 4_000_000;
const CHANGE_ORDER_FEE = 1_500_000;

function formatTimecode(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "00:00";
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatIDR(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(amount);
}

const STATUS_BADGE: Record<ProjectStatus, { label: string; color: string }> = {
  WAITING_DP: { label: "1. WAITING_DP", color: "bg-zinc-800 text-zinc-300 border-zinc-700" },
  IN_PRODUCTION: { label: "2. IN_PRODUCTION", color: "bg-sky-950/70 text-sky-300 border-sky-800" },
  IN_REVIEW: { label: "3. IN_REVIEW", color: "bg-amber-950/70 text-amber-300 border-amber-700" },
  REVISION_IN_PROGRESS: { label: "4. REVISION_IN_PROGRESS", color: "bg-orange-950/70 text-orange-300 border-orange-700" },
  APPROVED: { label: "5. APPROVED (Menunggu Pelunasan)", color: "bg-emerald-950/70 text-emerald-300 border-emerald-700" },
  PAID_AWAITING_MASTER: { label: "5b. PAID_AWAITING_MASTER", color: "bg-teal-950/70 text-teal-300 border-teal-700" },
  COMPLETED: { label: "6. COMPLETED (Master Terbuka)", color: "bg-emerald-600/20 text-emerald-300 border-emerald-500" },
};

export default function DemoPrototypePage() {
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const diffVideoARef = useRef<HTMLVideoElement | null>(null);
  const diffVideoBRef = useRef<HTMLVideoElement | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);

  // Demo simulation state
  const [role, setRole] = useState<Role>("PRODUCER");
  const [status, setStatus] = useState<ProjectStatus>("WAITING_DP");
  const [remainingQuota, setRemainingQuota] = useState<number>(2);
  const [currentRound, setCurrentRound] = useState<number>(1);
  const [changeOrder, setChangeOrder] = useState<ChangeOrderState>({
    active: false,
    amount: CHANGE_ORDER_FEE,
    acceptedTotal: 0,
  });
  const [finalInvoicePaid, setFinalInvoicePaid] = useState(false);
  const [masterUploaded, setMasterUploaded] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Versions & sample video URL (user can also attach local MP4 or R2 key)
  const [sampleVideoUrl, setSampleVideoUrl] = useState<string>("");
  const [r2KeyInput, setR2KeyInput] = useState<string>("");
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [viewingVersionId, setViewingVersionId] = useState<string | null>(null);

  // Player & Visual Diff state
  const [compareMode, setCompareMode] = useState<"none" | "side-by-side" | "split">("none");
  const [splitPct, setSplitPct] = useState<number>(50);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Comments & Modals
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState("");
  const [pinnedSec, setPinnedSec] = useState<number | null>(null);
  const [showApproveModal, setShowApproveModal] = useState(false);

  const notify = (msg: string) => {
    setToastMessage(msg);
  };

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 4000);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const resetDemo = () => {
    setRole("PRODUCER");
    setStatus("WAITING_DP");
    setRemainingQuota(2);
    setCurrentRound(1);
    setChangeOrder({ active: false, amount: CHANGE_ORDER_FEE, acceptedTotal: 0 });
    setFinalInvoicePaid(false);
    setMasterUploaded(false);
    setVersions([]);
    setActiveVersionId(null);
    setViewingVersionId(null);
    setCompareMode("none");
    setComments([]);
    setCommentText("");
    setPinnedSec(null);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    notify("Demo di-reset ke Fase 1 (WAITING_DP).");
  };

  // Visible versions depend on role: CLIENT cannot see INTERNAL_DRAFT
  const visibleVersions = useMemo(() => {
    if (role === "CLIENT") {
      return versions.filter((v) => v.status !== "INTERNAL_DRAFT");
    }
    return versions;
  }, [versions, role]);

  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? null,
    [versions, activeVersionId]
  );

  const viewingVersion = useMemo(
    () =>
      visibleVersions.find((v) => v.id === viewingVersionId) ??
      visibleVersions[visibleVersions.length - 1] ??
      null,
    [visibleVersions, viewingVersionId]
  );

  const previousVersion = useMemo(() => {
    if (!viewingVersion || visibleVersions.length < 2) return null;
    const idx = visibleVersions.findIndex((v) => v.id === viewingVersion.id);
    return idx > 0 ? visibleVersions[idx - 1] : visibleVersions[0];
  }, [visibleVersions, viewingVersion]);

  const viewingComments = useMemo(() => {
    if (!viewingVersion) return [];
    return comments
      .filter((c) => c.versionId === viewingVersion.id)
      .sort((a, b) => a.seconds - b.seconds);
  }, [comments, viewingVersion]);

  const draftCommentsOnActive = useMemo(() => {
    if (!activeVersion) return [];
    return comments.filter((c) => c.versionId === activeVersion.id && !c.locked);
  }, [comments, activeVersion]);

  const isViewingActive = Boolean(
    viewingVersion && activeVersion && viewingVersion.id === activeVersion.id
  );

  // Attach local MP4 for realistic playback without needing upload
  const handlePickLocalVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setSampleVideoUrl(url);
    notify(`Video lokal "${file.name}" siap dipakai untuk simulasi versi.`);
  };

  const handleLoadR2Key = async () => {
    if (!r2KeyInput.trim()) return;
    try {
      const res = await fetch(`/api/r2/presign?key=${encodeURIComponent(r2KeyInput.trim())}`);
      const data = (await res.json()) as { getUrl?: string; error?: string };
      if (!res.ok || !data.getUrl) {
        throw new Error(data.error ?? "Gagal memuat key R2");
      }
      setSampleVideoUrl(data.getUrl);
      notify("Video R2 berhasil dimuat untuk simulasi!");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Gagal memuat R2 key");
    }
  };

  // --- Workflow Actions ---
  const handlePayDp = () => {
    setStatus("IN_PRODUCTION");
    notify("Webhook Midtrans DP settlement diterima → Status: IN_PRODUCTION.");
  };

  const handleUploadNewDraft = () => {
    const nextNum = versions.length + 1;
    const newVer: VersionItem = {
      id: `ver-${nextNum}`,
      versionNumber: nextNum,
      label: `v${nextNum}`,
      status: "INTERNAL_DRAFT",
      videoSrc: sampleVideoUrl,
      notes: nextNum === 1 ? "Initial cut & color pass" : `Perbaikan Ronde #${currentRound}`,
    };
    setVersions((prev) => [...prev, newVer]);
    setViewingVersionId(newVer.id);
    notify(`Editor mengunggah ${newVer.label} (INTERNAL_DRAFT). Produser dapat meninjau lalu Publish.`);
  };

  const handlePublishToClient = (versionId: string) => {
    setVersions((prev) =>
      prev.map((v) => {
        if (v.id === versionId) return { ...v, status: "PUBLISHED_TO_CLIENT" };
        if (v.status === "PUBLISHED_TO_CLIENT") return { ...v, status: "ARCHIVED" };
        return v;
      })
    );
    setActiveVersionId(versionId);
    setViewingVersionId(versionId);
    setStatus("IN_REVIEW");
    notify("Versi dipublikasikan ke Klien → Status: IN_REVIEW.");
  };

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingVersion || !commentText.trim()) return;
    const sec = pinnedSec ?? Math.floor(currentTime);
    setComments((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        versionId: viewingVersion.id,
        roundNumber: currentRound,
        seconds: sec,
        authorRole: role,
        text: commentText.trim(),
        locked: false,
      },
    ]);
    setCommentText("");
    setPinnedSec(null);
  };

  const handleSubmitRevision = () => {
    if (!activeVersion) return;
    if (draftCommentsOnActive.length === 0) {
      notify("Tambahkan minimal 1 catatan time-coded sebelum Submit Revisi.");
      return;
    }

    if (remainingQuota > 0) {
      setRemainingQuota((q) => q - 1);
      setComments((prev) =>
        prev.map((c) => (c.versionId === activeVersion.id ? { ...c, locked: true } : c))
      );
      setCurrentRound((r) => r + 1);
      setStatus("REVISION_IN_PROGRESS");
      notify("Revisi disubmit! Kuota berkurang 1 secara atomik → Status: REVISION_IN_PROGRESS.");
    } else {
      setChangeOrder((co) => ({ ...co, active: true }));
      notify("Kuota revisi gratis habis (0)! Penawaran Change Order diterbitkan.");
    }
  };

  const handleRespondChangeOrder = (accept: boolean) => {
    if (!activeVersion) return;
    if (accept) {
      setChangeOrder((co) => ({
        ...co,
        active: false,
        acceptedTotal: co.acceptedTotal + co.amount,
      }));
      setComments((prev) =>
        prev.map((c) => (c.versionId === activeVersion.id ? { ...c, locked: true } : c))
      );
      setCurrentRound((r) => r + 1);
      setStatus("REVISION_IN_PROGRESS");
      notify(
        `Change Order disetujui (+${formatIDR(changeOrder.amount)} masuk tagihan akhir). Ronde revisi baru dibuka!`
      );
    } else {
      setChangeOrder((co) => ({ ...co, active: false }));
      notify("Change Order ditolak. Proyek tetap pada status IN_REVIEW.");
    }
  };

  const handleConfirmApprove = () => {
    if (!activeVersion) return;
    setVersions((prev) =>
      prev.map((v) => (v.id === activeVersion.id ? { ...v, status: "APPROVED" } : v))
    );
    setStatus("APPROVED");
    setShowApproveModal(false);
    notify("Versi final di-ACC! Invoice Pelunasan otomatis diterbitkan.");
  };

  const handlePayFinal = () => {
    setFinalInvoicePaid(true);
    if (masterUploaded) {
      setStatus("COMPLETED");
      notify("Pelunasan PAID & Master sudah siap → Status: COMPLETED (Download terbuka)!");
    } else {
      setStatus("PAID_AWAITING_MASTER");
      notify("Pelunasan PAID, namun Master belum diunggah → Status: PAID_AWAITING_MASTER.");
    }
  };

  const handleUploadMaster = () => {
    setMasterUploaded(true);
    if (finalInvoicePaid) {
      setStatus("COMPLETED");
      notify("Master selesai diunggah & pelunasan sudah PAID → Auto-Release ke COMPLETED!");
    } else {
      notify("File Master diunggah (READY). Menunggu pelunasan Klien.");
    }
  };

  // --- Player & Visual Diff Sync Controls ---
  const togglePlay = () => {
    if (compareMode !== "none") {
      const a = diffVideoARef.current;
      const b = diffVideoBRef.current;
      if (!a || !b) return;
      if (a.paused) {
        b.currentTime = a.currentTime;
        void a.play();
        void b.play();
        setIsPlaying(true);
      } else {
        a.pause();
        b.pause();
        setIsPlaying(false);
      }
      return;
    }

    const v = mainVideoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  };

  const seekTo = (sec: number, autoPlay = false) => {
    const clamped = Math.max(0, Math.min(sec, duration || sec));
    if (compareMode !== "none") {
      if (diffVideoARef.current) diffVideoARef.current.currentTime = clamped;
      if (diffVideoBRef.current) diffVideoBRef.current.currentTime = clamped;
      setCurrentTime(clamped);
      if (autoPlay) {
        void diffVideoARef.current?.play();
        void diffVideoBRef.current?.play();
        setIsPlaying(true);
      }
      return;
    }
    const v = mainVideoRef.current;
    if (!v) return;
    v.currentTime = clamped;
    setCurrentTime(clamped);
    if (autoPlay) void v.play();
  };

  const finalDueAmount = CONTRACT_VALUE - DP_AMOUNT + changeOrder.acceptedTotal;
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-5 py-6">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Top Bar: Role Switcher & Project Status */}
        <header className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase tracking-wider text-amber-400">
                Interactive Flow Demo
              </span>
              <span className={`text-xs font-mono px-2 py-0.5 rounded border ${STATUS_BADGE[status].color}`}>
                {STATUS_BADGE[status].label}
              </span>
              <span className="text-xs font-mono px-2 py-0.5 rounded border border-zinc-700 bg-zinc-950 text-zinc-300">
                Kuota Revisi: {remainingQuota}/2
              </span>
            </div>
            <h1 className="text-lg font-semibold">
              Proyek: Company Profile Video 2026 (16:9 · 1080p)
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-400 mr-1">Simulasi Role:</span>
            {(["PRODUCER", "EDITOR", "CLIENT"] as Role[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRole(r)}
                className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                  role === r
                    ? "bg-amber-500 text-zinc-950"
                    : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                }`}
              >
                {r}
              </button>
            ))}
            <button
              type="button"
              onClick={resetDemo}
              className="ml-2 rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              Reset Demo
            </button>
          </div>
        </header>

        {toastMessage && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200">
            {toastMessage}
          </div>
        )}

        {/* Setup Video Sumber (Opsional agar video benar-benar bisa diputar saat demo) */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-medium text-zinc-300">Sumber Video Demo (Opsional):</span>
            <label className="cursor-pointer rounded bg-zinc-800 px-3 py-1.5 text-zinc-200 hover:bg-zinc-700">
              Pilih MP4 Lokal
              <input
                type="file"
                accept="video/mp4,video/webm"
                onChange={handlePickLocalVideo}
                className="hidden"
              />
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                placeholder="atau key R2: poc/..."
                value={r2KeyInput}
                onChange={(e) => setR2KeyInput(e.target.value)}
                className="w-44 rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-mono text-zinc-200"
              />
              <button
                type="button"
                onClick={handleLoadR2Key}
                className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs hover:bg-zinc-700"
              >
                Muat R2
              </button>
            </div>
            {sampleVideoUrl ? (
              <span className="text-emerald-400 font-mono">✓ Video siap diputar</span>
            ) : (
              <span className="text-zinc-500">Belum ada video dipilih (flow tetap bisa disimulasikan)</span>
            )}
          </div>

          {/* Action Bar Kontekstual sesuai Fase & Role */}
          <div className="flex flex-wrap items-center gap-2">
            {status === "WAITING_DP" && role === "CLIENT" && (
              <button
                type="button"
                onClick={handlePayDp}
                className="rounded bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Bayar DP ({formatIDR(DP_AMOUNT)}) — Simulasi Snap
              </button>
            )}

            {(status === "IN_PRODUCTION" || status === "REVISION_IN_PROGRESS") &&
              role === "EDITOR" && (
                <button
                  type="button"
                  onClick={handleUploadNewDraft}
                  className="rounded bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
                >
                  + Upload Draf v{versions.length + 1} ke R2
                </button>
              )}

            {(status === "IN_PRODUCTION" || status === "REVISION_IN_PROGRESS") &&
              role === "PRODUCER" &&
              versions.some((v) => v.status === "INTERNAL_DRAFT") && (
                <button
                  type="button"
                  onClick={() => {
                    const latestDraft = [...versions]
                      .reverse()
                      .find((v) => v.status === "INTERNAL_DRAFT");
                    if (latestDraft) handlePublishToClient(latestDraft.id);
                  }}
                  className="rounded bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
                >
                  Publish Versi Terbaru ke Klien
                </button>
              )}

            {(status === "APPROVED" || status === "PAID_AWAITING_MASTER") &&
              role === "EDITOR" &&
              !masterUploaded && (
                <button
                  type="button"
                  onClick={handleUploadMaster}
                  className="rounded bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
                >
                  Upload File Master (4K)
                </button>
              )}

            {status === "APPROVED" && role === "CLIENT" && !finalInvoicePaid && (
              <button
                type="button"
                onClick={handlePayFinal}
                className="rounded bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Bayar Pelunasan ({formatIDR(finalDueAmount)})
              </button>
            )}

            {status === "COMPLETED" && role === "CLIENT" && (
              <button
                type="button"
                onClick={() => notify("Presigned GET URL (TTL 5 menit) diterbitkan untuk Download Master!")}
                className="rounded bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Download File Master
              </button>
            )}
          </div>
        </section>

        {/* Change Order Banner (Muncul jika kuota = 0 dan klien meminta revisi) */}
        {changeOrder.active && (
          <section className="rounded-lg border border-orange-500/60 bg-orange-950/40 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-orange-300">
                Kuota Revisi Gratis Habis — Change Order Diperlukan
              </h3>
              <p className="text-xs text-zinc-300">
                Tambahan 1 ronde revisi dikenakan biaya {formatIDR(changeOrder.amount)} (ditambahkan ke tagihan pelunasan akhir).
              </p>
            </div>
            {role === "CLIENT" ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleRespondChangeOrder(true)}
                  className="rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
                >
                  Setuju &amp; Lanjut Revisi
                </button>
                <button
                  type="button"
                  onClick={() => handleRespondChangeOrder(false)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                >
                  Tolak
                </button>
              </div>
            ) : (
              <span className="text-xs font-mono text-orange-300">Menunggu persetujuan CLIENT...</span>
            )}
          </section>
        )}

        {/* Workspace Utama: Player + Version Switcher + Visual Diff + Comments */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-3">
            {/* Version Switcher & Compare Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-zinc-400">Versi:</span>
                {visibleVersions.length === 0 ? (
                  <span className="text-xs font-mono text-zinc-500">Belum ada versi</span>
                ) : (
                  <select
                    value={viewingVersion?.id ?? ""}
                    onChange={(e) => {
                      setViewingVersionId(e.target.value);
                      setCompareMode("none");
                    }}
                    className="rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-mono text-zinc-100"
                  >
                    {visibleVersions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} {v.id === activeVersionId ? "(Aktif)" : `(${v.status})`}
                      </option>
                    ))}
                  </select>
                )}

                {visibleVersions.length >= 2 && (
                  <div className="flex items-center gap-1 ml-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCompareMode((m) => (m === "side-by-side" ? "none" : "side-by-side"))
                      }
                      className={`rounded px-2.5 py-1 text-xs font-medium ${
                        compareMode === "side-by-side"
                          ? "bg-amber-500 text-zinc-950"
                          : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                      }`}
                    >
                      Diff: Side-by-Side
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompareMode((m) => (m === "split" ? "none" : "split"))}
                      className={`rounded px-2.5 py-1 text-xs font-medium ${
                        compareMode === "split"
                          ? "bg-amber-500 text-zinc-950"
                          : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                      }`}
                    >
                      Diff: Split Slider
                    </button>
                  </div>
                )}
              </div>

              {status === "IN_REVIEW" && role === "CLIENT" && isViewingActive && (
                <button
                  type="button"
                  onClick={() => setShowApproveModal(true)}
                  className="rounded bg-emerald-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                >
                  Approve Final (ACC)
                </button>
              )}
            </div>

            {/* Video Viewport */}
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black flex items-center justify-center">
              {!viewingVersion ? (
                <p className="text-sm text-zinc-500 px-6 text-center">
                  {status === "WAITING_DP"
                    ? "Menunggu pembayaran DP oleh Klien sebelum Editor dapat mengunggah draf."
                    : "Belum ada versi yang dipublikasikan. Pilih role EDITOR untuk mengunggah draf, lalu PRODUCER untuk Publish."}
                </p>
              ) : !viewingVersion.videoSrc ? (
                <div className="text-center space-y-1 px-6">
                  <p className="text-sm font-mono text-amber-400">
                    Memutar {viewingVersion.label} ({viewingVersion.status})
                  </p>
                  <p className="text-xs text-zinc-500">
                    Pilih file MP4 lokal atau muat key R2 di panel atas untuk memutar video nyata.
                  </p>
                </div>
              ) : compareMode === "side-by-side" && previousVersion ? (
                <div className="grid grid-cols-2 w-full h-full gap-1 bg-zinc-900">
                  <div className="relative h-full">
                    <span className="absolute top-2 left-2 z-10 rounded bg-black/70 px-2 py-0.5 text-[11px] font-mono">
                      {previousVersion.label} (Lama)
                    </span>
                    <video
                      ref={diffVideoBRef}
                      src={previousVersion.videoSrc}
                      muted
                      playsInline
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="relative h-full">
                    <span className="absolute top-2 left-2 z-10 rounded bg-amber-500 px-2 py-0.5 text-[11px] font-mono text-zinc-950 font-semibold">
                      {viewingVersion.label} (Baru)
                    </span>
                    <video
                      ref={diffVideoARef}
                      src={viewingVersion.videoSrc}
                      playsInline
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                      className="h-full w-full object-contain"
                    />
                  </div>
                </div>
              ) : compareMode === "split" && previousVersion ? (
                <div className="relative h-full w-full select-none">
                  <video
                    ref={diffVideoBRef}
                    src={previousVersion.videoSrc}
                    muted
                    playsInline
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                  <div
                    className="absolute inset-0 overflow-hidden"
                    style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
                  >
                    <video
                      ref={diffVideoARef}
                      src={viewingVersion.videoSrc}
                      playsInline
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    className="absolute bottom-3 left-1/2 -translate-x-1/2 w-1/2 z-20 accent-amber-500"
                  />
                </div>
              ) : (
                <video
                  ref={mainVideoRef}
                  src={viewingVersion.videoSrc}
                  playsInline
                  onClick={togglePlay}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                  className="h-full w-full cursor-pointer object-contain"
                />
              )}
            </div>

            {/* Seekbar + Markers */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-2.5">
              <div
                ref={seekbarRef}
                onClick={(e) => {
                  if (!seekbarRef.current || !duration) return;
                  const rect = seekbarRef.current.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  seekTo(ratio * duration);
                }}
                className="relative h-3 w-full cursor-pointer rounded-full bg-zinc-800"
              >
                <div className="h-full rounded-full bg-zinc-400" style={{ width: `${progressPct}%` }} />
                {duration > 0 &&
                  viewingComments.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        seekTo(c.seconds, false);
                      }}
                      style={{ left: `${Math.min(100, (c.seconds / duration) * 100)}%` }}
                      title={`${formatTimecode(c.seconds)} — ${c.text}`}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3.5 w-3.5 rounded-full border-2 border-zinc-950 bg-amber-400"
                    />
                  ))}
              </div>

              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!viewingVersion?.videoSrc}
                    onClick={togglePlay}
                    className="rounded bg-zinc-800 px-3 py-1 font-medium hover:bg-zinc-700 disabled:opacity-40"
                  >
                    {isPlaying ? "Pause" : "Play"}
                  </button>
                  <span className="font-mono tabular-nums text-zinc-300">
                    {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  </span>
                </div>

                {isViewingActive && status === "IN_REVIEW" && (
                  <button
                    type="button"
                    onClick={() => setPinnedSec(Math.floor(currentTime))}
                    className="rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-amber-300 hover:bg-amber-500/20"
                  >
                    Pin Waktu ({formatTimecode(currentTime)})
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Panel Komentar & Submit Revisi */}
          <aside className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 flex flex-col space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                Catatan {viewingVersion ? viewingVersion.label : ""} ({viewingComments.length})
              </h2>
              {isViewingActive ? (
                <span className="text-[11px] font-mono text-emerald-400">Versi Aktif</span>
              ) : (
                viewingVersion && (
                  <span className="text-[11px] font-mono text-zinc-400">Arsip (Read-Only)</span>
                )
              )}
            </div>

            {!isViewingActive && viewingVersion && (
              <div className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-400 flex items-center justify-between">
                <span>Mode Arsip — komentar dikunci.</span>
                {activeVersionId && (
                  <button
                    type="button"
                    onClick={() => setViewingVersionId(activeVersionId)}
                    className="text-amber-400 hover:underline font-medium"
                  >
                    Ke Versi Aktif
                  </button>
                )}
              </div>
            )}

            {isViewingActive && status === "IN_REVIEW" && (
              <form onSubmit={handleAddComment} className="space-y-2">
                <textarea
                  rows={2}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={`Tulis catatan @ ${formatTimecode(pinnedSec ?? Math.floor(currentTime))}...`}
                  className="w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim()}
                  className="w-full rounded bg-zinc-800 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
                >
                  + Tambah Catatan Draft
                </button>
              </form>
            )}

            <div className="flex-1 space-y-2 overflow-y-auto max-h-72 pr-1">
              {viewingComments.length === 0 ? (
                <p className="text-xs text-zinc-500">Belum ada catatan pada versi ini.</p>
              ) : (
                viewingComments.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => seekTo(c.seconds, true)}
                    className="w-full text-left rounded border border-zinc-800 bg-zinc-950/70 p-2.5 hover:border-zinc-700"
                  >
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="font-mono font-semibold text-amber-400">
                        {formatTimecode(c.seconds)} · Ronde #{c.roundNumber}
                      </span>
                      <span className="text-zinc-500">
                        {c.locked ? "Terkunci" : "Draft"}
                      </span>
                    </div>
                    <p className="text-sm text-zinc-200">{c.text}</p>
                  </button>
                ))
              )}
            </div>

            {status === "IN_REVIEW" && role === "CLIENT" && isViewingActive && (
              <button
                type="button"
                onClick={handleSubmitRevision}
                className="w-full rounded bg-amber-500 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
              >
                Submit Revisi ({draftCommentsOnActive.length} catatan) — Potong Kuota
              </button>
            )}
          </aside>
        </section>
      </div>

      {/* Modal Konfirmasi Approve Final */}
      {showApproveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="max-w-md w-full rounded-lg border border-zinc-800 bg-zinc-900 p-5 space-y-4">
            <h3 className="text-base font-semibold">Konfirmasi Digital Sign-Off (ACC)</h3>
            <p className="text-sm text-zinc-300">
              Anda akan menyetujui <strong>{activeVersion?.label}</strong> sebagai versi final. Setelah disetujui, revisi ditutup dan{" "}
              <strong>Invoice Pelunasan sebesar {formatIDR(finalDueAmount)}</strong> akan otomatis diterbitkan.
            </p>
            {draftCommentsOnActive.length > 0 && (
              <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-300">
                Perhatian: Anda memiliki {draftCommentsOnActive.length} catatan draft yang belum disubmit. Catatan tersebut tidak akan diproses jika Anda langsung Approve.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowApproveModal(false)}
                className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmApprove}
                className="rounded bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Ya, Approve Final
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

