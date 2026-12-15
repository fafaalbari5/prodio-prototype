"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type TimeCodedComment = {
  id: string;
  seconds: number;
  text: string;
  createdAt: string;
};

function formatTimecode(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "00:00";
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(1)} ${units[idx]}`;
}

export default function PocR2TimeCodedPage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);

  // Upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadStatus, setUploadStatus] = useState<"idle" | "uploading" | "done" | "error">("idle");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [storageKey, setStorageKey] = useState<string>("");
  const [manualKey, setManualKey] = useState<string>("");

  // Player state
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);

  // Time-coded comments state
  const [comments, setComments] = useState<TimeCodedComment[]>([]);
  const [pinnedSecond, setPinnedSecond] = useState<number | null>(null);
  const [commentText, setCommentText] = useState("");

  const sortedComments = useMemo(
    () => [...comments].sort((a, b) => a.seconds - b.seconds),
    [comments]
  );

  const loadPlaybackUrl = useCallback(async (key: string) => {
    setUploadError(null);
    const res = await fetch(`/api/r2/presign?key=${encodeURIComponent(key)}`);
    const data = (await res.json()) as { getUrl?: string; error?: string };
    if (!res.ok || !data.getUrl) {
      throw new Error(data.error ?? "Gagal memuat Presigned GET URL");
    }
    setStorageKey(key);
    setVideoUrl(data.getUrl);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
  }, []);

  const handleUpload = async () => {
    if (!selectedFile) return;

    setUploadStatus("uploading");
    setUploadProgress(0);
    setUploadError(null);

    try {
      const presignRes = await fetch("/api/r2/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: selectedFile.name,
          contentType: selectedFile.type || "video/mp4",
        }),
      });

      const presignData = (await presignRes.json()) as {
        putUrl?: string;
        key?: string;
        error?: string;
      };

      if (!presignRes.ok || !presignData.putUrl || !presignData.key) {
        throw new Error(presignData.error ?? "Gagal mendapatkan Presigned PUT URL");
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", presignData.putUrl!);
        xhr.setRequestHeader("Content-Type", selectedFile.type || "video/mp4");

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const pct = Math.round((event.loaded / event.total) * 100);
            setUploadProgress(pct);
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            reject(new Error(`R2 menolak upload (HTTP ${xhr.status}). Cek CORS Policy bucket.`));
          }
        };

        xhr.onerror = () => {
          reject(new Error("Network/CORS error saat upload langsung ke Cloudflare R2."));
        };

        xhr.send(selectedFile);
      });

      setUploadStatus("done");
      await loadPlaybackUrl(presignData.key);
    } catch (err) {
      setUploadStatus("error");
      setUploadError(err instanceof Error ? err.message : "Terjadi kesalahan upload.");
    }
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const seekTo = (seconds: number, autoPlay = false) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(seconds, duration || seconds));
    video.currentTime = clamped;
    setCurrentTime(clamped);
    if (autoPlay) {
      void video.play();
    }
  };

  const handleSeekbarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!seekbarRef.current || !duration) return;
    const rect = seekbarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const handlePinCurrentTime = () => {
    const video = videoRef.current;
    const sec = Math.floor(video?.currentTime ?? currentTime);
    if (video && !video.paused) {
      video.pause();
    }
    setPinnedSecond(sec);
  };

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed) return;

    const targetSec = pinnedSecond ?? Math.floor(videoRef.current?.currentTime ?? currentTime);
    setComments((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        seconds: targetSec,
        text: trimmed,
        createdAt: new Date().toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      },
    ]);
    setCommentText("");
    setPinnedSecond(null);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === "Space" && videoUrl) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [videoUrl]);

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 px-6 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="border-b border-zinc-800 pb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-amber-400">
              Technical Spike / PoC
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Direct-to-R2 Upload &amp; Time-Coded Video Review
            </h1>
          </div>
          {storageKey && (
            <span className="text-xs font-mono text-zinc-400 bg-zinc-900 border border-zinc-800 px-2.5 py-1 rounded">
              Key: {storageKey}
            </span>
          )}
        </header>

        {/* Bagian 1: Upload Direct-to-R2 */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-2 flex-1">
              <label className="block text-sm font-medium text-zinc-200">
                1. Unggah Video Proxy (MP4 H.264 disarankan) langsung ke Cloudflare R2
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    setSelectedFile(file);
                    setUploadStatus("idle");
                    setUploadProgress(0);
                    setUploadError(null);
                  }}
                  className="text-sm text-zinc-300 file:mr-3 file:rounded file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-zinc-100 hover:file:bg-zinc-700"
                />
                <button
                  type="button"
                  disabled={!selectedFile || uploadStatus === "uploading"}
                  onClick={handleUpload}
                  className="rounded bg-amber-500 px-4 py-1.5 text-sm font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {uploadStatus === "uploading" ? `Mengunggah ${uploadProgress}%...` : "Upload ke R2"}
                </button>
              </div>
              {selectedFile && (
                <p className="text-xs text-zinc-400">
                  File: {selectedFile.name} ({formatBytes(selectedFile.size)})
                </p>
              )}
            </div>

            {/* Muat ulang key yang sudah ada di R2 */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Atau muat key: poc/..."
                value={manualKey}
                onChange={(e) => setManualKey(e.target.value)}
                className="w-56 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-mono text-zinc-200 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={!manualKey.trim()}
                onClick={() => {
                  void loadPlaybackUrl(manualKey.trim()).catch((err: unknown) => {
                    setUploadError(err instanceof Error ? err.message : "Gagal memuat key");
                  });
                }}
                className="rounded border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
              >
                Muat Key
              </button>
            </div>
          </div>

          {uploadStatus === "uploading" && (
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded bg-zinc-800">
                <div
                  className="h-full bg-amber-500 transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {uploadError && (
            <p className="rounded border border-red-900/70 bg-red-950/50 px-3 py-2 text-xs text-red-300">
              {uploadError}
            </p>
          )}
        </section>

        {/* Bagian 2: Time-Coded Player + Panel Komentar */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Player */}
          <div className="lg:col-span-2 space-y-3">
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black flex items-center justify-center">
              {videoUrl ? (
                <>
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    playsInline
                    onClick={togglePlay}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onWaiting={() => setIsBuffering(true)}
                    onCanPlay={() => setIsBuffering(false)}
                    onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                    onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                    className="h-full w-full cursor-pointer object-contain"
                  />
                  {isBuffering && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40">
                      <span className="rounded bg-zinc-900/90 px-3 py-1 text-xs font-mono text-zinc-200">
                        Buffering...
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-zinc-500">
                  Unggah video atau masukkan key R2 untuk memulai review.
                </p>
              )}
            </div>

            {/* Custom Seekbar + Markers */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-3">
              <div
                ref={seekbarRef}
                onClick={handleSeekbarClick}
                className="relative h-3 w-full cursor-pointer rounded-full bg-zinc-800"
                title="Klik untuk melompat ke detik tertentu"
              >
                {/* Progress fill */}
                <div
                  className="h-full rounded-full bg-zinc-400"
                  style={{ width: `${progressPct}%` }}
                />

                {/* Time-coded comment markers */}
                {duration > 0 &&
                  sortedComments.map((comment) => {
                    const leftPct = Math.min(100, Math.max(0, (comment.seconds / duration) * 100));
                    return (
                      <button
                        key={comment.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          seekTo(comment.seconds, false);
                        }}
                        title={`${formatTimecode(comment.seconds)} — ${comment.text}`}
                        style={{ left: `${leftPct}%` }}
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3.5 w-3.5 rounded-full border-2 border-zinc-950 bg-amber-400 hover:scale-125 transition-transform"
                      />
                    );
                  })}
              </div>

              {/* Transport Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!videoUrl}
                    onClick={togglePlay}
                    className="rounded bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
                  >
                    {isPlaying ? "Pause" : "Play"}
                  </button>
                  <button
                    type="button"
                    disabled={!videoUrl}
                    onClick={toggleMute}
                    className="rounded bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
                  >
                    {isMuted ? "Unmute" : "Mute"}
                  </button>
                  <span className="ml-2 font-mono text-xs tabular-nums text-zinc-300">
                    {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={!videoUrl}
                  onClick={handlePinCurrentTime}
                  className="rounded border border-amber-500/50 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
                >
                  Pin Waktu ({formatTimecode(currentTime)})
                </button>
              </div>
            </div>
          </div>

          {/* Panel Catatan Time-Coded */}
          <aside className="flex flex-col rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Catatan Revisi ({sortedComments.length})</h2>
              <span className="font-mono text-xs text-amber-400">
                Target: {formatTimecode(pinnedSecond ?? Math.floor(currentTime))}
              </span>
            </div>

            <form onSubmit={handleAddComment} className="space-y-2">
              <textarea
                rows={3}
                disabled={!videoUrl}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Tulis catatan revisi pada detik ini..."
                className="w-full rounded border border-zinc-700 bg-zinc-950 p-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none disabled:opacity-40"
              />
              <button
                type="submit"
                disabled={!videoUrl || !commentText.trim()}
                className="w-full rounded bg-amber-500 py-1.5 text-sm font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Tambah Catatan @ {formatTimecode(pinnedSecond ?? Math.floor(currentTime))}
              </button>
            </form>

            <div className="flex-1 space-y-2 overflow-y-auto max-h-96 pr-1">
              {sortedComments.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  Belum ada catatan. Putar video, lalu klik &quot;Pin Waktu&quot; atau langsung tulis catatan.
                </p>
              ) : (
                sortedComments.map((comment) => {
                  const isActive = Math.abs(currentTime - comment.seconds) <= 1;
                  return (
                    <button
                      key={comment.id}
                      type="button"
                      onClick={() => seekTo(comment.seconds, true)}
                      className={`w-full text-left rounded border p-2.5 transition-colors ${
                        isActive
                          ? "border-amber-500/70 bg-amber-500/10"
                          : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-mono font-semibold text-amber-400">
                          {formatTimecode(comment.seconds)}
                        </span>
                        <span className="text-zinc-500">{comment.createdAt}</span>
                      </div>
                      <p className="text-sm text-zinc-200 leading-snug">{comment.text}</p>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </section>
      </div>
    </main>
  );
}

