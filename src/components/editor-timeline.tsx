import { useRef, useState } from "react";
import {
  Film,
  Type,
  ImageIcon,
  Music,
  Volume2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Magnet,
  Scissors,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  clipPositions,
  clipLength,
  moveClip,
  timecode,
  type EditProject,
  type MediaAsset,
} from "@/lib/nle-model";

export type EditorSelection = { kind: "clip" | "overlay"; id: string } | { kind: "music" } | null;
type Props = {
  project: EditProject;
  assets: MediaAsset[];
  time: number;
  length: number;
  selection: EditorSelection;
  select: (s: EditorSelection) => void;
  edit: (fn: (p: EditProject) => EditProject) => void;
  seek: (t: number) => void;
  split: () => void;
  remove: () => void;
  disabled: boolean;
};

export function EditorTimeline({
  project,
  assets,
  time,
  length,
  selection,
  select,
  edit,
  seek,
  split,
  remove,
  disabled,
}: Props) {
  const [zoom, setZoom] = useState(1),
    [snap, setSnap] = useState(true);
  const bodyRef = useRef<HTMLDivElement>(null),
    dragId = useRef("");
  const positions = clipPositions(project.clips),
    span = Math.max(length, 5);
  const name = (id: string) => assets.find((a) => a.id === id)?.file.name ?? "Missing media";
  const pct = (t: number) => `${(t / span) * 100}%`;
  const snapTime = (t: number) => {
    if (!snap) return t;
    const frame = Math.round(t * project.fps) / project.fps;
    const points = [0, length, time, ...positions.map((p) => p.start)];
    return points.find((p) => Math.abs(p - frame) < 0.12 / zoom) ?? frame;
  };
  function drag(event: React.PointerEvent, onMove: (delta: number) => void) {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const width = bodyRef.current?.getBoundingClientRect().width;
    if (!width) return;
    const x = event.clientX;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: Event) => onMove((((e as PointerEvent).clientX - x) / width) * span);
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }
  const overlayRow = (kind: "title" | "image") => (
    <div className="nle-track" key={kind}>
      <div className="nle-track-label">
        {kind === "title" ? <Type /> : <ImageIcon />}
        <span>{kind === "title" ? "Titles" : "Images"}</span>
        <span className="ml-auto font-mono text-[10px]">{kind === "title" ? "V3" : "V2"}</span>
      </div>
      <div className="nle-track-lane">
        {project.overlays
          .filter((o) => o.kind === kind)
          .map((o, index) => (
            <div
              className={`nle-timeline-overlay ${selection?.kind === "overlay" && selection.id === o.id ? "nle-selected" : ""}`}
              key={o.id}
              style={{
                left: pct(o.start),
                width: pct(o.end - o.start),
                top: `${6 + (index % 2) * 13}px`,
              }}
            >
              <Button
                variant="ghost"
                className="nle-clip-button"
                title={o.kind === "title" ? o.text : name(o.assetId)}
                aria-label={`Select ${o.kind === "title" ? o.text : "image overlay"}`}
                onClick={() => select({ kind: "overlay", id: o.id })}
                onPointerDown={(e) => {
                  select({ kind: "overlay", id: o.id });
                  drag(e, (delta) => {
                    const start = Math.max(
                      0,
                      Math.min(length - (o.end - o.start), snapTime(o.start + delta)),
                    );
                    edit((p) => ({
                      ...p,
                      overlays: p.overlays.map((l) =>
                        l.id === o.id ? { ...l, start, end: start + o.end - o.start } : l,
                      ),
                    }));
                  });
                }}
              >
                {o.kind === "title" ? o.text : name(o.assetId)}
              </Button>
              <Button
                variant="ghost"
                className="nle-trim-handle nle-trim-left"
                aria-label="Trim overlay start"
                title="Trim overlay start"
                onPointerDown={(e) =>
                  drag(e, (delta) =>
                    edit((p) => ({
                      ...p,
                      overlays: p.overlays.map((l) =>
                        l.id === o.id
                          ? {
                              ...l,
                              start: Math.max(
                                0,
                                Math.min(o.end - 1 / p.fps, snapTime(o.start + delta)),
                              ),
                            }
                          : l,
                      ),
                    })),
                  )
                }
              />
              <Button
                variant="ghost"
                className="nle-trim-handle nle-trim-right"
                aria-label="Trim overlay end"
                title="Trim overlay end"
                onPointerDown={(e) =>
                  drag(e, (delta) =>
                    edit((p) => ({
                      ...p,
                      overlays: p.overlays.map((l) =>
                        l.id === o.id
                          ? {
                              ...l,
                              end: Math.min(
                                length,
                                Math.max(o.start + 1 / p.fps, snapTime(o.end + delta)),
                              ),
                            }
                          : l,
                      ),
                    })),
                  )
                }
              />
            </div>
          ))}
      </div>
    </div>
  );
  return (
    <section className="nle-timeline" aria-label="Editing timeline">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold">Timeline</span>
          <span className="text-[10px] font-mono text-muted-foreground">
            {project.clips.length} CLIPS
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Split at playhead (S)"
            aria-label="Split at playhead"
            disabled={disabled || !length}
            onClick={split}
          >
            <Scissors />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Delete selection"
            aria-label="Delete selection"
            disabled={disabled || !selection}
            onClick={remove}
          >
            <Trash2 />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant={snap ? "secondary" : "ghost"}
            size="icon-sm"
            title="Snap to frames and clip edges"
            aria-label="Toggle snapping"
            aria-pressed={snap}
            onClick={() => setSnap((v) => !v)}
          >
            <Magnet />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom timeline out"
            title="Zoom out"
            disabled={zoom <= 1}
            onClick={() => setZoom((z) => Math.max(1, z - 0.5))}
          >
            <ZoomOut />
          </Button>
          <span className="w-9 text-center text-[10px] font-mono">{zoom.toFixed(1)}×</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom timeline in"
            title="Zoom in"
            disabled={zoom >= 8}
            onClick={() => setZoom((z) => Math.min(8, z + 0.5))}
          >
            <ZoomIn />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Fit timeline"
            title="Fit timeline"
            onClick={() => setZoom(1)}
          >
            <Maximize2 />
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto overscroll-x-contain">
        <div ref={bodyRef} className="nle-timeline-body" style={{ width: `${zoom * 100}%` }}>
          <div className="nle-ruler">
            <div className="nle-track-label font-mono text-primary">
              {timecode(time, project.fps)}
            </div>
            <div className="relative flex-1">
              {Array.from({ length: 9 }, (_, i) => (
                <span
                  key={i}
                  className="absolute top-2 font-mono text-[9px] text-muted-foreground"
                  style={{
                    left: `${(i / 8) * 100}%`,
                    transform: i === 8 ? "translateX(-100%)" : undefined,
                  }}
                >
                  {timecode((i / 8) * span, project.fps).slice(3)}
                </span>
              ))}
              <input
                aria-label="Timeline playhead"
                type="range"
                min={0}
                max={Math.max(0.01, length)}
                step={1 / project.fps}
                value={Math.min(time, length)}
                disabled={disabled || !length}
                onChange={(e) => seek(Number(e.target.value))}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
              />
            </div>
          </div>
          {overlayRow("title")}
          {overlayRow("image")}
          <div className="nle-track">
            <div className="nle-track-label">
              <Film />
              <span>Video</span>
              <span className="ml-auto font-mono text-[10px]">V1</span>
            </div>
            <div className="nle-track-lane">
              {positions.map(({ clip, start, end }, index) => (
                <div
                  key={clip.id}
                  className={`nle-timeline-clip ${selection?.kind === "clip" && selection.id === clip.id ? "nle-selected" : ""}`}
                  style={{ left: pct(start), width: pct(end - start) }}
                  draggable={!disabled}
                  onDragStart={() => {
                    dragId.current = clip.id;
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    edit((p) => moveClip(p, dragId.current, index));
                    dragId.current = "";
                  }}
                >
                  <Button
                    variant="ghost"
                    className="nle-clip-button"
                    aria-label={`Select clip ${index + 1}`}
                    title={`${name(clip.assetId)} · ${clipLength(clip).toFixed(2)}s`}
                    onClick={() => {
                      select({ kind: "clip", id: clip.id });
                      seek(start);
                    }}
                  >
                    <Film className="size-3" />
                    <span className="truncate">{name(clip.assetId)}</span>
                    <span className="ml-auto shrink-0 text-[9px]">{clip.speed}×</span>
                  </Button>
                  <Button
                    variant="ghost"
                    className="nle-trim-handle nle-trim-left"
                    title="Trim source in"
                    aria-label={`Trim clip ${index + 1} start`}
                    onPointerDown={(e) => {
                      select({ kind: "clip", id: clip.id });
                      drag(e, (delta) =>
                        edit((p) => ({
                          ...p,
                          clips: p.clips.map((c) =>
                            c.id === clip.id
                              ? {
                                  ...c,
                                  in: Math.max(
                                    0,
                                    Math.min(
                                      clip.out - 1 / p.fps,
                                      Math.round((clip.in + delta * clip.speed) * p.fps) / p.fps,
                                    ),
                                  ),
                                }
                              : c,
                          ),
                        })),
                      );
                    }}
                  />
                  <Button
                    variant="ghost"
                    className="nle-trim-handle nle-trim-right"
                    title="Trim source out"
                    aria-label={`Trim clip ${index + 1} end`}
                    onPointerDown={(e) => {
                      const max = assets.find((a) => a.id === clip.assetId)?.duration ?? clip.out;
                      select({ kind: "clip", id: clip.id });
                      drag(e, (delta) =>
                        edit((p) => ({
                          ...p,
                          clips: p.clips.map((c) =>
                            c.id === clip.id
                              ? {
                                  ...c,
                                  out: Math.min(
                                    max,
                                    Math.max(
                                      clip.in + 1 / p.fps,
                                      Math.round((clip.out + delta * clip.speed) * p.fps) / p.fps,
                                    ),
                                  ),
                                }
                              : c,
                          ),
                        })),
                      );
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="nle-track">
            <div className="nle-track-label">
              <Volume2 />
              <span>Source audio</span>
              <span className="ml-auto font-mono text-[10px]">A1</span>
            </div>
            <div className="nle-track-lane">
              {positions.map(({ clip, start, end }, i) => (
                <Button
                  key={clip.id}
                  variant="ghost"
                  className="nle-source-audio"
                  style={{ left: pct(start), width: pct(end - start) }}
                  disabled={disabled}
                  aria-label={`Toggle audio for clip ${i + 1}`}
                  onClick={() =>
                    edit((p) => ({
                      ...p,
                      clips: p.clips.map((c) => (c.id === clip.id ? { ...c, muted: !c.muted } : c)),
                    }))
                  }
                >
                  <Volume2 className="size-3" />
                  <span className="truncate">{clip.muted ? "Muted" : `${clip.volume}%`}</span>
                </Button>
              ))}
            </div>
          </div>
          <div className="nle-track">
            <div className="nle-track-label">
              <Music />
              <span>Music</span>
              <span className="ml-auto font-mono text-[10px]">A2</span>
            </div>
            <div className="nle-track-lane">
              {project.music && (
                <Button
                  variant="ghost"
                  className={`nle-music-clip ${selection?.kind === "music" ? "nle-selected" : ""}`}
                  style={{
                    left: pct(project.music.start),
                    width: pct(
                      Math.max(
                        0,
                        Math.min(
                          length - project.music.start,
                          project.music.out - project.music.in,
                        ),
                      ),
                    ),
                  }}
                  aria-label="Select background music"
                  onClick={() => select({ kind: "music" })}
                  onPointerDown={(e) => {
                    const music = project.music;
                    if (!music) return;
                    select({ kind: "music" });
                    drag(e, (delta) =>
                      edit((p) => ({
                        ...p,
                        music: p.music
                          ? {
                              ...p.music,
                              start: Math.max(
                                0,
                                Math.min(length - 1 / p.fps, snapTime(music.start + delta)),
                              ),
                            }
                          : null,
                      })),
                    );
                  }}
                >
                  <Music className="size-3" />
                  <span className="truncate">{name(project.music.assetId)}</span>
                </Button>
              )}
            </div>
          </div>
          <div className="nle-playhead-area">
            <div className="nle-playhead" style={{ left: pct(time) }} />
          </div>
        </div>
      </div>
    </section>
  );
}
