"use client";

import { useImperativeHandle, useRef, useState } from "react";
import { AudioWaveform } from "@/modules/media/components/AudioWaveform";
import { formatTimecode } from "@/modules/media/components/MultiFormatReviewer";
import { pauseOtherMediaElements } from "@/modules/media/utils/media-exclusivity";

export type StudioPlayerHandle = {
  getCurrentTime: () => number;
  getDuration: () => number;
  seekTo: (sec: number) => void;
  play: () => void;
  pause: () => void;
};

type Props = {
  ref?: React.Ref<StudioPlayerHandle>;
  kind: "VIDEO" | "AUDIO";
  src: string;
  badgeText: string;
  badgeVariant?: "neutral" | "accent";
  onPlayStart?: () => void;
};

export function StudioPlayerCard({
  ref,
  kind,
  src,
  badgeText,
  badgeVariant = "neutral",
  onPlayStart,
}: Props) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const safePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    const p = el.play();
    if (p !== undefined) {
      p.catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
      });
    }
  };

  useImperativeHandle(ref, () => ({
    getCurrentTime: () => mediaRef.current?.currentTime ?? 0,
    getDuration: () => mediaRef.current?.duration ?? 0,
    seekTo: (sec: number) => {
      const el = mediaRef.current;
      if (!el) return;
      const max = Number.isFinite(el.duration) ? el.duration : sec;
      const clamped = Math.max(0, Math.min(sec, max));
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    play: () => {
      onPlayStart?.();
      safePlay();
    },
    pause: () => {
      mediaRef.current?.pause();
    },
  }));

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      onPlayStart?.();
      safePlay();
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = mediaRef.current;
    if (!el) return;
    const nextMuted = !isMuted;
    el.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleVolumeChange = (nextVol: number) => {
    setVolume(nextVol);
    const muted = nextVol === 0;
    setIsMuted(muted);
    if (mediaRef.current) {
      mediaRef.current.volume = nextVol;
      mediaRef.current.muted = muted;
    }
  };

  const handleSeekbarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!seekbarRef.current || !duration || !mediaRef.current) return;
    const rect = seekbarRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * duration;
    mediaRef.current.currentTime = target;
    setCurrentTime(target);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="bg-canvas flex flex-col">
      <div className="border-b border-grid bg-subtle px-3 py-2 flex items-center justify-between">
        <span
          className={`px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.075em] ${
            badgeVariant === "accent"
              ? "bg-state-active-bg text-state-active-ink"
              : "bg-muted-surface text-ink-muted"
          }`}
        >
          ■ {badgeText}
        </span>
      </div>

      {kind === "VIDEO" ? (
        <div
          onClick={togglePlay}
          onContextMenu={(e) => e.preventDefault()}
          className="relative aspect-video w-full overflow-hidden bg-black cursor-pointer"
        >
          <video
            ref={mediaRef as React.RefObject<HTMLVideoElement>}
            src={src}
            playsInline
            preload="metadata"
            onPlay={(e) => {
              pauseOtherMediaElements(e.currentTarget);
              setIsPlaying(true);
            }}
            onPause={() => setIsPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
            className="h-full w-full object-contain pointer-events-none"
          />
        </div>
      ) : (
        <div className="p-3 bg-canvas">
          <audio
            ref={mediaRef as React.RefObject<HTMLAudioElement>}
            src={src}
            preload="metadata"
            onPlay={(e) => {
              pauseOtherMediaElements(e.currentTarget);
              setIsPlaying(true);
            }}
            onPause={() => setIsPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
            className="hidden"
          />
          <AudioWaveform
            src={src}
            currentTime={currentTime}
            duration={duration}
            accentVariant={badgeVariant === "accent" ? "brand" : "neutral"}
            heightClass="h-16"
            onSeek={(sec) => {
              if (mediaRef.current) {
                mediaRef.current.currentTime = sec;
                setCurrentTime(sec);
              }
            }}
          />
        </div>
      )}

      {/* Custom Studio Transport Bar — Rectangular Grid */}
      <div className="border-t border-grid bg-subtle p-3 space-y-2.5">
        <div
          ref={seekbarRef}
          onClick={handleSeekbarClick}
          className="relative h-2 w-full cursor-pointer bg-grid"
        >
          <div
            className={`h-full ${
              badgeVariant === "accent" ? "bg-accent-electric" : "bg-ink"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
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

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="flex h-8 w-8 items-center justify-center text-ink-muted hover:text-ink"
              >
                {isMuted || volume === 0 ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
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

            <span className="font-mono text-[11px] tabular-nums text-ink-muted">
              {formatTimecode(currentTime)} / {formatTimecode(duration)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
