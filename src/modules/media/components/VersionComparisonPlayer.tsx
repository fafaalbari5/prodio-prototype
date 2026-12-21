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
      <div className="border border-grid bg-muted-surface p-8 text-center font-mono text-xs uppercase tracking-[0.075em] text-ink-muted">
        Minimal 2 versi preview diperlukan untuk mode perbandingan.
      </div>
    );
  }

  return (
    <div className="border border-grid bg-canvas">
      {/* Unified Comparison Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-grid bg-subtle px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted">
            Bandingkan
          </span>
          <select
            value={leftVersion.id}
            onChange={(e) => onChangeLeft(e.target.value)}
            aria-label="Versi Kiri"
            className="min-h-[34px] border border-input-border bg-canvas px-2.5 py-1 font-mono text-ink focus:outline-none"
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
            className="min-h-[34px] border border-input-border bg-canvas px-2 py-1 font-mono text-ink hover:bg-muted-surface"
          >
            ⇄
          </button>

          <select
            value={rightVersion.id}
            onChange={(e) => onChangeRight(e.target.value)}
            aria-label="Versi Kanan"
            className="min-h-[34px] border border-accent-electric bg-state-active-bg px-2.5 py-1 font-mono text-state-active-ink focus:outline-none"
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
            <div className="inline-flex border border-grid bg-canvas text-xs">
              <button
                type="button"
                onClick={() => setImageMode("split")}
                className={`min-h-[34px] px-3 py-1 font-mono text-[11px] uppercase tracking-[0.075em] transition-colors ${
                  imageMode === "split"
                    ? "bg-brand-action text-brand-action-ink font-medium"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Split Wipe
              </button>
              <button
                type="button"
                onClick={() => setImageMode("side-by-side")}
                className={`min-h-[34px] border-l border-grid px-3 py-1 font-mono text-[11px] uppercase tracking-[0.075em] transition-colors ${
                  imageMode === "side-by-side"
                    ? "bg-brand-action text-brand-action-ink font-medium"
                    : "text-ink-muted hover:text-ink"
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
              className="min-h-[34px] border border-input-border bg-canvas px-3 py-1 font-mono text-[11px] uppercase tracking-[0.075em] text-ink hover:bg-muted-surface"
            >
              Samakan Detik
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] border border-input-border bg-canvas px-3 py-1 font-mono text-[11px] uppercase tracking-[0.075em] text-ink hover:bg-muted-surface"
          >
            Tutup
          </button>
        </div>
      </div>

      {/* Viewport */}
      {category === "IMAGE" ? (
        imageMode === "side-by-side" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-grid">
            <div className="bg-canvas p-3 space-y-2">
              <span className="inline-block bg-muted-surface px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] text-ink-muted">
                ■ v{leftVersion.versionNumber} · Kiri
              </span>
              <div className="aspect-video overflow-hidden border border-grid bg-black flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={leftVersion.previewUrl}
                  alt={`v${leftVersion.versionNumber}`}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            </div>

            <div className="bg-canvas p-3 space-y-2">
              <span className="inline-block bg-state-active-bg px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] text-state-active-ink">
                ■ v{rightVersion.versionNumber} · Kanan
              </span>
              <div className="aspect-video overflow-hidden border border-grid bg-black flex items-center justify-center">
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
            className="relative aspect-video w-full overflow-hidden bg-black select-none touch-none cursor-ew-resize"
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

            <span className="pointer-events-none absolute top-3 left-3 border border-grid bg-canvas px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] text-ink">
              v{leftVersion.versionNumber}
            </span>
            <span className="pointer-events-none absolute top-3 right-3 bg-brand-action px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.075em] text-brand-action-ink">
              v{rightVersion.versionNumber}
            </span>

            <div
              style={{ left: `${splitPct}%` }}
              className="pointer-events-none absolute inset-y-0 -translate-x-1/2 w-0.5 bg-accent-electric"
            >
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-8 w-7 bg-brand-action text-brand-action-ink border border-canvas flex items-center justify-center font-mono text-xs font-semibold">
                ◂▸
              </div>
            </div>
          </div>
        )
      ) : (
        /* 2 Studio Player Independen dengan shared 1px grid seam */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-px bg-grid">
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
