"use client";

import { useEffect, useRef, useState } from "react";
import { AudioWaveform } from "@/modules/media/components/AudioWaveform";
import { pauseOtherMediaElements } from "@/modules/media/utils/media-exclusivity";
import type {
  AnnotationShape,
  AssetCategory,
  ReviewComment,
  SafeAssetVersionView,
} from "@/modules/media/types";

export type AnnotationTool = "arrow" | "line" | "rect" | "circle" | "freehand" | "pin";

export function formatTimecode(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "00:00";
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

type Props = {
  category: AssetCategory;
  version: SafeAssetVersionView;
  comments: ReviewComment[];
  canAnnotate: boolean;
  isDrawingActive: boolean;
  annotationTool: AnnotationTool;
  annotationColor: string;
  pendingAnnotations: AnnotationShape[];
  onCommitAnnotation: (shape: AnnotationShape) => void;
  pendingRange: { start: number; end: number } | null;
  onSetPendingRange: (range: { start: number; end: number } | null) => void;
  onTimeUpdateExternal: (sec: number) => void;
  seekRequest: { sec: number; pause?: boolean; nonce: number } | null;
};

function renderAnnotationSvg(
  shape: AnnotationShape,
  fallbackColor: string,
  label?: string
) {
  const color = shape.color ?? fallbackColor;

  if (shape.type === "arrow") {
    const dx = shape.x2 - shape.x1;
    const dy = shape.y2 - shape.y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const headLen = 2.6;
    const px = -uy * 1.3;
    const py = ux * 1.3;
    const tipX = shape.x2;
    const tipY = shape.y2;
    const base1X = tipX - ux * headLen + px;
    const base1Y = tipY - uy * headLen + py;
    const base2X = tipX - ux * headLen - px;
    const base2Y = tipY - uy * headLen - py;

    return (
      <g>
        <line
          x1={shape.x1}
          y1={shape.y1}
          x2={tipX - ux * 1.4}
          y2={tipY - uy * 1.4}
          stroke={color}
          strokeWidth={0.85}
          strokeLinecap="round"
        />
        <polygon points={`${tipX},${tipY} ${base1X},${base1Y} ${base2X},${base2Y}`} fill={color} />
        {label && (
          <text
            x={shape.x1}
            y={Math.max(3, shape.y1 - 1.2)}
            fontSize="2.5"
            fontWeight="bold"
            fill={color}
          >
            #{label}
          </text>
        )}
      </g>
    );
  }

  if (shape.type === "line") {
    return (
      <g>
        <line
          x1={shape.x1}
          y1={shape.y1}
          x2={shape.x2}
          y2={shape.y2}
          stroke={color}
          strokeWidth={0.85}
          strokeLinecap="round"
        />
        {label && (
          <text
            x={shape.x1}
            y={Math.max(3, shape.y1 - 1.2)}
            fontSize="2.5"
            fontWeight="bold"
            fill={color}
          >
            #{label}
          </text>
        )}
      </g>
    );
  }

  if (shape.type === "freehand") {
    if (shape.points.length === 0) return null;
    const pts = shape.points.map((p) => `${p.x},${p.y}`).join(" ");
    const first = shape.points[0];
    return (
      <g>
        <polyline
          points={pts}
          fill="none"
          stroke={color}
          strokeWidth={0.85}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {label && (
          <text
            x={first.x}
            y={Math.max(3, first.y - 1.2)}
            fontSize="2.6"
            fontWeight="bold"
            fill={color}
          >
            #{label}
          </text>
        )}
      </g>
    );
  }
  if (shape.type === "pin") {
    return (
      <g>
        <circle cx={shape.x} cy={shape.y} r={2.2} fill={color} stroke="#09090b" strokeWidth={0.6} />
        {label && (
          <text
            x={shape.x}
            y={shape.y + 0.8}
            textAnchor="middle"
            fontSize="2.2"
            fontWeight="bold"
            fill="#09090b"
          >
            {label}
          </text>
        )}
      </g>
    );
  }
  if (shape.type === "circle") {
    return (
      <g>
        <ellipse
          cx={shape.x}
          cy={shape.y}
          rx={shape.rx}
          ry={shape.ry}
          fill="rgba(245, 158, 11, 0.12)"
          stroke={color}
          strokeWidth={0.75}
        />
        {label && (
          <text
            x={shape.x - shape.rx}
            y={Math.max(3, shape.y - shape.ry - 1)}
            fontSize="2.6"
            fontWeight="bold"
            fill={color}
          >
            #{label}
          </text>
        )}
      </g>
    );
  }
  return (
    <g>
      <rect
        x={shape.x}
        y={shape.y}
        width={shape.w}
        height={shape.h}
        fill="rgba(245, 158, 11, 0.12)"
        stroke={color}
        strokeWidth={0.75}
      />
      {label && (
        <text
          x={shape.x}
          y={Math.max(3, shape.y - 1)}
          fontSize="2.6"
          fontWeight="bold"
          fill={color}
        >
          #{label}
        </text>
      )}
    </g>
  );
}

export function MultiFormatReviewer({
  category,
  version,
  comments,
  canAnnotate,
  isDrawingActive,
  annotationTool,
  annotationColor,
  pendingAnnotations,
  onCommitAnnotation,
  pendingRange,
  onSetPendingRange,
  onTimeUpdateExternal,
  seekRequest,
}: Props) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);
  const rangeTrackRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const freehandPointsRef = useRef<{ x: number; y: number }[]>([]);
  const draftShapeRef = useRef<AnnotationShape | null>(null);
  const [draftShape, setDraftShape] = useState<AnnotationShape | null>(null);
  const rangeDragRef = useRef<
    | { mode: "create"; anchorSec: number }
    | { mode: "start"; fixedEnd: number }
    | { mode: "end"; fixedStart: number }
    | null
  >(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    if (!seekRequest || !mediaRef.current) return;
    mediaRef.current.currentTime = seekRequest.sec;
    if (seekRequest.pause && !mediaRef.current.paused) {
      mediaRef.current.pause();
    }
  }, [seekRequest]);

  const handleVolumeChange = (nextVol: number) => {
    setVolume(nextVol);
    if (mediaRef.current) {
      mediaRef.current.volume = nextVol;
      mediaRef.current.muted = nextVol === 0;
    }
    setIsMuted(nextVol === 0);
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (mediaRef.current) {
      mediaRef.current.muted = nextMuted;
    }
  };

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
      });
    } else {
      el.pause();
    }
  };

  const getRelativePct = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Number(
      Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)).toFixed(1)
    );
    const y = Number(
      Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)).toFixed(1)
    );
    return { x, y };
  };

  const updateDraft = (shape: AnnotationShape | null) => {
    draftShapeRef.current = shape;
    setDraftShape(shape);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canAnnotate || !isDrawingActive || category === "AUDIO") {
      if (category === "VIDEO" && !isDrawingActive) {
        togglePlay();
      }
      return;
    }

    if (category === "VIDEO" && mediaRef.current && !mediaRef.current.paused) {
      mediaRef.current.pause();
    }

    const pt = getRelativePct(e);
    if (annotationTool === "pin") {
      onCommitAnnotation({ type: "pin", x: pt.x, y: pt.y, color: annotationColor });
      return;
    }

    dragStartRef.current = pt;
    e.currentTarget.setPointerCapture(e.pointerId);

    if (annotationTool === "freehand") {
      freehandPointsRef.current = [pt];
      updateDraft({ type: "freehand", points: [pt], color: annotationColor });
    } else if (annotationTool === "arrow") {
      updateDraft({
        type: "arrow",
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        color: annotationColor,
      });
    } else if (annotationTool === "line") {
      updateDraft({
        type: "line",
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        color: annotationColor,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || !canAnnotate || !isDrawingActive || category === "AUDIO") return;
    const start = dragStartRef.current;
    const curr = getRelativePct(e);

    if (annotationTool === "freehand") {
      const pts = freehandPointsRef.current;
      const last = pts[pts.length - 1];
      const dist = last ? Math.hypot(curr.x - last.x, curr.y - last.y) : 999;
      if (dist >= 0.6) {
        const nextPts = [...pts, curr];
        freehandPointsRef.current = nextPts;
        updateDraft({ type: "freehand", points: nextPts, color: annotationColor });
      }
      return;
    }

    if (annotationTool === "arrow" || annotationTool === "line") {
      updateDraft({
        type: annotationTool,
        x1: start.x,
        y1: start.y,
        x2: curr.x,
        y2: curr.y,
        color: annotationColor,
      });
    } else if (annotationTool === "circle") {
      const cx = Number(((start.x + curr.x) / 2).toFixed(1));
      const cy = Number(((start.y + curr.y) / 2).toFixed(1));
      const rx = Number((Math.abs(curr.x - start.x) / 2).toFixed(1));
      const ry = Number((Math.abs(curr.y - start.y) / 2).toFixed(1));
      updateDraft({
        type: "circle",
        x: cx,
        y: cy,
        rx: Math.max(1.5, rx),
        ry: Math.max(1.5, ry),
        color: annotationColor,
      });
    } else if (annotationTool === "rect") {
      const x = Number(Math.min(start.x, curr.x).toFixed(1));
      const y = Number(Math.min(start.y, curr.y).toFixed(1));
      const w = Number(Math.abs(curr.x - start.x).toFixed(1));
      const h = Number(Math.abs(curr.y - start.y).toFixed(1));
      updateDraft({
        type: "rect",
        x,
        y,
        w: Math.max(2, w),
        h: Math.max(2, h),
        color: annotationColor,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    if (draftShapeRef.current) {
      onCommitAnnotation(draftShapeRef.current);
      updateDraft(null);
    }
    dragStartRef.current = null;
    freehandPointsRef.current = [];
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleSeekbarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!seekbarRef.current || !duration || !mediaRef.current) return;
    const rect = seekbarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * duration;
    mediaRef.current.currentTime = target;
    setCurrentTime(target);
    onTimeUpdateExternal(target);
  };

  const getSecFromTrackEvent = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!rangeTrackRef.current || !duration) return 0;
    const rect = rangeTrackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return Math.round(ratio * duration);
  };

  const handleRangePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    mode: "create" | "start" | "end"
  ) => {
    if (!canAnnotate || !duration) return;
    e.stopPropagation();
    const sec = getSecFromTrackEvent(e);

    if (mode === "create") {
      rangeDragRef.current = { mode: "create", anchorSec: sec };
      onSetPendingRange({ start: sec, end: Math.min(Math.floor(duration), sec + 1) });
    } else if (mode === "start" && pendingRange) {
      rangeDragRef.current = { mode: "start", fixedEnd: pendingRange.end };
    } else if (mode === "end" && pendingRange) {
      rangeDragRef.current = { mode: "end", fixedStart: pendingRange.start };
    }
    rangeTrackRef.current?.setPointerCapture(e.pointerId);
  };

  const handleRangePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!rangeDragRef.current || !duration) return;
    const sec = getSecFromTrackEvent(e);
    const drag = rangeDragRef.current;

    if (drag.mode === "create") {
      const start = Math.min(drag.anchorSec, sec);
      const end = Math.max(drag.anchorSec, sec);
      onSetPendingRange({ start, end: end === start ? Math.min(Math.floor(duration), start + 1) : end });
    } else if (drag.mode === "start") {
      const start = Math.min(sec, drag.fixedEnd - 1);
      onSetPendingRange({ start: Math.max(0, start), end: drag.fixedEnd });
    } else if (drag.mode === "end") {
      const end = Math.max(sec, drag.fixedStart + 1);
      onSetPendingRange({ start: drag.fixedStart, end: Math.min(Math.floor(duration), end) });
    }

    if (mediaRef.current) {
      mediaRef.current.currentTime = sec;
      setCurrentTime(sec);
      onTimeUpdateExternal(sec);
    }
  };

  const handleRangePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!rangeDragRef.current) return;
    rangeDragRef.current = null;
    if (rangeTrackRef.current?.hasPointerCapture(e.pointerId)) {
      rangeTrackRef.current.releasePointerCapture(e.pointerId);
    }
  };

  if (!version.previewUrl) {
    return (
      <div className="aspect-video w-full border border-grid bg-muted-surface flex items-center justify-center font-mono text-xs uppercase tracking-[0.075em] text-ink-muted">
        Preview ber-watermark belum tersedia.
      </div>
    );
  }

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const isCommentVisibleAtCurrentTime = (c: ReviewComment) => {
    if (category === "IMAGE") return true;
    if (c.timestampSec === null) return false;

    const hasRange = c.endTimestampSec !== null && c.endTimestampSec > c.timestampSec;
    if (hasRange) {
      return currentTime >= c.timestampSec && currentTime <= c.endTimestampSec!;
    }

    // Single timestamp (ala Frame.io): sembunyikan saat video di-play agar tidak nyasar ke footage lain,
    // dan tampilkan tepat pada detik tersebut saat video di-pause.
    if (isPlaying) return false;
    return Math.floor(currentTime) === c.timestampSec;
  };

  return (
    <div className="border border-grid bg-canvas">
      {/* Viewport tanpa toolbar mengganggu di atas video */}
      {category === "IMAGE" || category === "VIDEO" ? (
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onContextMenu={(e) => e.preventDefault()}
          className={`relative aspect-video w-full overflow-hidden bg-black flex items-center justify-center touch-none ${
            canAnnotate && isDrawingActive
              ? "ring-2 ring-inset ring-accent-electric cursor-crosshair"
              : "cursor-pointer"
          }`}
        >
          {category === "IMAGE" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={version.previewUrl}
              alt={`Preview v${version.versionNumber}`}
              className="max-h-full max-w-full object-contain select-none pointer-events-none"
            />
          ) : (
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              src={version.previewUrl}
              playsInline
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                onTimeUpdateExternal(t);
              }}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              className="h-full w-full object-contain pointer-events-none"
            />
          )}

          {/* SVG Overlay untuk Freehand, Pin, Lingkaran, dan Kotak */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full pointer-events-none"
          >
            {comments.map((c, idx) => {
              if (!isCommentVisibleAtCurrentTime(c)) return null;
              const shapes =
                c.annotations && c.annotations.length > 0
                  ? c.annotations
                  : c.posX !== null && c.posY !== null
                  ? [{ type: "pin" as const, x: c.posX, y: c.posY }]
                  : [];
              return shapes.map((s, sIdx) => (
                <g key={`${c.id}-${sIdx}`}>
                  {renderAnnotationSvg(s, "#f59e0b", sIdx === 0 ? String(idx + 1) : undefined)}
                </g>
              ));
            })}
            {pendingAnnotations.map((s, idx) => (
              <g key={`pending-${idx}`}>{renderAnnotationSvg(s, annotationColor)}</g>
            ))}
            {draftShape && renderAnnotationSvg(draftShape, annotationColor)}
          </svg>
        </div>
      ) : (
        <div className="bg-canvas p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="bg-state-active-bg px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] text-state-active-ink">
              ■ AUDIO PREVIEW (WATERMARKED)
            </span>
            <span className="font-mono text-xs text-ink-muted">v{version.versionNumber}</span>
          </div>
          <audio
            ref={mediaRef as React.RefObject<HTMLAudioElement>}
            src={version.previewUrl}
            onPlay={(e) => {
              pauseOtherMediaElements(e.currentTarget);
              setIsPlaying(true);
            }}
            onPause={() => setIsPlaying(false)}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              setCurrentTime(t);
              onTimeUpdateExternal(t);
            }}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
            className="hidden"
          />
          <AudioWaveform
            src={version.previewUrl}
            currentTime={currentTime}
            duration={duration}
            comments={comments}
            onSeek={(sec) => {
              if (mediaRef.current) {
                mediaRef.current.currentTime = sec;
                setCurrentTime(sec);
                onTimeUpdateExternal(sec);
              }
            }}
          />
        </div>
      )}

      {/* Seekbar & Transport untuk VIDEO / AUDIO */}
      {(category === "VIDEO" || category === "AUDIO") && (
        <div className="border-t border-grid bg-subtle p-3 space-y-2.5">
          <div className="space-y-1.5">
            <div
              ref={seekbarRef}
              onClick={handleSeekbarClick}
              className="relative h-2.5 w-full cursor-pointer bg-grid"
            >
              <div className="h-full bg-ink" style={{ width: `${progressPct}%` }} />
              {duration > 0 &&
                comments.map((c) => {
                  if (c.timestampSec === null) return null;
                  const startPct = Math.min(100, (c.timestampSec / duration) * 100);
                  const isRange =
                    c.endTimestampSec !== null && c.endTimestampSec > c.timestampSec;

                  if (isRange) {
                    const endPct = Math.min(100, (c.endTimestampSec! / duration) * 100);
                    const widthPct = Math.max(1.5, endPct - startPct);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (mediaRef.current) {
                            mediaRef.current.currentTime = c.timestampSec!;
                            setCurrentTime(c.timestampSec!);
                            onTimeUpdateExternal(c.timestampSec!);
                          }
                        }}
                        style={{ left: `${startPct}%`, width: `${widthPct}%` }}
                        title={`${formatTimecode(c.timestampSec)}–${formatTimecode(c.endTimestampSec!)} — ${c.body}`}
                        className="absolute top-0 h-full bg-accent-electric/80 border border-canvas hover:bg-accent-electric"
                      />
                    );
                  }

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (mediaRef.current) {
                          mediaRef.current.currentTime = c.timestampSec!;
                          setCurrentTime(c.timestampSec!);
                          onTimeUpdateExternal(c.timestampSec!);
                        }
                      }}
                      style={{ left: `${startPct}%` }}
                      title={`${formatTimecode(c.timestampSec)} — ${c.body}`}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3 w-3 border border-canvas bg-accent-electric"
                    />
                  );
                })}
            </div>

            {/* Frame.io-style Range Selector Track tepat di bawah seekbar */}
            {canAnnotate && duration > 0 && (
              <div
                ref={rangeTrackRef}
                onPointerDown={(e) => handleRangePointerDown(e, "create")}
                onPointerMove={handleRangePointerMove}
                onPointerUp={handleRangePointerUp}
                title="Klik & geser di jalur ini untuk menandai rentang waktu komentar"
                className="relative h-5 w-full cursor-ew-resize bg-canvas border border-grid touch-none select-none flex items-center"
              >
                {!pendingRange ? (
                  <span className="px-2 font-mono text-[10px] uppercase tracking-[0.075em] text-ink-muted pointer-events-none">
                    Geser di jalur ini untuk pilih rentang waktu (opsional)
                  </span>
                ) : (
                  (() => {
                    const leftPct = Math.min(100, (pendingRange.start / duration) * 100);
                    const rightPct = Math.min(100, (pendingRange.end / duration) * 100);
                    const widthPct = Math.max(2, rightPct - leftPct);
                    return (
                      <div
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className="absolute inset-y-0.5 bg-state-active-bg border-y border-accent-electric flex items-center justify-between"
                      >
                        <div
                          onPointerDown={(e) => handleRangePointerDown(e, "start")}
                          className="h-full w-1.5 cursor-ew-resize bg-accent-electric"
                        />
                        <div
                          onPointerDown={(e) => handleRangePointerDown(e, "end")}
                          className="h-full w-1.5 cursor-ew-resize bg-accent-electric"
                        />
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetPendingRange(null);
                          }}
                          title="Hapus rentang waktu"
                          className="absolute -right-5 top-1/2 -translate-y-1/2 h-4 w-4 border border-grid bg-canvas text-[10px] text-ink flex items-center justify-center hover:bg-muted-surface"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })()
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause" : "Play"}
                title={isPlaying ? "Pause" : "Play"}
                className="flex h-8 w-8 items-center justify-center border border-input-border bg-canvas text-ink hover:bg-muted-surface"
              >
                {isPlaying ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
                    <rect x="6" y="4" width="4" height="16" />
                    <rect x="14" y="4" width="4" height="16" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 ml-0.5">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                )}
              </button>

              {/* Kontrol Volume (Mute + Slider) */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? "Unmute" : "Mute"}
                  title={isMuted ? "Unmute" : "Mute"}
                  className="flex h-8 w-8 items-center justify-center text-ink-muted hover:text-ink"
                >
                  {isMuted || volume === 0 ? (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="h-4 w-4"
                    >
                      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      <line x1="23" y1="9" x2="17" y2="15" />
                      <line x1="17" y1="9" x2="23" y2="15" />
                    </svg>
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="h-4 w-4"
                    >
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
                  className="w-16 accent-accent-electric cursor-pointer"
                />
              </div>

              <span className="font-mono tabular-nums text-ink-muted">
                {formatTimecode(currentTime)} / {formatTimecode(duration)}
              </span>
            </div>
            {isDrawingActive && canAnnotate && category === "VIDEO" && (
              <span className="font-mono text-[11px] uppercase tracking-[0.075em] text-accent-electric">
                ■ Mode Gambar Aktif
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
