"use client";

import { useRef, useState } from "react";
import {
  StudioPlayerCard,
  type StudioPlayerHandle,
} from "@/modules/media/components/StudioPlayerCard";
import type { AssetCategory, SafeAssetVersionView } from "@/modules/media/types";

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
  const leftPlayerRef = useRef<StudioPlayerHandle | null>(null);
  const rightPlayerRef = useRef<StudioPlayerHandle | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  // Khusus IMAGE: Split Wipe & Side-by-Side
  const [imageMode, setImageMode] = useState<"split" | "side-by-side">("split");
  const [splitPct, setSplitPct] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  const handleSwapVersions = () => {
    const prevLeft = leftVersion.id;
    onChangeLeft(rightVersion.id);
    onChangeRight(prevLeft);
  };

  // Drag handler untuk Split Wipe IMAGE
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

  const handleMatchTimestamp = () => {
    const leftTime = leftPlayerRef.current?.getCurrentTime() ?? 0;
    rightPlayerRef.current?.seekTo(leftTime);
  };

  if (!leftVersion.previewUrl || !rightVersion.previewUrl) {
    return (
      <div className="rounded-lg border border-zinc-800 bg-black p-6 text-center text-sm text-zinc-500">
        Minimal 2 versi preview diperlukan untuk mode perbandingan.
      </div>
    );
  }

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

        <div className="flex flex-wrap items-center gap-2">
          {category === "IMAGE" ? (
            <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setImageMode("split")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  imageMode === "split"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Split Wipe
              </button>
              <button
                type="button"
                onClick={() => setImageMode("side-by-side")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  imageMode === "side-by-side"
                    ? "bg-amber-500 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Side-by-Side
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleMatchTimestamp}
              title="Samakan posisi detik player kanan mengikuti player kiri"
              className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700"
            >
              Samakan Detik
            </button>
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
      {category === "IMAGE" ? (
        imageMode === "side-by-side" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-2">
            <div className="space-y-1.5">
              <span className="inline-block rounded bg-zinc-800 px-2 py-0.5 text-[11px] font-mono text-zinc-200">
                v{leftVersion.versionNumber} · Kiri
              </span>
              <div className="aspect-video overflow-hidden rounded border border-zinc-800 bg-black flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={leftVersion.previewUrl}
                  alt={`v${leftVersion.versionNumber}`}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="inline-block rounded bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[11px] font-mono text-amber-300">
                v{rightVersion.versionNumber} · Kanan
              </span>
              <div className="aspect-video overflow-hidden rounded border border-zinc-800 bg-black flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={rightVersion.previewUrl}
                  alt={`v${rightVersion.versionNumber}`}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            </div>
          </div>
        ) : (
          <div
            ref={splitContainerRef}
            onPointerDown={handleSplitPointerDown}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={handleSplitPointerUp}
            className="relative aspect-video w-full overflow-hidden rounded-lg border border-zinc-800 bg-black select-none touch-none cursor-ew-resize"
          >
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

            <span className="pointer-events-none absolute top-3 left-3 rounded bg-zinc-950/80 border border-zinc-700 px-2 py-0.5 text-[11px] font-mono text-zinc-200">
              v{leftVersion.versionNumber}
            </span>
            <span className="pointer-events-none absolute top-3 right-3 rounded bg-amber-500 px-2 py-0.5 text-[11px] font-mono font-semibold text-zinc-950">
              v{rightVersion.versionNumber}
            </span>

            <div
              style={{ left: `${splitPct}%` }}
              className="pointer-events-none absolute inset-y-0 -translate-x-1/2 w-0.5 bg-amber-400 shadow"
            >
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-8 w-8 rounded-full bg-amber-500 text-zinc-950 border-2 border-zinc-950 shadow-md flex items-center justify-center text-xs font-bold">
                ◂▸
              </div>
            </div>
          </div>
        )
      ) : (
        /* 2 Studio Player Independen (Play satu per satu, bebas tabrakan suara & drop FPS) */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <StudioPlayerCard
            ref={leftPlayerRef}
            kind={category}
            src={leftVersion.previewUrl}
            badgeText={`v${leftVersion.versionNumber} · ${leftVersion.fileName}`}
            badgeVariant="neutral"
            onPlayStart={() => rightPlayerRef.current?.pause()}
          />
          <StudioPlayerCard
            ref={rightPlayerRef}
            kind={category}
            src={rightVersion.previewUrl}
            badgeText={`v${rightVersion.versionNumber} · ${rightVersion.fileName}`}
            badgeVariant="accent"
            onPlayStart={() => leftPlayerRef.current?.pause()}
          />
        </div>
      )}
    </div>
  );
}
