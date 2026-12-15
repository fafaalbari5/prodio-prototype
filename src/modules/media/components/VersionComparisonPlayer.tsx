"use client";

import { useEffect, useRef, useState } from "react";
import { formatTimecode } from "@/modules/media/components/MultiFormatReviewer";
import type { AssetCategory, SafeAssetVersionView } from "@/modules/media/types";

function safePlay(el: HTMLMediaElement | null) {
  if (!el) return;
  const p = el.play();
  if (p !== undefined) {
    p.catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "AbortError") return;
    });
  }
}

type Props = {
  category: AssetCategory;
  versions: SafeAssetVersionView[];
  leftVersion: SafeAssetVersionView;
  rightVersion: SafeAssetVersionView;
  onChangeLeft: (id: string) => void;
  onChangeRight: (id: string) => void;
  onClose: () => void;
};

export function VersionComparisonPlayer({
  category,
  versions,
  leftVersion,
  rightVersion,
  onChangeLeft,
  onChangeRight,
  onClose,
}: Props) {
  const videoLeftRef = useRef<HTMLVideoElement | null>(null);
  const videoRightRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);

  const [visualMode, setVisualMode] = useState<"split" | "side-by-side">(
    category === "VIDEO" ? "side-by-side" : "split"
  );
  const [splitPct, setSplitPct] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeAudioTrack, setActiveAudioTrack] = useState<"A" | "B">("B");
  const [buffering, setBuffering] = useState({ a: false, b: false });

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const handleSwapVersions = () => {
    const prevLeft = leftVersion.id;
    onChangeLeft(rightVersion.id);
    onChangeRight(prevLeft);
  };

  // Drag handler untuk Split Wipe langsung di atas viewport
  const updateSplitFromPointer = (clientX: number) => {
    if (!splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    setSplitPct(Number(pct.toFixed(1)));
  };

  const handleSplitPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setIsDraggingSplit(true);
    updateSplitFromPointer(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    updateSplitFromPointer(e.clientX);
  };

  const handleSplitPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    setIsDraggingSplit(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Transport controls (Video & Audio)
  const toggleSyncPlay = () => {
    if (category === "AUDIO") {
      const el = audioRef.current;
      if (!el) return;
      if (el.paused) {
        isPlayingRef.current = true;
        setIsPlaying(true);
        safePlay(el);
      } else {
        isPlayingRef.current = false;
        setIsPlaying(false);
        el.pause();
      }
      return;
    }

    const a = videoLeftRef.current;
    const b = videoRightRef.current;
    if (!a || !b) return;
    if (a.paused) {
      b.currentTime = a.currentTime;
      isPlayingRef.current = true;
      setIsPlaying(true);
      safePlay(a);
      safePlay(b);
    } else {
      isPlayingRef.current = false;
      setIsPlaying(false);
      a.pause();
      b.pause();
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!seekbarRef.current || !duration) return;
    const rect = seekbarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * duration;
    setCurrentTime(target);

    if (category === "AUDIO") {
      if (audioRef.current) audioRef.current.currentTime = target;
    } else {
      if (videoLeftRef.current) videoLeftRef.current.currentTime = target;
      if (videoRightRef.current) videoRightRef.current.currentTime = target;
    }
  };

  const handleVolumeChange = (nextVol: number) => {
    setVolume(nextVol);
    const muted = nextVol === 0;
    setIsMuted(muted);
    if (category === "AUDIO" && audioRef.current) {
      audioRef.current.volume = nextVol;
      audioRef.current.muted = muted;
    }
    if (videoRightRef.current) {
      videoRightRef.current.volume = nextVol;
      videoRightRef.current.muted = muted;
    }
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (category === "AUDIO" && audioRef.current) {
      audioRef.current.muted = nextMuted;
    }
    if (videoRightRef.current) {
      videoRightRef.current.muted = nextMuted;
    }
  };

  const handleWaiting = (side: "a" | "b") => {
    setBuffering((prev) => ({ ...prev, [side]: true }));
    videoLeftRef.current?.pause();
    videoRightRef.current?.pause();
  };

  const handleCanPlay = (side: "a" | "b") => {
    setBuffering((prev) => {
      const next = { ...prev, [side]: false };
      if (!next.a && !next.b && isPlayingRef.current) {
        if (videoLeftRef.current && videoRightRef.current) {
          videoRightRef.current.currentTime = videoLeftRef.current.currentTime;
          safePlay(videoLeftRef.current);
          safePlay(videoRightRef.current);
        }
      }
      return next;
    });
  };

  const handleSwitchAudioTrack = (track: "A" | "B") => {
    if (track === activeAudioTrack) return;
    const el = audioRef.current;
    const resumeAt = el?.currentTime ?? currentTime;
    const wasPlaying = el ? !el.paused : false;
    setActiveAudioTrack(track);

    requestAnimationFrame(() => {
      const updated = audioRef.current;
      if (!updated) return;
      updated.currentTime = resumeAt;
      if (wasPlaying) safePlay(updated);
    });
  };

  if (!leftVersion.previewUrl || !rightVersion.previewUrl) {
    return (
      <div className="rounded-lg border border-zinc-800 bg-black p-6 text-center text-sm text-zinc-500">
        Minimal 2 versi preview diperlukan untuk mode perbandingan.
      </div>
    );
  }

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="space-y-3">
      {/* Unified Comparison Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium text-zinc-400">Bandingkan</span>
          <select
            value={leftVersion.id}
            onChange={(e) => onChangeLeft(e.target.value)}
            aria-label="Versi Kiri"
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-zinc-200 focus:border-amber-500 focus:outline-none"
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.versionNumber}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleSwapVersions}
            title="Tukar posisi versi"
            className="rounded border border-zinc-700 bg-zinc-800/80 px-1.5 py-1 text-zinc-300 hover:bg-zinc-700"
          >
            ⇄
          </button>

          <select
            value={rightVersion.id}
            onChange={(e) => onChangeRight(e.target.value)}
            aria-label="Versi Kanan"
            className="rounded border border-amber-500/50 bg-zinc-950 px-2 py-1 font-mono text-amber-300 focus:border-amber-500 focus:outline-none"
          >
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.versionNumber}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          {category !== "AUDIO" && (
            <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setVisualMode("split")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  visualMode === "split"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Split Wipe
              </button>
              <button
                type="button"
                onClick={() => setVisualMode("side-by-side")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  visualMode === "side-by-side"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Side-by-Side
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-700"
          >
            Tutup
          </button>
        </div>
      </div>

      {/* Viewport */}
      {category === "AUDIO" ? (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-zinc-400">
              A/B Audio Switch (Sinkron pada detik yang sama)
            </span>
            <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleSwitchAudioTrack("A")}
                className={`rounded px-3 py-1 font-mono font-semibold transition-colors ${
                  activeAudioTrack === "A"
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Track A · v{leftVersion.versionNumber}
              </button>
              <button
                type="button"
                onClick={() => handleSwitchAudioTrack("B")}
                className={`rounded px-3 py-1 font-mono font-semibold transition-colors ${
                  activeAudioTrack === "B"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Track B · v{rightVersion.versionNumber}
              </button>
            </div>
          </div>

          <audio
            ref={audioRef}
            src={activeAudioTrack === "A" ? leftVersion.previewUrl : rightVersion.previewUrl}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
            className="hidden"
          />

          <div className="h-16 rounded-md border border-zinc-800 bg-zinc-900/60 flex items-center justify-center text-xs font-mono text-zinc-300">
            {isPlaying
              ? `♪ Memutar Track ${activeAudioTrack} (v${
                  activeAudioTrack === "A"
                    ? leftVersion.versionNumber
                    : rightVersion.versionNumber
                })`
              : `Siap — Track ${activeAudioTrack} (v${
                  activeAudioTrack === "A"
                    ? leftVersion.versionNumber
                    : rightVersion.versionNumber
                })`}
          </div>
        </div>
      ) : visualMode === "side-by-side" ? (
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-2">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-mono text-zinc-200">
                v{leftVersion.versionNumber} · Kiri
              </span>
            </div>
            <div className="aspect-video overflow-hidden rounded border border-zinc-800 bg-black flex items-center justify-center">
              {category === "IMAGE" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={leftVersion.previewUrl}
                  alt={`v${leftVersion.versionNumber}`}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <video
                  ref={videoLeftRef}
                  src={leftVersion.previewUrl}
                  muted
                  playsInline
                  onWaiting={() => handleWaiting("a")}
                  onCanPlay={() => handleCanPlay("a")}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                  className="h-full w-full object-contain"
                />
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="rounded bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[11px] font-mono text-amber-300">
                v{rightVersion.versionNumber} · Kanan
              </span>
            </div>
            <div className="aspect-video overflow-hidden rounded border border-zinc-800 bg-black flex items-center justify-center">
              {category === "IMAGE" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={rightVersion.previewUrl}
                  alt={`v${rightVersion.versionNumber}`}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <video
                  ref={videoRightRef}
                  src={rightVersion.previewUrl}
                  playsInline
                  onWaiting={() => handleWaiting("b")}
                  onCanPlay={() => handleCanPlay("b")}
                  className="h-full w-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Split Wipe Interaktif langsung di atas layar */
        <div
          ref={splitContainerRef}
          onPointerDown={handleSplitPointerDown}
          onPointerMove={handleSplitPointerMove}
          onPointerUp={handleSplitPointerUp}
          className="relative aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black select-none touch-none cursor-ew-resize"
        >
          {category === "IMAGE" ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={leftVersion.previewUrl}
                alt={`v${leftVersion.versionNumber}`}
                className="absolute inset-0 h-full w-full object-contain pointer-events-none"
              />
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={rightVersion.previewUrl}
                  alt={`v${rightVersion.versionNumber}`}
                  className="h-full w-full object-contain"
                />
              </div>
            </>
          ) : (
            <>
              <video
                ref={videoLeftRef}
                src={leftVersion.previewUrl}
                muted
                playsInline
                onWaiting={() => handleWaiting("a")}
                onCanPlay={() => handleCanPlay("a")}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                className="absolute inset-0 h-full w-full object-contain pointer-events-none"
              />
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
              >
                <video
                  ref={videoRightRef}
                  src={rightVersion.previewUrl}
                  playsInline
                  onWaiting={() => handleWaiting("b")}
                  onCanPlay={() => handleCanPlay("b")}
                  className="h-full w-full object-contain"
                />
              </div>
            </>
          )}

          {/* Label Pojok Kiri & Kanan */}
          <span className="pointer-events-none absolute top-3 left-3 rounded bg-zinc-950/80 border border-zinc-700 px-2 py-0.5 text-[11px] font-mono text-zinc-200">
            v{leftVersion.versionNumber}
          </span>
          <span className="pointer-events-none absolute top-3 right-3 rounded bg-amber-500 px-2 py-0.5 text-[11px] font-mono font-semibold text-zinc-950">
            v{rightVersion.versionNumber}
          </span>

          {/* Garis Pembatas + Handle Lingkaran Tengah */}
          <div
            style={{ left: `${splitPct}%` }}
            className="pointer-events-none absolute inset-y-0 -translate-x-1/2 w-0.5 bg-amber-400 shadow"
          >
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-8 w-8 rounded-full bg-amber-500 text-zinc-950 border-2 border-zinc-950 shadow-md flex items-center justify-center text-xs font-bold">
              ◂▸
            </div>
          </div>
        </div>
      )}

      {/* Unified Transport & Seekbar (untuk VIDEO & AUDIO) */}
      {(category === "VIDEO" || category === "AUDIO") && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-2.5">
          <div
            ref={seekbarRef}
            onClick={handleSeek}
            className="relative h-2.5 w-full cursor-pointer rounded-full bg-zinc-800"
          >
            <div
              className="h-full rounded-full bg-amber-500"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={toggleSyncPlay}
                aria-label={isPlaying ? "Pause" : "Play"}
                title={isPlaying ? "Pause" : "Play"}
                className="flex h-7 w-7 items-center justify-center rounded bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
              >
                {isPlaying ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
                    <rect x="6" y="4" width="4" height="16" rx="1" />
                    <rect x="14" y="4" width="4" height="16" rx="1" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 ml-0.5">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                )}
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? "Unmute" : "Mute"}
                  className="flex h-7 w-7 items-center justify-center rounded text-zinc-300 hover:bg-zinc-800"
                >
                  {isMuted || volume === 0 ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 text-zinc-500">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <line x1="23" y1="9" x2="17" y2="15" />
                      <line x1="17" y1="9" x2="23" y2="15" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    </svg>
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  className="w-16 accent-amber-500 cursor-pointer"
                />
              </div>

              <span className="font-mono tabular-nums text-zinc-300">
                {formatTimecode(currentTime)} / {formatTimecode(duration)}
              </span>
            </div>

            {(buffering.a || buffering.b) && (
              <span className="font-mono text-[11px] text-amber-400">
                Menyelaraskan buffering...
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
