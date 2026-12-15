"use client";

import { useState } from "react";

type MediaCategory = "VIDEO" | "IMAGE" | "AUDIO";

type PipelineResult = {
  originalKey: string;
  previewKey: string;
  previewUrl: string;
  originalSizeBytes: number;
  previewSizeBytes: number;
  durationMs: number;
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(1)} ${units[idx]}`;
}

export default function PocWatermarkPage() {
  const [category, setCategory] = useState<MediaCategory>("IMAGE");
  const [file, setFile] = useState<File | null>(null);
  const [stage, setStage] = useState<"idle" | "uploading" | "watermarking" | "ready" | "error">("idle");
  const [uploadPct, setUploadPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [unlockedOriginalUrl, setUnlockedOriginalUrl] = useState<string | null>(null);

  const acceptMap: Record<MediaCategory, string> = {
    IMAGE: "image/png,image/jpeg,image/webp",
    VIDEO: "video/mp4,video/quicktime,video/webm",
    AUDIO: "audio/mpeg,audio/wav,audio/mp3,audio/ogg",
  };

  const handleRunPipeline = async () => {
    if (!file) return;
    setErrorMsg(null);
    setResult(null);
    setUnlockedOriginalUrl(null);
    setUploadPct(0);

    try {
      // 1. Minta Presigned PUT URL untuk file ASLI (tanpa watermark)
      setStage("uploading");
      const presignRes = await fetch("/api/poc-watermark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "presign-original",
          fileName: file.name,
          contentType: file.type || "application/octet-stream",
          category,
        }),
      });
      const presignData = (await presignRes.json()) as {
        putUrl?: string;
        key?: string;
        error?: string;
      };
      if (!presignRes.ok || !presignData.putUrl || !presignData.key) {
        throw new Error(presignData.error ?? "Gagal meminta Presigned PUT URL");
      }

      // 2. Upload file asli langsung dari browser Editor ke Cloudflare R2
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", presignData.putUrl!);
        xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadPct(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error(`Upload R2 gagal (HTTP ${xhr.status}).`));
        };
        xhr.onerror = () => reject(new Error("Network/CORS error saat upload ke R2."));
        xhr.send(file);
      });

      // 3. Jalankan Auto-Watermark Pipeline di backend (sharp / ffmpeg)
      setStage("watermarking");
      const wmRes = await fetch("/api/poc-watermark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "process-watermark",
          originalKey: presignData.key,
          category,
        }),
      });
      const wmData = (await wmRes.json()) as PipelineResult & { error?: string };
      if (!wmRes.ok || !wmData.previewUrl) {
        throw new Error(wmData.error ?? "Auto-Watermark Pipeline gagal");
      }

      setResult(wmData);
      setStage("ready");
    } catch (err) {
      setStage("error");
      setErrorMsg(err instanceof Error ? err.message : "Terjadi kesalahan");
    }
  };

  const handleSimulatePaidUnlock = async () => {
    if (!result) return;
    setErrorMsg(null);
    const res = await fetch(`/api/poc-watermark?key=${encodeURIComponent(result.originalKey)}`);
    const data = (await res.json()) as { getUrl?: string; error?: string };
    if (!res.ok || !data.getUrl) {
      setErrorMsg(data.error ?? "Gagal membuka file asli");
      return;
    }
    setUnlockedOriginalUrl(data.getUrl);
  };

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-6 py-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="border-b border-zinc-800 pb-4">
          <p className="text-xs font-mono uppercase tracking-wider text-amber-400">
            PoC Modul 1 — Auto-Watermark Pipeline
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            Upload File Asli → Auto Downscale &amp; Watermark → Kunci Master
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Menggunakan <code className="text-zinc-200">sharp</code> untuk Gambar dan{" "}
            <code className="text-zinc-200">ffmpeg</code> untuk Video/Audio di atas Cloudflare R2.
          </p>
        </header>

        {/* Form Upload Editor */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(["IMAGE", "VIDEO", "AUDIO"] as MediaCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategory(cat);
                  setFile(null);
                  setStage("idle");
                  setResult(null);
                  setUnlockedOriginalUrl(null);
                }}
                className={`rounded px-3.5 py-1.5 text-xs font-semibold ${
                  category === cat
                    ? "bg-amber-500 text-zinc-950"
                    : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="file"
              accept={acceptMap[category]}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setStage("idle");
                setErrorMsg(null);
              }}
              className="text-sm text-zinc-300 file:mr-3 file:rounded file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-zinc-100 hover:file:bg-zinc-700"
            />
            <button
              type="button"
              disabled={!file || stage === "uploading" || stage === "watermarking"}
              onClick={handleRunPipeline}
              className="rounded bg-amber-500 px-4 py-1.5 text-sm font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
            >
              {stage === "uploading"
                ? `Uploading Asli (${uploadPct}%)...`
                : stage === "watermarking"
                ? "Memproses Watermark..."
                : "Upload Asli & Auto-Watermark"}
            </button>
          </div>

          {errorMsg && (
            <p className="rounded border border-red-900 bg-red-950/60 px-3 py-2 text-xs text-red-300">
              {errorMsg}
            </p>
          )}
        </section>

        {/* Hasil Preview Terproteksi */}
        {result && (
          <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-emerald-400">
                  Preview Ber-Watermark Siap untuk Klien
                </h2>
                <p className="text-xs text-zinc-400 font-mono">
                  Asli: {formatBytes(result.originalSizeBytes)} → Preview:{" "}
                  {formatBytes(result.previewSizeBytes)} ({result.durationMs} ms)
                </p>
              </div>
              <button
                type="button"
                onClick={handleSimulatePaidUnlock}
                className="rounded bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Simulasi Lunas (PAID) → Buka File Asli
              </button>
            </div>

            <div className="rounded border border-zinc-800 bg-black p-3 flex justify-center">
              {category === "IMAGE" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={result.previewUrl}
                  alt="Watermarked preview"
                  className="max-h-96 object-contain"
                />
              )}
              {category === "VIDEO" && (
                <video src={result.previewUrl} controls className="max-h-96 w-full" />
              )}
              {category === "AUDIO" && (
                <audio src={result.previewUrl} controls className="w-full my-6" />
              )}
            </div>

            <div className="text-xs font-mono text-zinc-400 space-y-1">
              <p>R2 Original (Terkunci): {result.originalKey}</p>
              <p>R2 Preview (Ber-Watermark): {result.previewKey}</p>
            </div>

            {unlockedOriginalUrl && (
              <div className="rounded border border-emerald-500/50 bg-emerald-950/40 p-3 flex items-center justify-between">
                <span className="text-xs text-emerald-200">
                  Status PAID terverifikasi! File asli resolusi penuh tanpa watermark siap diunduh:
                </span>
                <a
                  href={unlockedOriginalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded bg-emerald-400 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-300"
                >
                  Download Asli (Clean)
                </a>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

