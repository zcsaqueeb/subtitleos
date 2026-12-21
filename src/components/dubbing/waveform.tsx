// Shared small pieces for the Movie Dubbing Studio panels.

import { useEffect, useRef } from "react";

export function LevelMeter({ level, active }: { level: number; active: boolean }) {
  const pct = Math.min(100, Math.round(level * 130));
  const danger = level > 0.92;
  return (
    <div className="flex items-center gap-2" aria-hidden>
      <div className="h-2.5 w-full overflow-hidden rounded-full border border-border bg-muted">
        <div
          className={`h-full transition-[width] duration-75 ${danger ? "bg-destructive" : "bg-emerald-500"}`}
          style={{ width: `${active ? pct : 0}%` }}
        />
      </div>
      <span className="w-9 text-right font-mono text-[10px] text-muted-foreground">
        {active ? `${Math.round(level * 100)}%` : "—"}
      </span>
    </div>
  );
}

type WaveProps = {
  peaks: Float32Array | null;
  color?: string;
  className?: string;
  /** 0..1 playback progress inside this clip (optional playhead tint). */
  progress?: number;
};

/** Canvas waveform — redraws only when inputs change. */
export function Waveform({ peaks, color = "#10b981", className, progress }: WaveProps) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const width = Math.max(2, Math.floor(wrap.clientWidth));
    const height = Math.max(6, Math.floor(wrap.clientHeight));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    if (peaks && peaks.length) {
      const bars = Math.max(8, Math.floor(width / 3));
      const step = peaks.length / bars;
      ctx.fillStyle = color;
      const splitX =
        progress != null ? Math.floor(width * Math.min(1, Math.max(0, progress))) : width;
      for (let b = 0; b < bars; b++) {
        const v = peaks[Math.floor(b * step)] ?? 0;
        const h = Math.max(1, v * height * 0.92);
        const x = Math.floor((b / bars) * width) + 1;
        ctx.globalAlpha = x <= splitX ? 1 : 0.42;
        ctx.fillRect(x, (height - h) / 2, 2, h);
      }
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(0, height / 2 - 1, width, 2);
      ctx.globalAlpha = 1;
    }
  }, [peaks, color, progress]);

  return (
    <div ref={wrapRef} className={`pointer-events-none h-full w-full ${className ?? ""}`}>
      <canvas ref={ref} className="block h-full w-full" />
    </div>
  );
}
