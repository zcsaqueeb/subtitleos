import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import {
  Upload,
  Type,
  ImageIcon,
  Download,
  Loader2,
  Play,
  Pause,
  RotateCw,
  FlipHorizontal,
  Undo2,
  Redo2,
  StepBack,
  StepForward,
  Square,
  Music,
  Palette,
  Film,
  Captions,
  Scissors,
  Trash2,
  Plus,
  Save,
  SkipBack,
  SkipForward,
  Grid3x3,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { FeatureGuideDialog, GuideButton, useFirstRunGuide } from "@/components/feature-guide";
import { Button } from "@/components/ui/button";
import { EditorTimeline, type EditorSelection } from "@/components/editor-timeline";
import {
  clipAtTime,
  clipPositions,
  colorLooks,
  defaultCaptionStyle,
  emptyProject,
  newClip,
  outputDimensions,
  projectLength,
  removeClip,
  splitClip,
  timecode,
  withDefaults,
  type CaptionStyle,
  type CaptionTrack,
  type EditProject,
  type MediaAsset,
  type Overlay,
  type TitleLayer,
  type VideoClip,
} from "@/lib/nle-model";
import { drawCaptions, drawOverlay, drawVideo } from "@/lib/nle-canvas";
import { parseTimedCaptions } from "@/lib/media-tools";
import { loadEdit, saveEdit } from "@/lib/nle-store";

export const Route = createFileRoute("/_authenticated/editor")({
  head: () => ({
    meta: [
      { title: "Pro Video Editor — multi-track timeline | SubtitleOS" },
      {
        name: "description",
        content:
          "Edit video in your browser with a multi-track timeline: split, trim, reorder clips, timed titles, images, background music, color looks and local export.",
      },
      { property: "og:title", content: "Pro Video Editor — SubtitleOS" },
      {
        property: "og:description",
        content:
          "Split, trim and reorder clips, add timed titles, images, music and color looks, then export MP4, WebM or GIF on your device.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EditorPage,
});

const FONTS = [
  { label: "Modern sans", value: "Inter, system-ui, sans-serif" },
  { label: "Cinematic serif", value: "'Instrument Serif', Georgia, serif" },
  { label: "Typewriter", value: "'Courier New', monospace" },
  { label: "Impact", value: "Impact, Haettenschweiler, sans-serif" },
];
const TITLE_PRESETS: { name: string; layer: Partial<TitleLayer> }[] = [
  {
    name: "Cinematic title",
    layer: {
      text: "Your Story",
      size: 11,
      y: 48,
      font: FONTS[1]!.value,
      outline: false,
      background: false,
      motion: "fade",
    },
  },
  {
    name: "Lower third",
    layer: {
      text: "Name · Role",
      size: 5,
      x: 30,
      y: 82,
      background: true,
      outline: false,
      motion: "rise",
    },
  },
  {
    name: "Impact callout",
    layer: {
      text: "WATCH THIS",
      size: 9,
      y: 20,
      font: FONTS[3]!.value,
      color: "#ffd166",
      outline: true,
      motion: "rise",
    },
  },
  {
    name: "Subtitle",
    layer: {
      text: "Spoken words appear here",
      size: 5,
      y: 88,
      outline: true,
      background: false,
      motion: "none",
    },
  },
];
const RATIOS = [
  { label: "Original", value: "original" },
  { label: "16:9", value: "16:9" },
  { label: "9:16", value: "9:16" },
  { label: "1:1", value: "1:1" },
  { label: "4:5", value: "4:5" },
  { label: "21:9", value: "21:9" },
];
const FPS = [23.976, 24, 25, 29.97, 30, 50, 60];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
type Rail = "media" | "titles" | "audio" | "captions" | "looks";

function probe(file: File): Promise<MediaAsset> {
  const url = URL.createObjectURL(file);
  const kind = file.type.startsWith("image/")
    ? "image"
    : file.type.startsWith("audio/")
      ? "audio"
      : "video";
  return new Promise((resolve, reject) => {
    const fail = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`${file.name} cannot be opened by your browser.`));
    };
    if (kind === "image") {
      const img = new Image();
      img.onload = () =>
        resolve({
          id: crypto.randomUUID(),
          file,
          url,
          kind,
          duration: 5,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      img.onerror = fail;
      img.src = url;
      return;
    }
    const el = document.createElement(kind);
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const v = el as HTMLVideoElement;
      if (!Number.isFinite(el.duration) || el.duration <= 0) return fail();
      resolve({
        id: crypto.randomUUID(),
        file,
        url,
        kind,
        duration: el.duration,
        width: v.videoWidth || 1280,
        height: v.videoHeight || 720,
      });
    };
    el.onerror = fail;
    el.src = url;
  });
}

function EditorPage() {
  const [guideOpen, setGuideOpen] = useFirstRunGuide("subtitleos.editor.guide-v1");
  const [project, setProject] = useState<EditProject>(emptyProject);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [selection, setSelection] = useState<EditorSelection>(null);
  const [rail, setRail] = useState<Rail>("media");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [guides, setGuides] = useState(true);
  const [importing, setImporting] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState("");
  const [settings, setSettings] = useState<{
    format: "mp4" | "webm" | "gif";
    height: number;
    crf: number;
  }>({ format: "mp4", height: 720, crf: 22 });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [exportError, setExportError] = useState("");
  const [output, setOutput] = useState<{ url: string; size: number; format: string } | null>(null);
  const [history, setHistory] = useState({ undo: false, redo: false });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const projectRef = useRef(project),
    assetsRef = useRef(assets),
    timeRef = useRef(0),
    playingRef = useRef(false),
    selectionRef = useRef(selection);
  const activeClipRef = useRef<string>("");
  const imagesRef = useRef(new Map<string, HTMLImageElement>());
  const historyRef = useRef<EditProject[]>([]),
    indexRef = useRef(-1),
    applyingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null),
    encoderRef = useRef<FFmpeg | null>(null);
  const restoredRef = useRef(false);
  projectRef.current = project;
  assetsRef.current = assets;
  selectionRef.current = selection;

  const length = projectLength(project);
  const firstAsset = assets.find((a) => a.id === project.clips[0]?.assetId);
  const dims = outputDimensions(project.ratio, firstAsset, 540);
  const frame = 1 / project.fps;
  const assetById = useCallback((id: string) => assetsRef.current.find((a) => a.id === id), []);

  const edit = useCallback((fn: (p: EditProject) => EditProject) => setProject((p) => fn(p)), []);
  const selectedClip =
    selection?.kind === "clip" ? project.clips.find((c) => c.id === selection.id) : undefined;
  const selectedOverlay =
    selection?.kind === "overlay" ? project.overlays.find((o) => o.id === selection.id) : undefined;
  const editClip = (patch: Partial<VideoClip>) =>
    selectedClip &&
    edit((p) => ({
      ...p,
      clips: p.clips.map((c) => (c.id === selectedClip.id ? { ...c, ...patch } : c)),
    }));
  const editOverlay = (patch: Partial<TitleLayer> | Partial<Overlay>) => {
    if (selectedOverlay)
      edit((p) => ({
        ...p,
        overlays: p.overlays.map((o) =>
          o.id === selectedOverlay.id ? ({ ...o, ...patch } as Overlay) : o,
        ),
      }));
  };

  // ---------- history (debounced so drags become one step) ----------
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (applyingRef.current) {
        applyingRef.current = false;
        return;
      }
      const current = historyRef.current[indexRef.current];
      if (current && JSON.stringify(current) === JSON.stringify(project)) return;
      historyRef.current = [...historyRef.current.slice(0, indexRef.current + 1), project].slice(
        -100,
      );
      indexRef.current = historyRef.current.length - 1;
      setHistory({ undo: indexRef.current > 0, redo: false });
    }, 300);
    return () => window.clearTimeout(t);
  }, [project]);
  const travel = useCallback((dir: -1 | 1) => {
    const next = indexRef.current + dir,
      snap = historyRef.current[next];
    if (!snap) return;
    indexRef.current = next;
    applyingRef.current = true;
    setProject(snap);
    setSelection(null);
    setHistory({ undo: next > 0, redo: next < historyRef.current.length - 1 });
  }, []);

  // ---------- restore & autosave on this device ----------
  useEffect(() => {
    let cancelled = false;
    loadEdit()
      .then((saved) => {
        if (cancelled || !saved) return;
        const restored = saved.assets.map((a) => ({ ...a, url: URL.createObjectURL(a.file) }));
        setAssets(restored);
        setProject(withDefaults(saved.project));
        if (saved.project.clips.length) toast.message("Restored your last edit from this device.");
      })
      .catch((e) => {
        setSaveState("error");
        setSaveError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) restoredRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!restoredRef.current) return;
    const t = window.setTimeout(() => {
      saveEdit(project, assets)
        .then(() => {
          setSaveState("saved");
          setSaveError("");
        })
        .catch((e) => {
          setSaveState("error");
          setSaveError(e instanceof Error ? e.message : String(e));
        });
    }, 800);
    return () => window.clearTimeout(t);
  }, [project, assets]);
  useEffect(
    () => () => {
      assetsRef.current.forEach((a) => URL.revokeObjectURL(a.url));
      abortRef.current?.abort();
      encoderRef.current?.terminate();
    },
    [],
  );
  useEffect(
    () => () => {
      if (output) URL.revokeObjectURL(output.url);
    },
    [output],
  );

  // ---------- playback engine ----------
  const loadClipAt = useCallback(
    (t: number, play: boolean) => {
      const v = videoRef.current;
      const active = clipAtTime(projectRef.current.clips, t);
      if (!v || !active) {
        v?.pause();
        activeClipRef.current = "";
        return;
      }
      const asset = assetById(active.clip.assetId);
      if (!asset) return;
      activeClipRef.current = active.clip.id;
      const apply = () => {
        v.currentTime = active.sourceTime;
        v.playbackRate = active.clip.speed;
        v.volume = active.clip.muted ? 0 : Math.min(1, active.clip.volume / 100);
        if (play)
          void v.play().catch(() => {
            playingRef.current = false;
            setPlaying(false);
          });
      };
      if (v.dataset.asset !== asset.id) {
        v.dataset.asset = asset.id;
        v.src = asset.url;
        v.addEventListener("loadedmetadata", apply, { once: true });
      } else apply();
    },
    [assetById],
  );

  const seek = useCallback(
    (t: number) => {
      const next = Math.max(0, Math.min(t, projectLength(projectRef.current)));
      timeRef.current = next;
      setTime(next);
      loadClipAt(next, playingRef.current);
    },
    [loadClipAt],
  );

  const togglePlay = useCallback(() => {
    const len = projectLength(projectRef.current);
    if (!len) return;
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      videoRef.current?.pause();
      audioRef.current?.pause();
      return;
    }
    if (timeRef.current >= len - 0.02) timeRef.current = 0;
    playingRef.current = true;
    setPlaying(true);
    loadClipAt(timeRef.current, true);
  }, [loadClipAt]);

  useEffect(() => {
    if (!playingRef.current) loadClipAt(timeRef.current, false);
  }, [project.clips, loadClipAt]);
  useEffect(() => {
    for (const a of assets)
      if (a.kind === "image" && !imagesRef.current.has(a.id)) {
        const img = new Image();
        img.src = a.url;
        imagesRef.current.set(a.id, img);
      }
  }, [assets]);

  useEffect(() => {
    let raf = 0,
      lastUi = 0;
    const tick = (now: number) => {
      const p = projectRef.current,
        v = videoRef.current,
        canvas = canvasRef.current;
      const len = projectLength(p);
      if (playingRef.current && v) {
        const pos = clipPositions(p.clips).find((x) => x.clip.id === activeClipRef.current);
        if (pos) {
          if (v.currentTime >= pos.clip.out - 0.015 || v.ended) {
            const next = pos.end + 0.0001;
            if (next >= len) {
              playingRef.current = false;
              setPlaying(false);
              v.pause();
              timeRef.current = len;
            } else {
              timeRef.current = next;
              loadClipAt(next, true);
            }
          } else
            timeRef.current = pos.start + Math.max(0, v.currentTime - pos.clip.in) / pos.clip.speed;
        }
      }
      const a = audioRef.current,
        music = p.music;
      if (a && music) {
        const at = timeRef.current - music.start + music.in;
        const inside =
          playingRef.current && at >= music.in && at < music.out && timeRef.current < len;
        a.volume = Math.min(1, music.volume / 100);
        if (inside) {
          if (Math.abs(a.currentTime - at) > 0.3) a.currentTime = at;
          if (a.paused) void a.play().catch(() => undefined);
        } else if (!a.paused) a.pause();
      }
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          const active = p.clips.find((c) => c.id === activeClipRef.current);
          if (active && v) drawVideo(ctx, v, active, canvas.width, canvas.height);
          for (const o of p.overlays)
            if (timeRef.current >= o.start && timeRef.current < o.end)
              drawOverlay(
                ctx,
                o,
                canvas.width,
                canvas.height,
                o.kind === "image" ? imagesRef.current.get(o.assetId) : undefined,
                timeRef.current,
              );
          if (p.captions?.cues.length)
            drawCaptions(ctx, p.captions, timeRef.current, canvas.width, canvas.height);
        }
      }
      if (now - lastUi > 50) {
        lastUi = now;
        setTime((t) => (Math.abs(t - timeRef.current) > 0.001 ? timeRef.current : t));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loadClipAt]);

  useEffect(() => {
    const music = project.music ? assets.find((a) => a.id === project.music?.assetId) : undefined;
    const a = audioRef.current;
    if (a && a.dataset.asset !== (music?.id ?? "")) {
      a.dataset.asset = music?.id ?? "";
      if (music) a.src = music.url;
      else a.removeAttribute("src");
    }
  }, [project.music, assets]);

  // ---------- editing actions ----------
  async function importFiles(list: FileList | File[] | null) {
    if (!list?.length || busy) return;
    setImporting(true);
    for (const file of Array.from(list)) {
      try {
        if (file.size > 3 * 1024 ** 3) throw new Error(`${file.name} is larger than 3 GB.`);
        const asset = await probe(file);
        setAssets((prev) => [...prev, asset]);
        if (asset.kind === "video") {
          const clip = newClip(asset.id, asset.duration);
          edit((p) => ({
            ...p,
            name: p.clips.length ? p.name : file.name.replace(/\.[^.]+$/, ""),
            clips: [...p.clips, clip],
          }));
          setSelection({ kind: "clip", id: clip.id });
        } else if (asset.kind === "audio") {
          edit((p) => ({
            ...p,
            music: {
              assetId: asset.id,
              start: 0,
              in: 0,
              out: asset.duration,
              volume: 60,
              fadeIn: 1,
              fadeOut: 2,
            },
          }));
          setSelection({ kind: "music" });
        } else addImage(asset.id);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    }
    setImporting(false);
  }
  function addImage(assetId: string) {
    const start = Math.min(timeRef.current, Math.max(0, length - 0.5));
    const layer: Overlay = {
      id: crypto.randomUUID(),
      kind: "image",
      assetId,
      start,
      end: Math.min(Math.max(length, start + 0.5), start + 5),
      x: 82,
      y: 14,
      size: 18,
      opacity: 100,
    };
    edit((p) => ({ ...p, overlays: [...p.overlays, layer] }));
    setSelection({ kind: "overlay", id: layer.id });
  }
  function addTitle(preset: Partial<TitleLayer> = {}) {
    if (!length) {
      toast.error("Add a video clip first.");
      return;
    }
    const start = Math.min(timeRef.current, Math.max(0, length - 0.5));
    const layer: TitleLayer = {
      id: crypto.randomUUID(),
      kind: "title",
      text: "New title",
      start,
      end: Math.min(length, start + 3),
      x: 50,
      y: 50,
      size: 7,
      color: "#ffffff",
      font: FONTS[0]!.value,
      outline: true,
      background: false,
      motion: "fade",
      ...preset,
    };
    edit((p) => ({ ...p, overlays: [...p.overlays, layer] }));
    setSelection({ kind: "overlay", id: layer.id });
  }
  const split = useCallback(() => {
    const before = projectRef.current,
      after = splitClip(before, timeRef.current);
    if (after === before) {
      toast.message("Move the playhead inside a clip, away from its edges, to split.");
      return;
    }
    setProject(after);
    const right = after.clips.find((c) => !before.clips.some((b) => b.id === c.id));
    if (right) setSelection({ kind: "clip", id: right.id });
  }, []);
  const removeSelection = useCallback(() => {
    const sel = selectionRef.current;
    if (!sel) return;
    if (sel.kind === "clip") setProject((p) => removeClip(p, sel.id));
    else if (sel.kind === "overlay")
      setProject((p) => ({ ...p, overlays: p.overlays.filter((o) => o.id !== sel.id) }));
    else setProject((p) => ({ ...p, music: null }));
    setSelection(null);
  }, []);
  function duplicateClip() {
    if (!selectedClip) return;
    const copy = { ...selectedClip, id: crypto.randomUUID() };
    edit((p) => {
      const i = p.clips.findIndex((c) => c.id === selectedClip.id);
      const clips = [...p.clips];
      clips.splice(i + 1, 0, copy);
      return { ...p, clips };
    });
    setSelection({ kind: "clip", id: copy.id });
  }

  async function importCaptions(f: File | null) {
    if (!f || busy) return;
    try {
      const text = await f.text();
      const cues = parseTimedCaptions(text);
      if (!cues.length) {
        toast.error("No valid timed captions found in this file.");
        return;
      }
      edit((p) => ({
        ...p,
        captions: {
          name: f.name,
          cues,
          style: p.captions?.style ?? defaultCaptionStyle(),
        } satisfies CaptionTrack,
      }));
      toast.success(`Imported ${cues.length} captions — they follow the playhead in the preview.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }
  const editCaptionStyle = (patch: Partial<CaptionStyle>) =>
    edit((p) => ({
      ...p,
      captions: p.captions
        ? { ...p.captions, style: { ...p.captions.style, ...patch } }
        : p.captions,
    }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        e.target.closest("input, textarea, select, [contenteditable], [role=dialog]")
      )
        return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "z") {
        e.preventDefault();
        travel(e.shiftKey ? 1 : -1);
      } else if ((e.ctrlKey || e.metaKey) && k === "y") {
        e.preventDefault();
        travel(1);
      } else if (e.ctrlKey || e.metaKey || e.altKey || busy) return;
      else if (k === " " || k === "k") {
        e.preventDefault();
        togglePlay();
      } else if (k === "s") {
        e.preventDefault();
        split();
      } else if (k === "delete" || k === "backspace") {
        e.preventDefault();
        removeSelection();
      } else if (k === "arrowleft") {
        e.preventDefault();
        seek(timeRef.current - (e.shiftKey ? 1 : frame));
      } else if (k === "arrowright") {
        e.preventDefault();
        seek(timeRef.current + (e.shiftKey ? 1 : frame));
      } else if (k === "home") {
        e.preventDefault();
        seek(0);
      } else if (k === "end") {
        e.preventDefault();
        seek(projectLength(projectRef.current));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [travel, togglePlay, split, removeSelection, seek, frame, busy]);

  function dragOnCanvas(e: React.PointerEvent<HTMLCanvasElement>) {
    const p = projectRef.current,
      box = e.currentTarget.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => ({
      x: Math.round(Math.min(100, Math.max(0, ((ev.clientX - box.left) / box.width) * 100))),
      y: Math.round(Math.min(100, Math.max(0, ((ev.clientY - box.top) / box.height) * 100))),
    });
    const point = at(e);
    const visible = p.overlays.filter((o) => timeRef.current >= o.start && timeRef.current < o.end);
    const hit = [...visible]
      .reverse()
      .find(
        (o) =>
          Math.abs(o.x - point.x) < Math.max(8, o.kind === "image" ? o.size / 2 : 20) &&
          Math.abs(o.y - point.y) < Math.max(6, o.size),
      );
    if (!hit) return;
    setSelection({ kind: "overlay", id: hit.id });
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const q = at(ev);
      setProject((pr) => ({
        ...pr,
        overlays: pr.overlays.map((o) => (o.id === hit.id ? { ...o, ...q } : o)),
      }));
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  }

  async function exportProject() {
    if (busy || !project.clips.length) return;
    playingRef.current = false;
    setPlaying(false);
    videoRef.current?.pause();
    audioRef.current?.pause();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setProgress(0);
    setStage("Preparing…");
    setExportError("");
    setOutput(null);
    const started = Date.now();
    try {
      const { exportEdit } = await import("@/lib/nle-export");
      const blob = await exportEdit(
        project,
        assets,
        settings,
        controller.signal,
        (s) => {
          setProgress(s.progress);
          setStage(s.stage);
        },
        (ff) => {
          encoderRef.current = ff;
        },
      );
      setOutput({ url: URL.createObjectURL(blob), size: blob.size, format: settings.format });
      toast.success(`Export ready in ${Math.round((Date.now() - started) / 1000)}s.`);
    } catch (e) {
      if (controller.signal.aborted) toast.message("Export cancelled.");
      else {
        const m = e instanceof Error ? e.message : String(e);
        setExportError(m);
        toast.error(`Export failed: ${m}`);
      }
    } finally {
      abortRef.current = null;
      encoderRef.current = null;
      setBusy(false);
      setStage("");
    }
  }

  const activeLook = useMemo(
    () =>
      selectedClip
        ? colorLooks.find((l) => JSON.stringify(l.color) === JSON.stringify(selectedClip.color))
            ?.name
        : undefined,
    [selectedClip],
  );
  const mediaOf = (kind: MediaAsset["kind"]) => assets.filter((a) => a.kind === kind);

  return (
    <AppShell>
      <div className="nle-workspace">
        <header className="nle-topbar">
          <div className="min-w-0 flex-1">
            <h1 className="sr-only">Video Editor</h1>
            <input
              aria-label="Project name"
              value={project.name}
              onChange={(e) => edit((p) => ({ ...p, name: e.target.value }))}
              className="nle-project-name"
            />
            <p className="text-[11px] text-muted-foreground" aria-live="polite">
              {saveState === "error" ? (
                <span className="text-destructive">Not saved on this device: {saveError}</span>
              ) : saveState === "saved" ? (
                <span className="inline-flex items-center gap-1 text-home-mint">
                  <Save className="size-3" /> Saved on this device
                </span>
              ) : (
                "Everything stays on your device"
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <GuideButton onClick={() => setGuideOpen(true)} />
            <div className="nle-segment" role="group" aria-label="Aspect ratio">
              {RATIOS.map((r) => (
                <Button
                  key={r.value}
                  size="sm"
                  variant={project.ratio === r.value ? "secondary" : "ghost"}
                  aria-pressed={project.ratio === r.value}
                  disabled={busy}
                  onClick={() => edit((p) => ({ ...p, ratio: r.value }))}
                >
                  {r.label}
                </Button>
              ))}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={busy || !history.undo}
              onClick={() => travel(-1)}
            >
              <Undo2 />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={busy || !history.redo}
              onClick={() => travel(1)}
            >
              <Redo2 />
            </Button>
            {busy ? (
              <Button
                variant="outline"
                onClick={() => {
                  abortRef.current?.abort();
                  encoderRef.current?.terminate();
                  setStage("Cancelling…");
                }}
              >
                <Square /> Cancel
              </Button>
            ) : (
              <Button onClick={exportProject} disabled={!project.clips.length}>
                <Download /> Export {settings.format.toUpperCase()}
              </Button>
            )}
          </div>
        </header>

        <div className="nle-grid">
          <aside className="nle-panel nle-rail" aria-label="Media and effects">
            <div className="nle-rail-tabs" role="tablist">
              {(
                [
                  ["media", Film, "Media"],
                  ["titles", Type, "Titles"],
                  ["audio", Music, "Audio"],
                  ["captions", Captions, "Captions"],
                  ["looks", Palette, "Looks"],
                ] as const
              ).map(([id, Icon, label]) => (
                <Button
                  key={id}
                  role="tab"
                  aria-selected={rail === id}
                  variant={rail === id ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => setRail(id)}
                  className="flex-1 flex-col gap-0.5 h-auto py-2 text-[10px]"
                >
                  <Icon /> {label}
                </Button>
              ))}
            </div>
            <div className="space-y-3 p-3">
              {rail === "media" && (
                <>
                  <label
                    className="nle-drop"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      void importFiles(e.dataTransfer.files);
                    }}
                  >
                    {importing ? (
                      <Loader2 className="size-5 animate-spin text-primary" />
                    ) : (
                      <Upload className="size-5 text-primary" />
                    )}
                    <span className="text-xs font-medium">
                      {importing ? "Opening media…" : "Import video, audio or images"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      Drop several files · up to 3 GB each
                    </span>
                    <input
                      type="file"
                      multiple
                      accept="video/*,audio/*,image/*"
                      className="sr-only"
                      disabled={busy || importing}
                      onChange={(e) => {
                        void importFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {(["video", "image", "audio"] as const).map(
                    (kind) =>
                      mediaOf(kind).length > 0 && (
                        <div key={kind} className="space-y-1.5">
                          <p className="nle-label">
                            {kind === "video"
                              ? "Video clips"
                              : kind === "image"
                                ? "Images & logos"
                                : "Audio"}
                          </p>
                          {mediaOf(kind).map((a) => (
                            <div key={a.id} className="nle-asset">
                              {kind === "video" ? (
                                <Film />
                              ) : kind === "image" ? (
                                <ImageIcon />
                              ) : (
                                <Music />
                              )}
                              <span className="min-w-0 flex-1 truncate text-xs" title={a.file.name}>
                                {a.file.name}
                              </span>
                              {kind !== "image" && (
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {a.duration.toFixed(1)}s
                                </span>
                              )}
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                disabled={busy}
                                aria-label={`Add ${a.file.name} to timeline`}
                                title="Add to timeline"
                                onClick={() =>
                                  kind === "video"
                                    ? edit((p) => ({
                                        ...p,
                                        clips: [...p.clips, newClip(a.id, a.duration)],
                                      }))
                                    : kind === "image"
                                      ? addImage(a.id)
                                      : edit((p) => ({
                                          ...p,
                                          music: {
                                            assetId: a.id,
                                            start: 0,
                                            in: 0,
                                            out: a.duration,
                                            volume: 60,
                                            fadeIn: 1,
                                            fadeOut: 2,
                                          },
                                        }))
                                }
                              >
                                <Plus />
                              </Button>
                            </div>
                          ))}
                        </div>
                      ),
                  )}
                </>
              )}
              {rail === "titles" && (
                <>
                  <Button className="w-full" disabled={busy || !length} onClick={() => addTitle()}>
                    <Plus /> Add title at playhead
                  </Button>
                  <p className="nle-label">Styles</p>
                  {TITLE_PRESETS.map((t) => (
                    <Button
                      key={t.name}
                      variant="outline"
                      className="h-auto w-full justify-start py-3"
                      disabled={busy || !length}
                      onClick={() => addTitle(t.layer)}
                    >
                      <Type />
                      <span className="text-left">
                        <span className="block text-xs">{t.name}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          {t.layer.text}
                        </span>
                      </span>
                    </Button>
                  ))}
                </>
              )}
              {rail === "audio" && (
                <>
                  <label className="nle-drop">
                    <Music className="size-5 text-studio-cyan" />
                    <span className="text-xs font-medium">
                      {project.music ? "Replace background music" : "Add background music"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">MP3, WAV, M4A or OGG</span>
                    <input
                      type="file"
                      accept="audio/*"
                      className="sr-only"
                      disabled={busy}
                      onChange={(e) => {
                        void importFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {project.music && (
                    <Button
                      variant="outline"
                      className="w-full"
                      onClick={() => setSelection({ kind: "music" })}
                    >
                      Edit music mix
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Select a clip to set its own volume, or tap its bar on the Source audio track to
                    mute it.
                  </p>
                </>
              )}
              {rail === "captions" && (
                <>
                  <label className="nle-drop">
                    <Captions className="size-5 text-gold" />
                    <span className="text-xs font-medium">
                      {project.captions ? "Replace caption file" : "Import subtitles"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      SRT, VTT or ASS · burned on export
                    </span>
                    <input
                      type="file"
                      accept=".srt,.vtt,.ass,.ssa,text/plain"
                      className="sr-only"
                      disabled={busy}
                      onChange={(e) => {
                        void importCaptions(e.target.files?.[0] ?? null);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {project.captions && (
                    <>
                      <p className="text-[11px] text-muted-foreground">
                        {project.captions.cues.length} cues from{" "}
                        <span className="font-mono">{project.captions.name}</span> — visible in the
                        preview now, burned into MP4/WebM exports.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-[11px]">
                          Size
                          <input
                            type="range"
                            min={2.5}
                            max={12}
                            step={0.25}
                            value={project.captions.style.fontSize}
                            onChange={(e) => editCaptionStyle({ fontSize: Number(e.target.value) })}
                            className="w-full accent-primary"
                          />
                        </label>
                        <label className="space-y-1 text-[11px]">
                          Height from bottom
                          <input
                            type="range"
                            min={0}
                            max={35}
                            step={0.5}
                            value={project.captions.style.marginV}
                            onChange={(e) => editCaptionStyle({ marginV: Number(e.target.value) })}
                            className="w-full accent-primary"
                          />
                        </label>
                        <label className="space-y-1 text-[11px]">
                          Text color
                          <input
                            type="color"
                            value={project.captions.style.color}
                            onChange={(e) => editCaptionStyle({ color: e.target.value })}
                            className="h-7 w-full rounded border border-border bg-card"
                          />
                        </label>
                        <label className="space-y-1 text-[11px]">
                          Outline color
                          <input
                            type="color"
                            value={project.captions.style.outlineColor}
                            onChange={(e) => editCaptionStyle({ outlineColor: e.target.value })}
                            className="h-7 w-full rounded border border-border bg-card"
                          />
                        </label>
                        <label className="space-y-1 text-[11px]">
                          Outline {project.captions.style.outlineWidth.toFixed(1)}
                          <input
                            type="range"
                            min={0}
                            max={4}
                            step={0.5}
                            value={project.captions.style.outlineWidth}
                            onChange={(e) =>
                              editCaptionStyle({ outlineWidth: Number(e.target.value) })
                            }
                            className="w-full accent-primary"
                          />
                        </label>
                        <label className="flex items-center gap-2 pt-4 text-[11px]">
                          <input
                            type="checkbox"
                            checked={project.captions.style.background}
                            onChange={(e) => editCaptionStyle({ background: e.target.checked })}
                            className="size-3.5 accent-primary"
                          />
                          Box behind text
                        </label>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => edit((p) => ({ ...p, captions: null }))}
                      >
                        <Trash2 /> Remove captions
                      </Button>
                    </>
                  )}
                </>
              )}
              {rail === "looks" && (
                <>
                  {!selectedClip && (
                    <p className="text-xs text-muted-foreground">
                      Select a clip on the timeline to apply a look.
                    </p>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    {colorLooks.map((l) => (
                      <Button
                        key={l.name}
                        variant={activeLook === l.name ? "secondary" : "outline"}
                        disabled={!selectedClip || busy}
                        onClick={() => editClip({ color: { ...l.color } })}
                        className="h-14 text-xs"
                      >
                        {l.name}
                      </Button>
                    ))}
                  </div>
                  {selectedClip && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full"
                      onClick={() => {
                        const color = selectedClip.color;
                        edit((p) => ({
                          ...p,
                          clips: p.clips.map((c) => ({ ...c, color: { ...color } })),
                        }));
                        toast.success("Look applied to every clip.");
                      }}
                    >
                      Apply this look to all clips
                    </Button>
                  )}
                </>
              )}
            </div>
          </aside>

          <section className="nle-viewer" aria-label="Preview">
            <div className="nle-canvas-wrap">
              {project.clips.length ? (
                <div
                  className="relative"
                  style={{
                    aspectRatio: `${dims.width} / ${dims.height}`,
                    maxHeight: "100%",
                    maxWidth: "100%",
                    height: dims.height >= dims.width ? "100%" : undefined,
                    width: dims.height < dims.width ? "100%" : undefined,
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    width={dims.width}
                    height={dims.height}
                    onPointerDown={dragOnCanvas}
                    aria-label="Video preview. Drag titles and images to move them."
                    className="block h-full w-full touch-none bg-ink"
                  />
                  {guides && (
                    <div className="nle-safe-guides" aria-hidden>
                      <span />
                      <i />
                    </div>
                  )}
                </div>
              ) : (
                <label className="nle-empty">
                  <Upload className="size-8 text-primary" />
                  <span className="font-display text-3xl">Start your edit</span>
                  <span className="max-w-xs text-sm text-muted-foreground">
                    Drop video clips here. Add titles, images, music and looks, then export on your
                    device.
                  </span>
                  <span className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
                    Choose media
                  </span>
                  <input
                    type="file"
                    multiple
                    accept="video/*,audio/*,image/*"
                    className="sr-only"
                    onChange={(e) => {
                      void importFiles(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              )}
              <video
                ref={videoRef}
                playsInline
                muted={false}
                preload="auto"
                className="hidden"
                onError={() =>
                  project.clips.length &&
                  setExportError(
                    "A clip cannot be previewed by your browser. Try MP4 with H.264 video.",
                  )
                }
              />
              <audio ref={audioRef} preload="auto" className="hidden" />
            </div>
            <div className="nle-transport">
              <span className="font-mono text-xs tabular-nums text-primary">
                {timecode(time, project.fps)}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Go to start"
                  title="Start (Home)"
                  disabled={!length}
                  onClick={() => seek(0)}
                >
                  <SkipBack />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Previous frame"
                  title="Previous frame (←)"
                  disabled={!length}
                  onClick={() => seek(time - frame)}
                >
                  <StepBack />
                </Button>
                <Button
                  size="icon-lg"
                  className="rounded-full"
                  aria-label={playing ? "Pause" : "Play"}
                  title="Play/Pause (Space)"
                  disabled={!length || busy}
                  onClick={togglePlay}
                >
                  {playing ? <Pause /> : <Play />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Next frame"
                  title="Next frame (→)"
                  disabled={!length}
                  onClick={() => seek(time + frame)}
                >
                  <StepForward />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Go to end"
                  title="End"
                  disabled={!length}
                  onClick={() => seek(length)}
                >
                  <SkipForward />
                </Button>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Split at playhead"
                  title="Split (S)"
                  disabled={!length || busy}
                  onClick={split}
                >
                  <Scissors />
                </Button>
                <Button
                  variant={guides ? "secondary" : "ghost"}
                  size="icon"
                  aria-pressed={guides}
                  aria-label="Safe-zone guides"
                  title="Safe-zone guides"
                  onClick={() => setGuides((g) => !g)}
                >
                  <Grid3x3 />
                </Button>
                <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
                  {timecode(length, project.fps)}
                </span>
              </div>
            </div>
          </section>

          <aside className="nle-panel nle-inspector" aria-label="Inspector">
            <fieldset disabled={busy} className="min-w-0 space-y-4 border-0 p-3">
              {selectedClip ? (
                <>
                  <InspectorTitle
                    icon={<Film />}
                    title="Clip"
                    sub={assetById(selectedClip.assetId)?.file.name}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Num
                      label="Source in (s)"
                      value={selectedClip.in}
                      step={frame}
                      min={0}
                      max={selectedClip.out - frame}
                      onChange={(v) => editClip({ in: v })}
                    />
                    <Num
                      label="Source out (s)"
                      value={selectedClip.out}
                      step={frame}
                      min={selectedClip.in + frame}
                      max={assetById(selectedClip.assetId)?.duration ?? selectedClip.out}
                      onChange={(v) => editClip({ out: v })}
                    />
                  </div>
                  <Select
                    label="Speed"
                    value={String(selectedClip.speed)}
                    options={SPEEDS.map((s) => [String(s), `${s}×`])}
                    onChange={(v) => editClip({ speed: Number(v) })}
                  />
                  <Range
                    label="Clip volume"
                    value={selectedClip.volume}
                    min={0}
                    max={200}
                    step={5}
                    unit="%"
                    onChange={(v) => editClip({ volume: v, muted: v === 0 })}
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => editClip({ rotate: (selectedClip.rotate + 90) % 360 })}
                    >
                      <RotateCw /> {selectedClip.rotate}°
                    </Button>
                    <Button
                      variant={selectedClip.flip ? "secondary" : "outline"}
                      size="sm"
                      aria-pressed={selectedClip.flip}
                      onClick={() => editClip({ flip: !selectedClip.flip })}
                    >
                      <FlipHorizontal /> Mirror
                    </Button>
                    <Button
                      variant={selectedClip.muted ? "secondary" : "outline"}
                      size="sm"
                      aria-pressed={selectedClip.muted}
                      onClick={() => editClip({ muted: !selectedClip.muted })}
                    >
                      {selectedClip.muted ? "Muted" : "Mute"}
                    </Button>
                  </div>
                  <p className="nle-label">Crop (% of picture)</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Range
                      label="Left"
                      value={selectedClip.crop.x}
                      min={0}
                      max={100 - selectedClip.crop.w}
                      step={1}
                      unit="%"
                      onChange={(v) => editClip({ crop: { ...selectedClip.crop, x: v } })}
                    />
                    <Range
                      label="Top"
                      value={selectedClip.crop.y}
                      min={0}
                      max={100 - selectedClip.crop.h}
                      step={1}
                      unit="%"
                      onChange={(v) => editClip({ crop: { ...selectedClip.crop, y: v } })}
                    />
                    <Range
                      label="Width"
                      value={selectedClip.crop.w}
                      min={10}
                      max={100 - selectedClip.crop.x}
                      step={1}
                      unit="%"
                      onChange={(v) => editClip({ crop: { ...selectedClip.crop, w: v } })}
                    />
                    <Range
                      label="Height"
                      value={selectedClip.crop.h}
                      min={10}
                      max={100 - selectedClip.crop.y}
                      step={1}
                      unit="%"
                      onChange={(v) => editClip({ crop: { ...selectedClip.crop, h: v } })}
                    />
                  </div>
                  <p className="nle-label">Color</p>
                  <Range
                    label="Brightness"
                    value={selectedClip.color.brightness}
                    min={50}
                    max={150}
                    step={1}
                    unit="%"
                    onChange={(v) => editClip({ color: { ...selectedClip.color, brightness: v } })}
                  />
                  <Range
                    label="Contrast"
                    value={selectedClip.color.contrast}
                    min={50}
                    max={150}
                    step={1}
                    unit="%"
                    onChange={(v) => editClip({ color: { ...selectedClip.color, contrast: v } })}
                  />
                  <Range
                    label="Saturation"
                    value={selectedClip.color.saturation}
                    min={0}
                    max={200}
                    step={1}
                    unit="%"
                    onChange={(v) =>
                      editClip({
                        color: { ...selectedClip.color, saturation: v, grayscale: v === 0 },
                      })
                    }
                  />
                  <Range
                    label="Warmth (export)"
                    value={selectedClip.color.warmth}
                    min={-50}
                    max={50}
                    step={1}
                    unit=""
                    onChange={(v) => editClip({ color: { ...selectedClip.color, warmth: v } })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" size="sm" onClick={duplicateClip}>
                      <Plus /> Duplicate
                    </Button>
                    <Button variant="outline" size="sm" onClick={removeSelection}>
                      <Trash2 /> Ripple delete
                    </Button>
                  </div>
                </>
              ) : selectedOverlay?.kind === "title" ? (
                <>
                  <InspectorTitle
                    icon={<Type />}
                    title="Title"
                    sub="Drag it on the preview to move it"
                  />
                  <label className="block text-xs">
                    <span className="nle-label">Text</span>
                    <textarea
                      value={selectedOverlay.text}
                      rows={3}
                      onChange={(e) => editOverlay({ text: e.target.value })}
                      className="mt-1 w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                    />
                  </label>
                  <TimedFields
                    layer={selectedOverlay}
                    length={length}
                    frame={frame}
                    onChange={editOverlay}
                  />
                  <Select
                    label="Font"
                    value={selectedOverlay.font}
                    options={FONTS.map((f) => [f.value, f.label])}
                    onChange={(v) => editOverlay({ font: v })}
                  />
                  <Select
                    label="Motion"
                    value={selectedOverlay.motion}
                    options={[
                      ["none", "None"],
                      ["fade", "Fade in and out"],
                      ["rise", "Rise and fade"],
                    ]}
                    onChange={(v) => editOverlay({ motion: v as TitleLayer["motion"] })}
                  />
                  <Range
                    label="Size"
                    value={selectedOverlay.size}
                    min={2}
                    max={20}
                    step={0.5}
                    unit="%"
                    onChange={(v) => editOverlay({ size: v })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Range
                      label="X"
                      value={selectedOverlay.x}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={(v) => editOverlay({ x: v })}
                    />
                    <Range
                      label="Y"
                      value={selectedOverlay.y}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={(v) => editOverlay({ y: v })}
                    />
                  </div>
                  <div className="grid grid-cols-3 items-end gap-2">
                    <label className="text-xs">
                      <span className="nle-label">Colour</span>
                      <input
                        type="color"
                        value={selectedOverlay.color}
                        onChange={(e) => editOverlay({ color: e.target.value })}
                        className="mt-1 h-9 w-full rounded-md border border-input bg-background"
                      />
                    </label>
                    <Button
                      variant={selectedOverlay.outline ? "secondary" : "outline"}
                      size="sm"
                      aria-pressed={selectedOverlay.outline}
                      onClick={() => editOverlay({ outline: !selectedOverlay.outline })}
                    >
                      Outline
                    </Button>
                    <Button
                      variant={selectedOverlay.background ? "secondary" : "outline"}
                      size="sm"
                      aria-pressed={selectedOverlay.background}
                      onClick={() => editOverlay({ background: !selectedOverlay.background })}
                    >
                      Box
                    </Button>
                  </div>
                  <Button variant="outline" size="sm" className="w-full" onClick={removeSelection}>
                    <Trash2 /> Delete title
                  </Button>
                </>
              ) : selectedOverlay?.kind === "image" ? (
                <>
                  <InspectorTitle
                    icon={<ImageIcon />}
                    title="Image layer"
                    sub={assetById(selectedOverlay.assetId)?.file.name}
                  />
                  <TimedFields
                    layer={selectedOverlay}
                    length={length}
                    frame={frame}
                    onChange={editOverlay}
                  />
                  <Range
                    label="Size"
                    value={selectedOverlay.size}
                    min={3}
                    max={100}
                    step={1}
                    unit="%"
                    onChange={(v) => editOverlay({ size: v })}
                  />
                  <Range
                    label="Opacity"
                    value={selectedOverlay.opacity}
                    min={5}
                    max={100}
                    step={5}
                    unit="%"
                    onChange={(v) => editOverlay({ opacity: v })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Range
                      label="X"
                      value={selectedOverlay.x}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={(v) => editOverlay({ x: v })}
                    />
                    <Range
                      label="Y"
                      value={selectedOverlay.y}
                      min={0}
                      max={100}
                      step={1}
                      unit="%"
                      onChange={(v) => editOverlay({ y: v })}
                    />
                  </div>
                  <Button variant="outline" size="sm" className="w-full" onClick={removeSelection}>
                    <Trash2 /> Delete image
                  </Button>
                </>
              ) : selection?.kind === "music" && project.music ? (
                <>
                  <InspectorTitle
                    icon={<Music />}
                    title="Background music"
                    sub={assetById(project.music.assetId)?.file.name}
                  />
                  {(() => {
                    const m = project.music,
                      max = assetById(m.assetId)?.duration ?? m.out;
                    const set = (patch: Partial<typeof m>) =>
                      edit((p) => ({ ...p, music: p.music ? { ...p.music, ...patch } : null }));
                    return (
                      <>
                        <Num
                          label="Starts on timeline (s)"
                          value={m.start}
                          step={0.1}
                          min={0}
                          max={Math.max(0, length - 0.1)}
                          onChange={(v) => set({ start: v })}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <Num
                            label="Song in (s)"
                            value={m.in}
                            step={0.1}
                            min={0}
                            max={m.out - 0.1}
                            onChange={(v) => set({ in: v })}
                          />
                          <Num
                            label="Song out (s)"
                            value={m.out}
                            step={0.1}
                            min={m.in + 0.1}
                            max={max}
                            onChange={(v) => set({ out: v })}
                          />
                        </div>
                        <Range
                          label="Music volume"
                          value={m.volume}
                          min={0}
                          max={100}
                          step={5}
                          unit="%"
                          onChange={(v) => set({ volume: v })}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <Range
                            label="Fade in"
                            value={m.fadeIn}
                            min={0}
                            max={10}
                            step={0.5}
                            unit="s"
                            onChange={(v) => set({ fadeIn: v })}
                          />
                          <Range
                            label="Fade out"
                            value={m.fadeOut}
                            min={0}
                            max={10}
                            step={0.5}
                            unit="s"
                            onChange={(v) => set({ fadeOut: v })}
                          />
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full"
                          onClick={removeSelection}
                        >
                          <Trash2 /> Remove music
                        </Button>
                      </>
                    );
                  })()}
                </>
              ) : (
                <>
                  <InspectorTitle
                    icon={<Film />}
                    title="Project & export"
                    sub={`${dims.width && outputDimensions(project.ratio, firstAsset, settings.height).width} × ${settings.height} · ${project.clips.length} clips`}
                  />
                  <div className="space-y-1.5">
                    <p className="nle-label">Export presets</p>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { label: "YouTube 1080p", ratio: "16:9", height: 1080 },
                        { label: "Shorts / Reels", ratio: "9:16", height: 1080 },
                        { label: "Square post", ratio: "1:1", height: 1080 },
                        { label: "Cinematic 720p", ratio: "21:9", height: 720 },
                      ].map((preset) => (
                        <Button
                          key={preset.label}
                          size="sm"
                          variant={
                            project.ratio === preset.ratio && settings.height === preset.height
                              ? "secondary"
                              : "outline"
                          }
                          disabled={busy}
                          onClick={() => {
                            edit((p) => ({ ...p, ratio: preset.ratio }));
                            setSettings((s) => ({ ...s, height: preset.height }));
                          }}
                          className="h-9 text-[11px]"
                        >
                          {preset.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <Select
                    label="Frame rate"
                    value={String(project.fps)}
                    options={FPS.map((f) => [String(f), `${f} fps`])}
                    onChange={(v) => edit((p) => ({ ...p, fps: Number(v) }))}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Range
                      label="Fade from black"
                      value={project.fadeIn}
                      min={0}
                      max={5}
                      step={0.25}
                      unit="s"
                      onChange={(v) => edit((p) => ({ ...p, fadeIn: v }))}
                    />
                    <Range
                      label="Fade to black"
                      value={project.fadeOut}
                      min={0}
                      max={5}
                      step={0.25}
                      unit="s"
                      onChange={(v) => edit((p) => ({ ...p, fadeOut: v }))}
                    />
                  </div>
                  <Select
                    label="File type"
                    value={settings.format}
                    options={[
                      ["mp4", "MP4 video (H.264)"],
                      ["webm", "WebM video (VP9)"],
                      ["gif", "Animated GIF"],
                    ]}
                    onChange={(v) => setSettings((s) => ({ ...s, format: v as typeof s.format }))}
                  />
                  <Select
                    label="Resolution"
                    value={String(settings.height)}
                    disabled={settings.format === "gif"}
                    options={[
                      ["1080", "1080p"],
                      ["720", "720p"],
                      ["480", "480p"],
                    ]}
                    onChange={(v) => setSettings((s) => ({ ...s, height: Number(v) }))}
                  />
                  <Select
                    label="Quality"
                    value={String(settings.crf)}
                    disabled={settings.format === "gif"}
                    options={[
                      ["18", "High"],
                      ["22", "Balanced"],
                      ["28", "Small file"],
                    ]}
                    onChange={(v) => setSettings((s) => ({ ...s, crf: Number(v) }))}
                  />
                  <div className="rounded-md border border-border p-3 text-[11px] text-muted-foreground">
                    <p className="mb-1 font-medium text-foreground">Shortcuts</p>Space play · S
                    split · Delete remove · ←/→ frame · Shift+←/→ second · Ctrl+Z undo
                  </div>
                </>
              )}
              {(selectedClip || selectedOverlay || selection?.kind === "music") && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() => setSelection(null)}
                >
                  Show project & export settings
                </Button>
              )}
            </fieldset>
          </aside>
        </div>

        {(busy || exportError || output) && (
          <section className="nle-panel space-y-3 p-4" aria-live="polite">
            {busy && (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin text-primary" />
                    {stage}
                  </span>
                  <span className="font-mono">{progress}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-[width]"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </>
            )}
            {exportError && (
              <p
                role="alert"
                className="break-words rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              >
                {exportError}
              </p>
            )}
            {output && (
              <div className="grid gap-3 md:grid-cols-[minmax(0,22rem)_1fr] md:items-center">
                {output.format === "gif" ? (
                  <img
                    src={output.url}
                    alt="Exported animation"
                    className="w-full rounded-md bg-ink"
                  />
                ) : (
                  <video src={output.url} controls className="w-full rounded-md bg-ink" />
                )}
                <div className="space-y-2">
                  <p className="font-display text-2xl">Your export is ready</p>
                  <p className="text-xs text-muted-foreground">
                    {(output.size / 1024 / 1024).toFixed(1)} MB · {output.format.toUpperCase()}
                  </p>
                  <Button asChild>
                    <a
                      href={output.url}
                      download={`${project.name.trim() || "edit"}.${output.format}`}
                    >
                      <Download /> Download
                    </a>
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        <EditorTimeline
          project={project}
          assets={assets}
          time={time}
          length={length}
          selection={selection}
          select={setSelection}
          edit={edit}
          seek={seek}
          split={split}
          remove={removeSelection}
          disabled={busy}
        />
      </div>

      <FeatureGuideDialog id="editor" open={guideOpen} onOpenChange={setGuideOpen} />
    </AppShell>
  );
}

function InspectorTitle({
  icon,
  title,
  sub,
}: {
  icon: React.ReactNode;
  title: string;
  sub?: string;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-border pb-3 [&_svg]:size-4 [&_svg]:text-primary">
      {icon}
      <div className="min-w-0">
        <p className="text-sm font-semibold">{title}</p>
        {sub && <p className="truncate text-[11px] text-muted-foreground">{sub}</p>}
      </div>
    </div>
  );
}
function TimedFields({
  layer,
  length,
  frame,
  onChange,
}: {
  layer: Overlay;
  length: number;
  frame: number;
  onChange: (p: Partial<Overlay>) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Num
        label="Appears (s)"
        value={layer.start}
        step={frame}
        min={0}
        max={layer.end - frame}
        onChange={(v) => onChange({ start: v })}
      />
      <Num
        label="Disappears (s)"
        value={layer.end}
        step={frame}
        min={layer.start + frame}
        max={length}
        onChange={(v) => onChange({ end: v })}
      />
    </div>
  );
}
function Range({
  label,
  value,
  onChange,
  min,
  max,
  step,
  unit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  unit: string;
}) {
  return (
    <label className="block text-xs">
      <span className="mb-1 flex justify-between text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono tabular-nums">
          {Math.round(value * 100) / 100}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={Math.max(min, max)}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-primary"
      />
    </label>
  );
}
function Num({
  label,
  value,
  onChange,
  min,
  max,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
}) {
  return (
    <label className="block text-xs">
      <span className="nle-label">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Math.round(value * 1000) / 1000}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
        className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 font-mono text-sm"
      />
    </label>
  );
}
function Select({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: (readonly [string, string])[] | string[][];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="block text-xs">
      <span className="nle-label">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
