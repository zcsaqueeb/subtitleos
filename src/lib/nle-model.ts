export type ColorLook = {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  grayscale: boolean;
};
export type VideoClip = {
  id: string;
  assetId: string;
  in: number;
  out: number;
  speed: number;
  volume: number;
  muted: boolean;
  rotate: number;
  flip: boolean;
  crop: { x: number; y: number; w: number; h: number };
  color: ColorLook;
};
export type TitleLayer = {
  id: string;
  kind: "title";
  text: string;
  start: number;
  end: number;
  x: number;
  y: number;
  size: number;
  color: string;
  font: string;
  outline: boolean;
  background: boolean;
  motion: "none" | "fade" | "rise";
};
export type ImageLayer = {
  id: string;
  kind: "image";
  assetId: string;
  start: number;
  end: number;
  x: number;
  y: number;
  size: number;
  opacity: number;
};
export type Overlay = TitleLayer | ImageLayer;
export type MusicTrack = {
  assetId: string;
  start: number;
  in: number;
  out: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
};

export type TimedCue = { start: number; end: number; text: string };

export type CaptionStyle = {
  fontName: string;
  fontSize: number; // % of frame height, like titles
  color: string;
  outlineColor: string;
  outlineWidth: number; // 0-4
  background: boolean;
  align: number; // ASS numpad: 2 = bottom center
  marginV: number; // % of frame height
};

export type CaptionTrack = {
  name: string;
  cues: TimedCue[];
  style: CaptionStyle;
};

export const defaultCaptionStyle = (): CaptionStyle => ({
  fontName: "Inter",
  fontSize: 5.5,
  color: "#ffffff",
  outlineColor: "#000000",
  outlineWidth: 1,
  background: false,
  align: 2,
  marginV: 6,
});

export type EditProject = {
  name: string;
  clips: VideoClip[];
  overlays: Overlay[];
  music: MusicTrack | null;
  captions: CaptionTrack | null;
  ratio: string;
  fps: number;
  fadeIn: number;
  fadeOut: number;
};
export type MediaAsset = {
  id: string;
  file: File;
  url: string;
  kind: "video" | "audio" | "image";
  duration: number;
  width: number;
  height: number;
};
export const neutralColor: ColorLook = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  warmth: 0,
  grayscale: false,
};
export const colorLooks: { name: string; color: ColorLook }[] = [
  { name: "Original", color: neutralColor },
  {
    name: "Golden hour",
    color: { brightness: 105, contrast: 108, saturation: 112, warmth: 25, grayscale: false },
  },
  {
    name: "Cool noir",
    color: { brightness: 95, contrast: 125, saturation: 75, warmth: -25, grayscale: false },
  },
  {
    name: "Vivid",
    color: { brightness: 103, contrast: 115, saturation: 145, warmth: 0, grayscale: false },
  },
  {
    name: "Vintage",
    color: { brightness: 108, contrast: 90, saturation: 65, warmth: 18, grayscale: false },
  },
  {
    name: "Monochrome",
    color: { brightness: 100, contrast: 130, saturation: 0, warmth: 0, grayscale: true },
  },
];
export const emptyProject = (): EditProject => ({
  name: "Untitled edit",
  clips: [],
  overlays: [],
  music: null,
  captions: null,
  ratio: "original",
  fps: 30,
  fadeIn: 0,
  fadeOut: 0,
});

/** Fill in captions for projects saved before the caption track existed. */
export function withDefaults(project: Partial<EditProject>): EditProject {
  return { ...emptyProject(), ...project, captions: project.captions ?? null };
}
export function newClip(assetId: string, duration: number): VideoClip {
  return {
    id: crypto.randomUUID(),
    assetId,
    in: 0,
    out: duration,
    speed: 1,
    volume: 100,
    muted: false,
    rotate: 0,
    flip: false,
    crop: { x: 0, y: 0, w: 100, h: 100 },
    color: { ...neutralColor },
  };
}
export const clipLength = (clip: VideoClip) => Math.max(0, (clip.out - clip.in) / clip.speed);
export const projectLength = (project: EditProject) =>
  project.clips.reduce((sum, c) => sum + clipLength(c), 0);
export function clipPositions(clips: VideoClip[]) {
  let position = 0;
  return clips.map((clip) => {
    const start = position;
    position += clipLength(clip);
    return { clip, start, end: position };
  });
}
export function clipAtTime(clips: VideoClip[], time: number) {
  const positions = clipPositions(clips);
  const item =
    positions.find((p) => time >= p.start && time < p.end) ??
    (time >= (positions.at(-1)?.end ?? 0) ? positions.at(-1) : undefined);
  if (!item) return null;
  return {
    ...item,
    sourceTime: Math.min(
      item.clip.out,
      item.clip.in + Math.max(0, time - item.start) * item.clip.speed,
    ),
  };
}
export function splitClip(project: EditProject, time: number): EditProject {
  const active = clipAtTime(project.clips, time);
  if (!active || time - active.start < 1 / project.fps || active.end - time < 1 / project.fps)
    return project;
  const cut = Math.round(active.sourceTime * project.fps) / project.fps;
  if (cut <= active.clip.in || cut >= active.clip.out) return project;
  return {
    ...project,
    clips: project.clips.flatMap((c) =>
      c.id === active.clip.id
        ? [
            { ...c, out: cut },
            { ...c, id: crypto.randomUUID(), in: cut },
          ]
        : [c],
    ),
  };
}
export function removeClip(project: EditProject, id: string): EditProject {
  const item = clipPositions(project.clips).find((p) => p.clip.id === id);
  if (!item) return project;
  const removed = item.end - item.start;
  const ripple = (time: number) =>
    time <= item.start ? time : time >= item.end ? time - removed : item.start;
  return {
    ...project,
    clips: project.clips.filter((c) => c.id !== id),
    overlays: project.overlays
      .map((o) => ({ ...o, start: ripple(o.start), end: ripple(o.end) }))
      .filter((o) => o.end > o.start),
    music: project.music ? { ...project.music, start: ripple(project.music.start) } : null,
  };
}
export function moveClip(project: EditProject, id: string, index: number): EditProject {
  const clip = project.clips.find((c) => c.id === id);
  if (!clip) return project;
  const clips = project.clips.filter((c) => c.id !== id);
  clips.splice(Math.max(0, Math.min(clips.length, index)), 0, clip);
  return { ...project, clips };
}
export function outputDimensions(
  ratio: string,
  asset: Pick<MediaAsset, "width" | "height"> | undefined,
  height = 720,
) {
  const [rw, rh] = ratio.split(":").map(Number);
  const r = rw && rh ? rw / rh : (asset?.width ?? 1280) / (asset?.height ?? 720);
  return {
    width: Math.max(2, Math.round((height * r) / 2) * 2),
    height: Math.max(2, Math.round(height / 2) * 2),
  };
}
export function timecode(seconds: number, fps = 30) {
  const t = Math.max(0, seconds);
  return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(Math.floor(t) % 60).padStart(2, "0")}:${String(Math.floor((t % 1) * fps + 0.0001)).padStart(2, "0")}`;
}
export function previewFilter(color: ColorLook) {
  return `brightness(${color.brightness}%) contrast(${color.contrast}%) saturate(${color.grayscale ? 0 : color.saturation}%)`;
}
export function exportColorFilters(color: ColorLook) {
  const filters = [
    `eq=brightness=${((color.brightness - 100) / 100).toFixed(3)}:contrast=${(color.contrast / 100).toFixed(3)}:saturation=${(color.grayscale ? 0 : color.saturation / 100).toFixed(3)}`,
  ];
  if (color.warmth)
    filters.push(
      `colorbalance=rs=${(color.warmth / 500).toFixed(3)}:bs=${(-color.warmth / 500).toFixed(3)}`,
    );
  return filters;
}
export function overlayOpacity(layer: Overlay, time: number) {
  if (time < layer.start || time >= layer.end) return 0;
  if (layer.kind === "image") return layer.opacity / 100;
  if (layer.motion === "none") return 1;
  const fade = Math.min(0.3, (layer.end - layer.start) / 2);
  return Math.min(1, (time - layer.start) / fade, (layer.end - time) / fade);
}
