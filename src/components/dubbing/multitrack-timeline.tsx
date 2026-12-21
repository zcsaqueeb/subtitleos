// Movie Dubbing Studio — professional multitrack timeline.
// Real editing surface: draggable/trimmable clips with waveforms, per-track
// mute/solo/lock/volume, snapping to dialogue boundaries + frames, zoom,
// splitting and a movie ruler showing every dialogue window.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Lock,
  LockOpen,
  Magnet,
  Scissors,
  Copy,
  Trash2,
  ZoomIn,
  ZoomOut,
  Volume2,
  VolumeX,
  Headphones,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Waveform } from "@/components/dubbing/waveform";
import {
  clipEnd,
  formatClock,
  snapMs,
  snapToDialogue,
  type StudioClip,
  type StudioDialogue,
  type StudioProject,
  type StudioTrack,
} from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

type Props = {
  project: StudioProject;
  currentTimeMs: number;
  durationMs: number;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  peaks: Map<string, Float32Array>;
  playing: boolean;
  onSelectClip: (id: string | null, trackId: string | null) => void;
  onSelectTrack: (id: string | null) => void;
  onUpdateTrack: (id: string, patch: Partial<StudioTrack>) => void;
  onUpdateClip: (id: string, patch: Partial<StudioClip>, opts?: { history?: boolean }) => void;
  onCommitHistory: () => void;
  onSplitClip: (id: string) => void;
  onDuplicateClip: (id: string) => void;
  onDeleteClip: (id: string) => void;
  onSeek: (ms: number) => void;
  follow: boolean;
};

const HEADER_W = 148;
const ROW_H = 48;

type DragState = {
  clipId: string;
  mode: "move" | "trim-in" | "trim-out";
  startPx: number;
  orig: StudioClip;
  moved: boolean;
};

export function MultitrackTimeline(props: Props) {
  const {
    project,
    currentTimeMs,
    durationMs,
    selectedClipId,
    selectedTrackId,
    peaks,
    playing,
    onSelectClip,
    onSelectTrack,
    onUpdateTrack,
    onUpdateClip,
    onCommitHistory,
    onSplitClip,
    onDuplicateClip,
    onDeleteClip,
    onSeek,
    follow,
  } = props;

  const [zoom, setZoom] = useState(56); // px per second
  const [snap, setSnap] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState(false);

  const pxPerMs = zoom / 1000;
  const laneWidth = Math.max(600, (durationMs / 1000) * zoom + 240);
  const fps = project.fps || 25;

  const dialogues = useMemo(
    () => [...project.dialogues].sort((a, b) => a.startMs - b.startMs),
    [project.dialogues],
  );
  const charById = useMemo(
    () => new Map(project.characters.map((c) => [c.id, c])),
    [project.characters],
  );

  const snapTime = useCallback(
    (ms: number, clipId: string | null) => {
      let value = snap ? snapToDialogue(dialogues, ms, 500) : ms;
      value = snapMs(value, fps);
      if (snap && clipId) {
        // Snap to neighbor clip edges.
        for (const c of project.clips) {
          if (c.id === clipId) continue;
          const d1 = Math.abs(c.startMs - value);
          const d2 = Math.abs(clipEnd(c) - value);
          if (Math.min(d1, d2) < 220) {
            value = d1 < d2 ? c.startMs : clipEnd(c);
            break;
          }
        }
      }
      return Math.max(0, Math.round(value));
    },
    [snap, dialogues, fps, project.clips],
  );

  // Global pointer handlers while dragging.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.moved) {
        // Snapshot the pre-change state once, on the first real drag movement.
        onCommitHistory();
        drag.moved = true;
      }
      const deltaMs = (e.clientX - drag.startPx) / pxPerMs;
      drag.moved = true;
      if (drag.mode === "move") {
        const target = snapTime(drag.orig.startMs + deltaMs, drag.clipId);
        onUpdateClip(drag.clipId, { startMs: target }, { history: false });
      } else if (drag.mode === "trim-in") {
        const raw = drag.orig.startMs + deltaMs;
        const minStart = drag.orig.startMs - drag.orig.trimInMs;
        const maxStart = drag.orig.startMs + drag.orig.durationMs - 100;
        const bounded = Math.max(minStart, Math.min(maxStart, raw));
        const target = snapTime(bounded, drag.clipId);
        const shifted = target - drag.orig.startMs;
        const newTrim = Math.max(0, drag.orig.trimInMs + shifted);
        const newStart = drag.orig.startMs + shifted;
        const newDur = Math.max(100, drag.orig.durationMs - shifted);
        onUpdateClip(
          drag.clipId,
          { startMs: newStart, trimInMs: newTrim, durationMs: newDur },
          { history: false },
        );
      } else {
        const newEnd = Math.max(
          drag.orig.startMs + 100,
          drag.orig.startMs + drag.orig.durationMs + deltaMs,
        );
        const targetEnd = snapTime(newEnd, drag.clipId);
        onUpdateClip(
          drag.clipId,
          { durationMs: Math.max(100, targetEnd - drag.orig.startMs) },
          { history: false },
        );
      }
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging, pxPerMs, snapTime, onUpdateClip, onCommitHistory]);

  const startDrag = (e: React.PointerEvent, clip: StudioClip, mode: DragState["mode"]) => {
    e.stopPropagation();
    const track = project.tracks.find((t) => t.id === clip.trackId);
    if (track?.locked) return;
    onSelectClip(clip.id, clip.trackId);
    dragRef.current = {
      clipId: clip.id,
      mode,
      startPx: e.clientX,
      orig: { ...clip },
      moved: false,
    };
    setDragging(true);
  };

  // Keep the playhead visible during playback.
  useEffect(() => {
    if (!follow || !playing || !scrollRef.current) return;
    const container = scrollRef.current;
    const x = currentTimeMs * pxPerMs;
    const viewStart = container.scrollLeft;
    const viewEnd = viewStart + container.clientWidth - HEADER_W;
    if (x < viewStart || x > viewEnd - 60) {
      container.scrollLeft = Math.max(0, x - container.clientWidth * 0.35);
    }
  }, [currentTimeMs, playing, follow, pxPerMs]);

  const rulerTicks = useMemo(() => {
    const ticks: Array<{ ms: number; label: string }> = [];
    const stepMs = zoom >= 90 ? 1000 : zoom >= 40 ? 5000 : zoom >= 20 ? 15000 : 30000;
    for (let ms = 0; ms <= durationMs + stepMs; ms += stepMs) {
      ticks.push({ ms, label: formatClock(ms) });
    }
    return ticks;
  }, [durationMs, zoom]);

  const seekFromLane = (e: React.MouseEvent) => {
    const lane = laneRef.current;
    if (!lane) return;
    const rect = lane.getBoundingClientRect();
    const x = e.clientX - rect.left;
    onSeek(Math.max(0, Math.min(durationMs, x / pxPerMs)));
  };

  const clipsByTrack = useMemo(() => {
    const map = new Map<string, StudioClip[]>();
    for (const c of project.clips) {
      const arr = map.get(c.trackId) ?? [];
      arr.push(c);
      map.set(c.trackId, arr);
    }
    for (const arr of map.values()) arr.sort((a, b) => a.startMs - b.startMs);
    return map;
  }, [project.clips]);

  const selectedClip = project.clips.find((c) => c.id === selectedClipId) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Zoom out"
          onClick={() => setZoom((z) => Math.max(12, Math.round(z / 1.4)))}
        >
          <ZoomOut className="size-3.5" />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(220, Math.round(z * 1.4)))}
        >
          <ZoomIn className="size-3.5" />
        </Button>
        <button
          type="button"
          onClick={() => setSnap((s) => !s)}
          className={cn(
            "flex items-center gap-1 rounded-md border-2 px-2 py-1 text-[11px] font-semibold",
            snap
              ? "border-foreground bg-comic-cyan text-foreground"
              : "border-border text-muted-foreground",
          )}
          title="Snap to dialogue boundaries, clips and frames"
        >
          <Magnet className="size-3.5" /> Snap
        </button>
        <span className="text-[11px] text-muted-foreground">({fps} fps)</span>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={!selectedClip}
            onClick={() => selectedClip && onSplitClip(selectedClip.id)}
          >
            <Scissors className="size-3.5" /> Split
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!selectedClip}
            onClick={() => selectedClip && onDuplicateClip(selectedClip.id)}
          >
            <Copy className="size-3.5" /> Duplicate
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!selectedClip}
            className="text-destructive"
            onClick={() => selectedClip && onDeleteClip(selectedClip.id)}
          >
            <Trash2 className="size-3.5" /> Delete
          </Button>
        </div>
      </div>

      {/* Scrollable timeline */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: HEADER_W + laneWidth }}>
          {/* Ruler + movie row share the sticky left header column */}
          <div className="sticky top-0 z-20 flex bg-background/95 backdrop-blur">
            <div
              className="sticky left-0 z-30 flex shrink-0 items-center border-b border-r border-border bg-background px-2 text-[10px] font-bold uppercase text-muted-foreground"
              style={{ width: HEADER_W, height: 30 }}
            >
              Movie · {formatClock(durationMs)}
            </div>
            <div
              className="relative cursor-pointer border-b border-border"
              style={{ width: laneWidth, height: 30 }}
              onClick={seekFromLane}
            >
              {rulerTicks.map((t) => (
                <span
                  key={t.ms}
                  className="absolute top-0 flex h-full flex-col justify-end pb-0.5 font-mono text-[9px] text-muted-foreground"
                  style={{ left: t.ms * pxPerMs }}
                >
                  <span className="absolute bottom-0 left-0 h-2 w-px bg-border" />
                  {t.label}
                </span>
              ))}
              {/* Dialogue windows on the ruler */}
              {dialogues.map((d) => {
                const color = d.characterId ? charById.get(d.characterId)?.color : undefined;
                return (
                  <span
                    key={d.id}
                    className="absolute bottom-1 h-1.5 rounded-full"
                    style={{
                      left: d.startMs * pxPerMs,
                      width: Math.max(2, (d.endMs - d.startMs) * pxPerMs),
                      background: color ?? "var(--muted-foreground)",
                      opacity: 0.65,
                    }}
                    title={`${charById.get(d.characterId ?? "")?.name ?? "Line"}: ${d.text.slice(0, 60)}`}
                  />
                );
              })}
            </div>
          </div>

          {/* Movie row (visual) */}
          <div className="flex">
            <div
              className="sticky left-0 z-10 flex shrink-0 flex-col justify-center border-r border-border bg-muted/40 px-2 text-[10px] font-semibold text-muted-foreground"
              style={{ width: HEADER_W, height: ROW_H }}
            >
              Dialogue map
            </div>
            <div
              className="relative border-b border-border bg-muted/30"
              style={{ width: laneWidth, height: ROW_H }}
              onClick={seekFromLane}
            >
              {dialogues.map((d) => {
                const color = d.characterId
                  ? charById.get(d.characterId)?.color
                  : "var(--muted-foreground)";
                const width = Math.max(3, (d.endMs - d.startMs) * pxPerMs);
                const active = currentTimeMs >= d.startMs && currentTimeMs < d.endMs;
                return (
                  <div
                    key={d.id}
                    role="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSeek(d.startMs);
                    }}
                    className={cn(
                      "absolute top-1.5 flex h-9 cursor-pointer items-center overflow-hidden rounded border px-1.5 transition-shadow",
                      active
                        ? "border-foreground shadow-[2px_2px_0_var(--ink)]"
                        : "border-foreground/25",
                    )}
                    style={{ left: d.startMs * pxPerMs, width, background: `${color}22` }}
                    title={d.text}
                  >
                    <span className="truncate text-[10px] font-medium" style={{ color }}>
                      {d.text}
                    </span>
                    {d.selectedTakeId && (
                      <span
                        className="ml-1 size-2 shrink-0 rounded-full bg-emerald-500"
                        title="Take recorded"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Real tracks */}
          {project.tracks.map((track) => {
            const clips = clipsByTrack.get(track.id) ?? [];
            const selected = track.id === selectedTrackId;
            return (
              <div key={track.id} className={cn("flex", selected && "bg-comic-cyan/10")}>
                <div
                  className={cn(
                    "sticky left-0 z-10 flex shrink-0 flex-col justify-center gap-1 border-r border-b border-border px-2",
                    selected ? "bg-comic-cyan/20" : "bg-card/70",
                  )}
                  style={{ width: HEADER_W, height: ROW_H }}
                  onClick={() => onSelectTrack(track.id)}
                >
                  <div className="flex items-center gap-1">
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{
                        background:
                          track.kind === "dialogue"
                            ? "#10b981"
                            : track.kind === "music"
                              ? "#8b5cf6"
                              : "#f59e0b",
                      }}
                    />
                    <span className="truncate text-[11px] font-bold">{track.name}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={track.muted ? "Unmute track" : "Mute track"}
                      title="Mute (M)"
                      className={cn(
                        "rounded p-0.5",
                        track.muted
                          ? "bg-destructive text-destructive-foreground"
                          : "text-muted-foreground hover:bg-accent",
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateTrack(track.id, { muted: !track.muted });
                      }}
                    >
                      {track.muted ? (
                        <VolumeX className="size-3.5" />
                      ) : (
                        <Volume2 className="size-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label="Solo track"
                      title="Solo"
                      className={cn(
                        "rounded px-1 text-[9px] font-bold",
                        track.solo
                          ? "bg-comic-yellow text-foreground"
                          : "text-muted-foreground hover:bg-accent",
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateTrack(track.id, { solo: !track.solo });
                      }}
                    >
                      S
                    </button>
                    <button
                      type="button"
                      aria-label="Lock track"
                      title="Lock editing"
                      className={cn(
                        "rounded p-0.5",
                        track.locked
                          ? "bg-foreground text-background"
                          : "text-muted-foreground hover:bg-accent",
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateTrack(track.id, { locked: !track.locked });
                      }}
                    >
                      {track.locked ? <Lock className="size-3" /> : <LockOpen className="size-3" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={track.volume}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onUpdateTrack(track.id, { volume: Number(e.target.value) })}
                      className="ml-auto w-12 accent-foreground"
                      aria-label={`${track.name} volume`}
                    />
                  </div>
                </div>
                <div
                  className={cn("relative border-b border-border", track.locked && "opacity-70")}
                  style={{ width: laneWidth, height: ROW_H }}
                  onClick={seekFromLane}
                >
                  {clips.map((clip) => {
                    const isSelected = clip.id === selectedClipId;
                    const take = project.takes.find((t) => t.id === clip.sourceId);
                    const color = take?.characterId
                      ? (charById.get(take.characterId)?.color ?? "#10b981")
                      : track.kind === "music"
                        ? "#8b5cf6"
                        : track.kind === "sfx"
                          ? "#f59e0b"
                          : "#10b981";
                    const clipPeaks =
                      peaks.get(`take:${clip.sourceId}`) ??
                      peaks.get(`asset:${clip.sourceId}`) ??
                      null;
                    const clipProgress =
                      currentTimeMs > clip.startMs && currentTimeMs < clipEnd(clip)
                        ? (currentTimeMs - clip.startMs) / Math.max(1, clip.durationMs)
                        : undefined;
                    return (
                      <div
                        key={clip.id}
                        role="button"
                        tabIndex={-1}
                        className={cn(
                          "absolute top-1 flex h-[38px] cursor-grab select-none overflow-hidden rounded-md border-2 active:cursor-grabbing",
                          isSelected
                            ? "border-foreground shadow-[2px_2px_0_var(--ink)]"
                            : "border-foreground/30 hover:border-foreground/60",
                          clip.muted && "opacity-40",
                        )}
                        style={{
                          left: clip.startMs * pxPerMs,
                          width: Math.max(14, clip.durationMs * pxPerMs),
                          background: `${color}30`,
                        }}
                        onPointerDown={(e) => startDrag(e, clip, "move")}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectClip(clip.id, clip.trackId);
                        }}
                        title={`${clip.name} · ${formatClock(clip.startMs)}–${formatClock(clipEnd(clip))}`}
                      >
                        <div className="absolute inset-0">
                          <Waveform peaks={clipPeaks} color={color} progress={clipProgress} />
                        </div>
                        <span className="relative z-10 max-w-full truncate px-1.5 pt-0.5 text-[10px] font-bold text-foreground/90">
                          {clip.name}
                        </span>
                        {clip.fadeInMs > 0 && (
                          <span
                            className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-background/70 to-transparent"
                            style={{
                              width: Math.min(clip.durationMs * pxPerMs, clip.fadeInMs * pxPerMs),
                            }}
                          />
                        )}
                        {clip.fadeOutMs > 0 && (
                          <span
                            className="pointer-events-none absolute inset-y-0 right-0 bg-gradient-to-l from-background/70 to-transparent"
                            style={{
                              width: Math.min(clip.durationMs * pxPerMs, clip.fadeOutMs * pxPerMs),
                            }}
                          />
                        )}
                        {/* Trim handles */}
                        <span
                          role="presentation"
                          className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-foreground/25 hover:bg-foreground/60"
                          onPointerDown={(e) => startDrag(e, clip, "trim-in")}
                          onClick={(e) => e.stopPropagation()}
                        />
                        <span
                          role="presentation"
                          className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-foreground/25 hover:bg-foreground/60"
                          onPointerDown={(e) => startDrag(e, clip, "trim-out")}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {project.tracks.length === 0 && (
            <div className="p-6 text-center text-sm text-muted-foreground">No tracks.</div>
          )}

          {/* Playhead */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-red-500"
            style={{ left: HEADER_W + currentTimeMs * pxPerMs }}
          >
            <span className="absolute -left-1 top-0 size-2 rounded-b-sm bg-red-500" />
          </div>
        </div>
      </div>

      {selectedClip && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
          <Headphones className="size-3" />
          <span className="font-semibold text-foreground">{selectedClip.name}</span>
          <span>start {formatClock(selectedClip.startMs)}</span>
          <span>len {formatClock(selectedClip.durationMs)}</span>
          <span>trim-in {formatClock(selectedClip.trimInMs)}</span>
          <span>
            fade in {selectedClip.fadeInMs}ms · out {selectedClip.fadeOutMs}ms
          </span>
          <span>gain {selectedClip.gain.toFixed(2)}×</span>
          <span className="ml-auto">Drag to move · edges trim · buttons above edit</span>
        </div>
      )}
    </div>
  );
}
