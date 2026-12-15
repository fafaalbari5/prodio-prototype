"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReviewComment } from "@/modules/media/types";

type Props = {
  src: string;
  currentTime: number;
  duration: number;
  onSeek: (sec: number) => void;
  comments?: ReviewComment[];
  accentVariant?: "amber" | "neutral";
  heightClass?: string;
};

const BAR_COUNT = 72;

function buildFallbackPeaks(seedStr: string): number[] {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) | 0;
  }
  return Array.from({ length: BAR_COUNT }, (_, idx) => {
    const val = Math.abs(Math.sin((idx + 1) * 0.45 + (hash % 17))) * 0.65 + 0.25;
    return Number(val.toFixed(2));
  });
}

export function AudioWaveform({
  src,
  currentTime,
  duration,
  onSeek,
  comments = [],
  accentVariant = "amber",
  heightClass = "h-20",
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fallback = useMemo(() => buildFallbackPeaks(src), [src]);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let audioCtx: AudioContext | null = null;

    async function extractPeaks() {
      try {
        const res = await fetch(src, { signal: controller.signal });
        if (!res.ok) return;
        const arrayBuf = await res.arrayBuffer();
        if (controller.signal.aborted) return;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;

        audioCtx = new AudioCtx();
        const decoded = await audioCtx.decodeAudioData(arrayBuf);
        if (controller.signal.aborted) return;

        const channelData = decoded.getChannelData(0);
        const blockSize = Math.max(1, Math.floor(channelData.length / BAR_COUNT));
        const rawPeaks: number[] = [];

        for (let i = 0; i < BAR_COUNT; i++) {
          const start = i * blockSize;
          let sum = 0;
          for (let j = 0; j < blockSize; j++) {
            sum += Math.abs(channelData[start + j] ?? 0);
          }
          rawPeaks.push(sum / blockSize);
        }

        const maxPeak = Math.max(...rawPeaks, 0.001);
        setPeaks(
          rawPeaks.map((p) => Math.max(0.12, Number((p / maxPeak).toFixed(2))))
        );
      } catch {
        // Fallback deterministik tetap tampil jika decode dibatalkan atau gagal
      } finally {
        if (audioCtx && audioCtx.state !== "closed") {
          void audioCtx.close().catch(() => undefined);
        }
      }
    }

    void extractPeaks();

    return () => {
      controller.abort();
      if (audioCtx && audioCtx.state !== "closed") {
        void audioCtx.close().catch(() => undefined);
      }
    };
  }, [src]);

  const bars = peaks ?? fallback;
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current || !duration) return;
    const rect = containerRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  const activeColor = accentVariant === "amber" ? "bg-amber-500" : "bg-zinc-200";

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      title="Klik di waveform untuk melompat ke detik tertentu"
      className={`relative w-full ${heightClass} flex items-end gap-[2px] cursor-pointer select-none rounded bg-zinc-900/70 px-2 pt-3 pb-2 border border-zinc-800/80`}
    >
      {bars.map((amp, idx) => {
        const barPct = ((idx + 0.5) / bars.length) * 100;
        const isPlayed = barPct <= progressPct;
        return (
          <div
            key={idx}
            style={{ height: `${Math.round(amp * 100)}%` }}
            className={`flex-1 rounded-t-sm transition-colors ${
              isPlayed ? activeColor : "bg-zinc-700 hover:bg-zinc-600"
            }`}
          />
        );
      })}

      {/* Marker komentar di sepanjang tepi bawah waveform (ala SoundCloud) */}
      {duration > 0 &&
        comments.map((c) => {
          if (c.timestampSec === null) return null;
          const leftPct = Math.min(100, (c.timestampSec / duration) * 100);
          return (
            <button
              key={c.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSeek(c.timestampSec!);
              }}
              style={{ left: `${leftPct}%` }}
              title={c.body}
              className="absolute bottom-0.5 -translate-x-1/2 h-2.5 w-2.5 rounded-sm bg-amber-300 border border-zinc-950 hover:scale-125 transition-transform"
            />
          );
        })}
    </div>
  );
}

