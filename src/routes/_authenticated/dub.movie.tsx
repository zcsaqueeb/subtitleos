import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Gauge,
  Languages,
  Loader2,
  Maximize,
  Mic,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  Users,
  AudioLines,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { StudioToolbar } from "@/components/dubbing/studio-toolbar";
import { DialogueReader } from "@/components/dubbing/dialogue-reader";
import {
  RecordingPanel,
  type RecState,
  type RecordingMode,
  type TakeRow,
} from "@/components/dubbing/recording-panel";
import { CharacterManager } from "@/components/dubbing/character-manager";
import { AiVoicePanel } from "@/components/dubbing/ai-voice-panel";
import { MultitrackTimeline } from "@/components/dubbing/multitrack-timeline";
import { MixerPanel } from "@/components/dubbing/mixer-panel";
import { ExportDialog, downloadProjectSrt } from "@/components/dubbing/export-dialog";
import { ShortcutsDialog } from "@/components/dubbing/shortcuts-dialog";
import { MovieDubGuideDialog } from "@/components/dubbing/studio-guide";
import { DubStudioEngine } from "@/lib/dub-studio-engine";
import {
  clipEnd,
  createCharacter,
  createHistory,
  createStudioProject,
  dialogueAt,
  dialogueWindowMs,
  findCharacter,
  formatClock,
  formatTimecode,
  nextDialogue,
  pushHistory,
  redoProject,
  trackForCharacter,
  undoProject,
  type StudioCharacter,
  type StudioClip,
  type StudioDialogue,
  type StudioHistory,
  type StudioMixerSettings,
  type StudioProject,
  type StudioProjectMeta,
  type StudioTake,
  type StudioTrack,
  type StudioVoiceFx,
  type StudioExportSettings,
} from "@/lib/dub-studio-model";
import {
  getStudioMedia,
  getStudioVideo,
  listStudioProjects,
  loadStudioProject,
  putStudioMedia,
  saveStudioProject,
  saveStudioVideo,
} from "@/lib/dub-studio-store";
import { computePeaks, decodeBlob, speechOnsetMs } from "@/lib/dub-studio-audio";
import { parseScriptContent, mergeScriptIntoProject } from "@/lib/dub-studio-script";
import { measureAudioMs } from "@/lib/audio-measure";
import { chunkMediaFile, shiftSrt } from "@/lib/audio-chunk";
import { deviceTranscribeBlob, isDeviceTranscriptionProvider } from "@/lib/device-transcribe";
import { detectFps } from "@/lib/lip-align";
import { useTranscriptionConfig } from "@/components/transcription-settings";
import { useProviderConfig } from "@/components/provider-settings";
import { labelSpeakersInSrt } from "@/lib/dub-projects.functions";
import { translateCuesChunk } from "@/lib/translate-stream.functions";
import { transcribeAudio } from "@/lib/transcribe.functions";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/dub/movie")({
  component: MovieDubStudioPage,
  head: () => ({
    meta: [
      { title: "Movie Dubbing Studio — record your own dub live | SubtitleOS" },
      {
        name: "description",
        content:
          "Professional in-browser ADR studio: import a movie, read the live dialogue teleprompter, record every character with your own voice, edit the multitrack timeline and export the dubbed movie.",
      },
      { property: "og:title", content: "Movie Dubbing Studio — SubtitleOS" },
      {
        property: "og:description",
        content:
          "Read live dialogue, record your voice over the movie, mix and export — all in the browser.",
      },
    ],
  }),
});

const MAX_VIDEO_BYTES = 3 * 1024 * 1024 * 1024;

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => {
      const s = String(r.result);
      const c = s.indexOf(",");
      resolve(c >= 0 ? s.slice(c + 1) : s);
    };
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsDataURL(b);
  });
}

type LeftTab = "recording" | "characters" | "takes" | "voices";
type RightTab = "mixer" | "clip";

function MovieDubStudioPage() {
  // ------------------------------------------------------------------
  // Core project state
  // ------------------------------------------------------------------
  const [project, setProject] = useState<StudioProject>(() => createStudioProject());
  const projectRef = useRef(project);
  projectRef.current = project;
  const historyRef = useRef<StudioHistory>(createHistory());
  const [historyTick, setHistoryTick] = useState(0);
  const [projects, setProjects] = useState<StudioProjectMeta[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveTimer = useRef<number | null>(null);
  const videoFileRef = useRef<Blob | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const videoUrlRef = useRef<string | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<DubStudioEngine | null>(null);
  const buffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const peaksRef = useRef<Map<string, Float32Array>>(new Map());
  const [mediaTick, setMediaTick] = useState(0); // bumps when buffers/peaks/urls change
  const urlsRef = useRef<Map<string, string>>(new Map());
  const videoMetaTimer = useRef<number | null>(null);

  // Selection
  const [selectedDialogueId, setSelectedDialogueId] = useState<string | null>(null);
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);

  // UI panels
  const [leftTab, setLeftTab] = useState<LeftTab>("recording");
  const [rightTab, setRightTab] = useState<RightTab>("mixer");
  const [recMode, setRecMode] = useState<RecordingMode>("dialogue");
  const [followPlayhead, setFollowPlayhead] = useState(true);
  const [loopDialogue, setLoopDialogue] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Playback clock (throttled re-render)
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const rafRef = useRef<number | null>(null);
  const lastClockUpdate = useRef(0);

  // Recording runtime
  const [recState, setRecState] = useState<RecState>("idle");
  const [micLevel, setMicLevel] = useState(0);
  const [recElapsedMs, setRecElapsedMs] = useState(0);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [fx, setFx] = useState<StudioVoiceFx>("natural");
  const [monitor, setMonitor] = useState(false);
  const [cleanMic, setCleanMic] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [micDenied, setMicDenied] = useState(false);
  const recWatchRef = useRef<number | null>(null);
  const recStartMsRef = useRef(0);
  const recDialogueRef = useRef<StudioDialogue | null>(null);
  const loopPassRef = useRef(0);
  const cancelRequestedRef = useRef(false);
  const countdownTimers = useRef<number[]>([]);
  const stoppingRef = useRef(false);
  const lastImportRef = useRef("");

  // AI helpers
  const [sttConfig] = useTranscriptionConfig();
  const [providerConfig] = useProviderConfig();
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeNote, setTranscribeNote] = useState("");
  const [translating, setTranslating] = useState(false);
  const [alignBusy, setAlignBusy] = useState(false);

  // Dialogs
  const [exportOpen, setExportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [scriptDraft, setScriptDraft] = useState("");
  const [translateOpen, setTranslateOpen] = useState(false);
  const [translateLang, setTranslateLang] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  // Show the built-in “How to use” guide on first visit (per device).
  useEffect(() => {
    try {
      if (!localStorage.getItem("subtitleos.dub-studio.guide-v1")) {
        localStorage.setItem("subtitleos.dub-studio.guide-v1", "1");
        setGuideOpen(true);
      }
    } catch {
      /* private mode — skip the first-run guide */
    }
  }, []);

  // Responsive: only ONE workspace variant may mount (shared media elements).
  // 1024px (not 768px): below laptop width the 3-panel workspace gets
  // genuinely cramped (tabs clip, mixer squeezes) — tablets get the stacked
  // workspace, which is designed to flow.
  const [isDesktop, setIsDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const transcribeAudioFn = useServerFn(transcribeAudio);
  const labelSpeakersFn = useServerFn(labelSpeakersInSrt);
  const translateChunkFn = useServerFn(translateCuesChunk);

  // ------------------------------------------------------------------
  // Mutation helpers (undo/redo aware)
  // ------------------------------------------------------------------
  const bumpHistoryUi = () => setHistoryTick((t) => t + 1);

  const mutate = useCallback(
    (updater: (p: StudioProject) => StudioProject, opts?: { history?: boolean }) => {
      setProject((prev) => {
        if (opts?.history !== false) {
          historyRef.current = pushHistory(historyRef.current, prev);
        }
        return updater(prev);
      });
      bumpHistoryUi();
    },
    [],
  );

  const commitHistory = useCallback(() => {
    historyRef.current = pushHistory(historyRef.current, projectRef.current);
    bumpHistoryUi();
  }, []);

  const doUndo = useCallback(() => {
    const res = undoProject(historyRef.current, projectRef.current);
    if (!res) return;
    historyRef.current = res.history;
    setProject(res.project);
    bumpHistoryUi();
  }, []);

  const doRedo = useCallback(() => {
    const res = redoProject(historyRef.current, projectRef.current);
    if (!res) return;
    historyRef.current = res.history;
    setProject(res.project);
    bumpHistoryUi();
  }, []);

  // ------------------------------------------------------------------
  // Autosave (debounced) — never stores media in localStorage.
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!loaded) return;
    setDirty(true);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      setSaving(true);
      try {
        await saveStudioProject(projectRef.current);
        setDirty(false);
      } catch (err) {
        console.warn("studio autosave failed", err);
      } finally {
        setSaving(false);
      }
    }, 900);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [project, loaded]);

  const saveNow = useCallback(async () => {
    setSaving(true);
    try {
      await saveStudioProject(projectRef.current);
      setDirty(false);
      toast.success("Project saved on this device.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the project.");
    } finally {
      setSaving(false);
    }
  }, []);

  const refreshProjectList = useCallback(async () => {
    try {
      setProjects(await listStudioProjects());
    } catch {
      /* storage unavailable */
    }
  }, []);

  // ------------------------------------------------------------------
  // Media helpers: object URLs, buffers, peaks
  // ------------------------------------------------------------------
  const ensureTakeUrl = useCallback((key: string): string | null => {
    const existing = urlsRef.current.get(key);
    if (existing) return existing;
    void (async () => {
      try {
        const record = await getStudioMedia(key);
        if (record) {
          const url = URL.createObjectURL(record.blob);
          urlsRef.current.set(key, url);
          setMediaTick((t) => t + 1);
        }
      } catch {
        /* ignore */
      }
    })();
    return null;
  }, []);

  const ensureBuffer = useCallback(async (key: string): Promise<AudioBuffer | null> => {
    const cached = buffersRef.current.get(key);
    if (cached) return cached;
    try {
      const record = await getStudioMedia(key);
      if (!record) return null;
      const buffer = await decodeBlob(record.blob);
      buffersRef.current.set(key, buffer);
      peaksRef.current.set(key, computePeaks(buffer));
      setMediaTick((t) => t + 1);
      engineRef.current?.updateProject(engineClips(projectRef.current), buffersRef.current);
      return buffer;
    } catch {
      return null;
    }
  }, []);

  const decodeIntoCache = useCallback(async (key: string, blob: Blob) => {
    try {
      const buffer = await decodeBlob(blob);
      buffersRef.current.set(key, buffer);
      peaksRef.current.set(key, computePeaks(buffer));
      setMediaTick((t) => t + 1);
      engineRef.current?.updateProject(engineClips(projectRef.current), buffersRef.current);
    } catch (err) {
      console.warn("decode failed", key, err);
    }
  }, []);

  // Keep object URLs for every take ready for the takes list / previews.
  // (Idempotent — ensureTakeUrl early-returns for cached keys.)
  useEffect(() => {
    for (const take of project.takes) ensureTakeUrl(take.mediaKey);
  }, [project.takes, ensureTakeUrl]);

  /** Load a project (from the picker or initial mount). */
  const openProject = useCallback(
    async (id: string) => {
      setLoadError(null);
      try {
        const p = await loadStudioProject(id);
        if (!p) {
          toast.error("That project could not be found.");
          return;
        }
        historyRef.current = createHistory();
        setProject(p);
        setSelectedDialogueId(null);
        setSelectedCharacterId(null);
        setSelectedClipId(null);
        setVideoUrl(null);
        videoFileRef.current = null;
        if (videoElRef.current) videoElRef.current.pause();
        if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = null;
        // Restore the movie blob.
        if (p.videoKey) {
          const record = await getStudioVideo(p.id);
          if (record) {
            videoFileRef.current = record.blob;
            const url = URL.createObjectURL(record.blob);
            videoUrlRef.current = url;
            setVideoUrl(url);
          } else {
            toast(
              "This project's movie file is no longer in storage — import it again to keep working.",
              { duration: 6000 },
            );
          }
        }
        // Decode take buffers for live preview + waveforms.
        const keys = new Set<string>();
        for (const take of p.takes) keys.add(take.mediaKey);
        for (const asset of p.assets) keys.add(asset.mediaKey);
        for (const key of keys) void ensureBuffer(key);
        for (const take of p.takes) ensureTakeUrl(take.mediaKey);
        lastImportRef.current = "";
        setLoaded(true);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Could not open the project.");
      }
    },
    [ensureBuffer, ensureTakeUrl],
  );

  // Initial mount: open the most recent project or start fresh (runs once).
  const bootstrappedRef = useRef(false);
  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    void (async () => {
      try {
        const metas = await listStudioProjects();
        setProjects(metas);
        if (metas.length) {
          await openProject(metas[0].id);
          return;
        }
      } catch {
        /* storage unavailable */
      }
      setLoaded(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------------
  // Engine lifecycle + sync
  // ------------------------------------------------------------------
  function engineClips(p: StudioProject) {
    return p.clips
      .filter((c) => !c.muted)
      .map((c) => {
        const take = p.takes.find((t) => t.id === c.sourceId);
        return take
          ? ({ kind: "take", clip: c, fx: take.fx } as const)
          : ({ kind: "asset", clip: c } as const);
      });
  }

  useEffect(() => {
    const engine = new DubStudioEngine();
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Attach the video element when the source changes.
  useEffect(() => {
    if (!videoUrl || !videoElRef.current) return;
    engineRef.current?.attachVideo(videoElRef.current, project.exportSettings.originalVolume);
    return () => {
      engineRef.current?.attachVideo(null, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl]);

  // Push project changes into the engine.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setMixer(project.mixer);
    engine.setOriginalVolume(project.exportSettings.originalVolume);
    const soloActive = project.tracks.some((t) => t.solo);
    engine.syncTracks(project.tracks, (trackId) => {
      const track = project.tracks.find((t) => t.id === trackId);
      if (!track) return false;
      return soloActive ? track.solo : !track.muted;
    });
    engine.updateProject(engineClips(project), buffersRef.current);
  }, [project]);

  // ------------------------------------------------------------------
  // Playback clock loop (rAF while playing, throttled state updates)
  // ------------------------------------------------------------------
  useEffect(() => {
    const tick = () => {
      const v = videoElRef.current;
      if (v) {
        const now = performance.now();
        if (now - lastClockUpdate.current > 60) {
          lastClockUpdate.current = now;
          setCurrentTimeMs(Math.round(v.currentTime * 1000));
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    if (playing) {
      rafRef.current = requestAnimationFrame(tick);
    }
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing]);

  // Playback rate sync (`playing` itself is driven by the <video> React
  // onPlay/onPause props — robust across workspace variant swaps).
  useEffect(() => {
    if (videoElRef.current) videoElRef.current.playbackRate = playbackRate;
  }, [playbackRate, videoUrl]);

  const seekTo = useCallback((ms: number) => {
    const v = videoElRef.current;
    if (!v || !v.duration || Number.isNaN(v.duration)) return;
    const clamped = Math.max(0, Math.min(v.duration * 1000 - 20, ms));
    v.currentTime = clamped / 1000;
    setCurrentTimeMs(Math.round(clamped));
  }, []);

  /** Wake the WebAudio graph. The movie's audio is routed through a
   *  MediaElementAudioSourceNode — if the context is suspended, Chromium
   *  stalls the video at 0:00 (the element waits for the audio graph to
   *  pull). Always resume before (re)starting playback. */
  const wakeAudioGraph = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const ctx = engine.ensureContext();
      if (ctx.state === "suspended") await ctx.resume();
    } catch {
      /* best-effort — the element's own audio path still works */
    }
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoElRef.current;
    if (!v) return;
    if (v.paused) {
      void wakeAudioGraph().then(() =>
        v.play().catch(() => toast.error("Playback failed — try another format.")),
      );
      // Stall watchdog: if the element failed to advance (suspended audio
      // graph racing the gesture, decode hiccup), retry once.
      window.setTimeout(() => {
        if (!v.paused && v.currentTime < 0.04 && !v.ended) {
          void wakeAudioGraph().then(() => v.play().catch(() => undefined));
        }
      }, 450);
    } else {
      v.pause();
    }
  }, [wakeAudioGraph]);

  const stepFrames = useCallback(
    (frames: number) => {
      const v = videoElRef.current;
      if (!v) return;
      v.pause();
      const frame = 1000 / Math.max(1, project.fps || 25);
      seekTo(Math.round(v.currentTime * 1000) + frames * frame);
    },
    [project.fps, seekTo],
  );

  // On play: sync the playing flag, detect fps once, capture video metrics.
  const fpsDetectedRef = useRef(false);
  const onVideoPlay = useCallback(() => {
    setPlaying(true);
    const v = videoElRef.current;
    if (!v || fpsDetectedRef.current) return;
    fpsDetectedRef.current = true;
    void (async () => {
      try {
        const detected = await detectFps(v);
        if (detected && Math.abs(detected - (projectRef.current.fps || 0)) > 0.5) {
          mutate((p) => ({ ...p, fps: detected }));
          toast(`Detected ${detected} fps — frame snapping updated.`, { duration: 3500 });
        }
      } catch {
        /* keep default fps */
      }
    })();
    // Video height for the export options.
    if (v.videoHeight && v.videoHeight !== projectRef.current.videoHeight) {
      mutate((p) => ({ ...p, videoHeight: v.videoHeight }));
    }
    if (v.duration && Math.abs(v.duration * 1000 - projectRef.current.videoDurationMs) > 500) {
      mutate((p) => ({ ...p, videoDurationMs: Math.round(v.duration * 1000) }));
    }
  }, [mutate]);

  // Cleanup any pending countdown timers on unmount.
  useEffect(() => {
    return () => {
      countdownTimers.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // ------------------------------------------------------------------
  // Derived
  // ------------------------------------------------------------------
  const sortedDialogues = useMemo(
    () => [...project.dialogues].sort((a, b) => a.startMs - b.startMs),
    [project.dialogues],
  );
  const activeDialogue = useMemo(
    () => dialogueAt(project.dialogues, currentTimeMs),
    [project.dialogues, currentTimeMs],
  );
  const armedDialogue = useMemo(() => {
    if (selectedDialogueId) {
      return project.dialogues.find((d) => d.id === selectedDialogueId) ?? null;
    }
    return activeDialogue ?? nextDialogue(project.dialogues, currentTimeMs, 1);
  }, [selectedDialogueId, activeDialogue, project.dialogues, currentTimeMs]);
  const armedCharacter = armedDialogue
    ? findCharacter(project, armedDialogue.characterId)
    : findCharacter(project, selectedCharacterId);
  const selectedClip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedClipTake = selectedClip
    ? (project.takes.find((t) => t.id === selectedClip.sourceId) ?? null)
    : null;
  const selectedTrack = project.tracks.find((t) => t.id === selectedTrackId) ?? null;
  const recordingBusy = recState !== "idle";
  const mediaDurationMs = useMemo(
    () =>
      Math.max(
        project.videoDurationMs,
        project.dialogues.at(-1)?.endMs ?? 0,
        ...project.clips.map(clipEnd),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.videoDurationMs, project.dialogues, project.clips, mediaTick],
  );
  // The ruler keeps a 1-minute floor so an empty project is still drawable,
  // while the transport readout reports the real media length.
  const durationMs = Math.max(mediaDurationMs, 60000);

  const takeRows: TakeRow[] = useMemo(() => {
    return project.takes
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((take) => ({
        take,
        character: findCharacter(project, take.characterId),
        dialogue: take.dialogueId
          ? (project.dialogues.find((d) => d.id === take.dialogueId) ?? null)
          : null,
        isActive: take.dialogueId
          ? project.dialogues.find((d) => d.id === take.dialogueId)?.selectedTakeId === take.id
          : false,
      }));
  }, [project]);

  const charactersWithTracks = useMemo(
    () => new Set(project.tracks.filter((t) => t.characterId).map((t) => t.characterId!)),
    [project.tracks],
  );
  const dialogueCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of project.dialogues) {
      if (d.characterId) counts[d.characterId] = (counts[d.characterId] ?? 0) + 1;
    }
    return counts;
  }, [project.dialogues]);

  // ------------------------------------------------------------------
  // Movie import
  // ------------------------------------------------------------------
  const importVideo = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("video/")) {
        toast.error("Pick a video file (MP4, WebM, MOV…).");
        return;
      }
      if (file.size > MAX_VIDEO_BYTES) {
        toast.error("That file is over the 3 GB browser limit.");
        return;
      }
      try {
        toast.info("Storing the movie on this device…");
        await saveStudioVideo(projectRef.current.id, file, file.name);
        const url = URL.createObjectURL(file);
        videoFileRef.current = file;
        fpsDetectedRef.current = false;
        if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
        videoUrlRef.current = url;
        setVideoUrl(url);
        buffersRef.current.clear();
        peaksRef.current.clear();
        urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
        urlsRef.current.clear();
        // A new movie invalidates old timings.
        mutate((p) => ({
          ...p,
          videoKey: `video:${p.id}`,
          videoName: file.name,
          videoMime: file.type,
          videoDurationMs: 0,
          videoHeight: 0,
          dialogues: [],
          takes: [],
          clips: [],
        }));
        setLoaded(true);
        toast.success(`“${file.name}” is ready — import a script or start recording.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not store the movie.");
      }
    },
    [mutate],
  );

  // Fill duration/height once metadata arrives.
  useEffect(() => {
    if (!videoUrl) return;
    const v = videoElRef.current;
    if (!v) return;
    const onMeta = () => {
      if (videoMetaTimer.current) window.clearTimeout(videoMetaTimer.current);
      videoMetaTimer.current = window.setTimeout(() => {
        mutate((p) => ({
          ...p,
          videoDurationMs: Math.round((v.duration || 0) * 1000),
          videoHeight: v.videoHeight || 0,
          exportSettings: {
            ...p.exportSettings,
            // Never export above the source resolution (480p floor).
            height: v.videoHeight
              ? (Math.min(p.exportSettings.height, Math.max(480, v.videoHeight)) as
                  480 | 720 | 1080 | 1440 | 2160)
              : p.exportSettings.height,
          },
        }));
      }, 120);
    };
    if (v.readyState >= 1) onMeta();
    else v.addEventListener("loadedmetadata", onMeta, { once: true });
    return () => {
      v.removeEventListener("loadedmetadata", onMeta);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl]);

  // ------------------------------------------------------------------
  // Script import (SRT/VTT/ASS/plain) + paste + auto-transcribe + translate
  // ------------------------------------------------------------------
  const importScriptText = useCallback(
    (text: string, label: string) => {
      const parsed = parseScriptContent(text);
      if (!parsed.cues.length) {
        toast.error(`No dialogue found in ${label}.`);
        return;
      }
      // Guard against accidental double imports: identical consecutive
      // imports, and timed scripts already present verbatim in this project,
      // never duplicate lines or characters.
      const signature = parsed.cues.map((c) => `${c.startMs}:${c.text}`).join("\n");
      const existingSignature = projectRef.current.dialogues
        .map((d) => `${d.startMs}:${d.text}`)
        .join("\n");
      if (
        signature === lastImportRef.current ||
        (parsed.timed && signature === existingSignature)
      ) {
        lastImportRef.current = signature;
        toast.message("This script is already imported — nothing was duplicated.");
        setLeftTab("recording");
        return;
      }
      lastImportRef.current = signature;
      mutate((p) => {
        const res = mergeScriptIntoProject(p, parsed);
        return {
          ...p,
          dialogues: [...p.dialogues, ...res.dialogues],
          characters: mergeCharacters(p.characters, res.charactersAdded),
        };
      });
      toast.success(
        `Imported ${parsed.cues.length} dialogue lines${parsed.timed ? " with timestamps" : " (virtual timing — drag to re-time)"}.`,
      );
      setLeftTab("recording");
    },
    [mutate],
  );

  function mergeCharacters(
    current: StudioCharacter[],
    added: StudioCharacter[],
  ): StudioCharacter[] {
    return [...current, ...added];
  }

  const importSubtitlesFile = useCallback(
    async (file: File) => {
      const text = await file.text();
      importScriptText(text, file.name);
    },
    [importScriptText],
  );

  const autoTranscribe = useCallback(async () => {
    const file = videoFileRef.current;
    if (!file) {
      toast.error("Import the movie first.");
      return;
    }
    if (!(file instanceof File)) {
      toast.error("Re-import the movie file to transcribe it (restored projects keep audio only).");
      return;
    }
    setTranscribing(true);
    setTranscribeNote("Decoding audio…");
    try {
      const { chunks, durationSec } = await chunkMediaFile(file, {
        chunkSeconds: 300,
        onProgress: (m) => setTranscribeNote(m),
      });
      let srt = "";
      if (isDeviceTranscriptionProvider(sttConfig.providerId) || !sttConfig.apiKey) {
        // Fully on-device Whisper — no key needed.
        let done = 0;
        for (const chunk of chunks) {
          setTranscribeNote(`Transcribing chunk ${done + 1}/${chunks.length} on-device…`);
          const result = await deviceTranscribeBlob(chunk.blob, {
            onProgress: (pct, label) =>
              setTranscribeNote(`Chunk ${done + 1}/${chunks.length}: ${label} (${pct}%)`),
          });
          const shifted = shiftSrt(
            result.srt,
            chunk.startSec,
            done * 1000 + 1,
            chunk.endSec - chunk.startSec + 1,
          );
          srt += (srt ? "\n\n" : "") + shifted.srt;
          done++;
        }
        void durationSec;
      } else {
        let done = 0;
        for (const chunk of chunks) {
          setTranscribeNote(`Uploading chunk ${done + 1}/${chunks.length}…`);
          const b64 = await blobToBase64(chunk.blob);
          const res = await transcribeAudioFn({
            data: {
              fileName: `${file.name}.chunk${done}.wav`,
              mime: "audio/wav",
              base64: b64,
              durationSec: chunk.endSec - chunk.startSec,
              providerId: sttConfig.providerId,
              apiKey: sttConfig.apiKey,
              url: sttConfig.url,
              model: sttConfig.model,
              fileId: project.id,
              chunkIndex: done,
            },
          });
          const shifted = shiftSrt(
            res.srt,
            chunk.startSec,
            done * 1000 + 1,
            chunk.endSec - chunk.startSec + 1,
          );
          srt += (srt ? "\n\n" : "") + shifted.srt;
          done++;
        }
      }
      if (!srt.trim()) throw new Error("Transcription produced no text.");
      // Optional AI speaker labeling (uses the translation LLM if configured).
      let labeledScript = srt;
      try {
        setTranscribeNote("Detecting speakers…");
        const res = await labelSpeakersFn({
          data: {
            srt,
            providerId: providerConfig.providerId,
            apiKey: providerConfig.apiKey,
            url: providerConfig.url,
            model: providerConfig.model,
          },
        });
        if (res?.script) labeledScript = res.script;
      } catch {
        /* no LLM key — keep unlabeled SRT */
      }
      importScriptText(labeledScript, "transcription");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transcription failed.");
    } finally {
      setTranscribing(false);
      setTranscribeNote("");
    }
  }, [sttConfig, providerConfig, project.id, importScriptText, transcribeAudioFn, labelSpeakersFn]);

  const runTranslation = useCallback(async () => {
    const target = translateLang.trim().slice(0, 10).toLowerCase();
    if (target.length < 2) {
      toast.error("Enter a target language (e.g. hindi, es, de).");
      return;
    }
    const dialogues = sortedDialogues.filter((d) => d.text.trim());
    if (!dialogues.length) return;
    setTranslating(true);
    try {
      mutate((p) => ({ ...p, targetLanguage: target }));
      const batchSize = 20;
      const translations: string[] = new Array(dialogues.length).fill("");
      for (let i = 0; i < dialogues.length; i += batchSize) {
        const batch = dialogues.slice(i, i + batchSize);
        const res = await translateChunkFn({
          data: {
            sourceLang: "auto",
            targetLang: target,
            cues: batch.map((d) => d.text),
            providerId: providerConfig.providerId,
            apiKey: providerConfig.apiKey,
            url: providerConfig.url,
            model: providerConfig.model,
            region: providerConfig.region,
            apiVersion: providerConfig.apiVersion,
            folderId: providerConfig.folderId,
            stylePreset: "dub",
          },
        });
        res.translations.forEach((t, j) => {
          translations[i + j] = t ?? "";
        });
      }
      const byId = new Map(dialogues.map((d, i) => [d.id, translations[i] ?? ""]));
      mutate((p) => ({
        ...p,
        dialogues: p.dialogues.map((d) =>
          byId.has(d.id) ? { ...d, translated: byId.get(d.id) ?? d.translated } : d,
        ),
      }));
      toast.success(`Translated ${dialogues.length} lines to “${target}”.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Translation failed.");
    } finally {
      setTranslating(false);
      setTranslateOpen(false);
    }
  }, [sortedDialogues, translateLang, providerConfig, mutate, translateChunkFn]);

  // ------------------------------------------------------------------
  // Take management
  // ------------------------------------------------------------------
  const addTake = useCallback(
    async (
      result: { blob: Blob; mime: string; durationMs: number },
      meta: {
        dialogue: StudioDialogue | null;
        character: StudioCharacter | null;
        startMs: number;
        label: string;
      },
    ) => {
      const takeId = `take_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const mediaKey = `take:${takeId}`;
      await putStudioMedia(mediaKey, result.blob, result.mime, meta.label);
      const p = projectRef.current;
      const track = trackForCharacter(p, meta.character?.id ?? null);
      const take: StudioTake = {
        id: takeId,
        dialogueId: meta.dialogue?.id ?? null,
        characterId: meta.character?.id ?? null,
        mediaKey,
        mime: result.mime,
        durationMs: result.durationMs,
        label: meta.label,
        fx,
        createdAt: Date.now(),
        startMs: meta.startMs,
        offsetMs: 0,
        gain: 1,
      };
      const clip: StudioClip = {
        id: `clip_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        trackId: track?.id ?? "trk_dialogue",
        sourceKind: "take",
        sourceId: take.id,
        name: meta.label,
        startMs: meta.startMs,
        durationMs: result.durationMs,
        trimInMs: 0,
        gain: 1,
        fadeInMs: 0,
        fadeOutMs: 0,
        muted: false,
      };
      mutate((prev) => ({
        ...prev,
        takes: [...prev.takes, take],
        clips: [...prev.clips, clip],
        dialogues: meta.dialogue
          ? prev.dialogues.map((d) =>
              d.id === meta.dialogue!.id ? { ...d, selectedTakeId: take.id } : d,
            )
          : prev.dialogues,
      }));
      ensureTakeUrl(mediaKey);
      void decodeIntoCache(mediaKey, result.blob);
      return take;
    },
    [mutate, fx, ensureTakeUrl, decodeIntoCache],
  );

  const stopWatch = useCallback(() => {
    if (recWatchRef.current) cancelAnimationFrame(recWatchRef.current);
    recWatchRef.current = null;
  }, []);

  const finishRecording = useCallback(
    async (autoAdvanceNext: boolean) => {
      if (stoppingRef.current) return;
      stoppingRef.current = true;
      stopWatch();
      setRecState("idle");
      setCountdownSec(null);
      setMicLevel(0);
      try {
        const engine = engineRef.current;
        const video = videoElRef.current;
        video?.pause();
        const result = engine ? await engine.stopRecording() : null;
        const dialogue = recDialogueRef.current;
        const startMs = recStartMsRef.current;
        const elapsed = Math.max(0, Math.round(video ? video.currentTime * 1000 - startMs : 0));
        if (result && result.durationMs > 150) {
          const character = dialogue
            ? findCharacter(projectRef.current, dialogue.characterId)
            : findCharacter(projectRef.current, selectedCharacterId);
          const pass = loopPassRef.current;
          const label = dialogue
            ? `${character?.name ?? "Line"} · ${formatClock(dialogue.startMs)}${pass ? ` (pass ${pass + 1})` : ""}`
            : `Take · ${formatClock(startMs)}`;
          const take = await addTake(result, { dialogue, character, startMs, label });
          toast.success(
            dialogue
              ? `Take saved for “${dialogue.text.slice(0, 28)}…” (${formatClock(take.durationMs)})`
              : `Take saved at ${formatClock(startMs)}`,
          );
          if (autoAdvanceNext && dialogue && autoAdvance) {
            const next = nextDialogue(projectRef.current.dialogues, dialogue.startMs, 1);
            if (next && next.id !== dialogue.id) {
              setSelectedDialogueId(next.id);
              seekTo(Math.max(0, next.startMs));
            }
          }
        } else if (result) {
          toast("Recording was too short to keep.", { duration: 4000 });
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not save the take.");
      } finally {
        recDialogueRef.current = null;
        loopPassRef.current = 0;
        stoppingRef.current = false;
      }
    },
    [addTake, autoAdvance, seekTo, stopWatch, selectedCharacterId],
  );

  const cancelRecording = useCallback(async () => {
    cancelRequestedRef.current = true;
    countdownTimers.current.forEach((t) => window.clearTimeout(t));
    countdownTimers.current = [];
    stopWatch();
    const engine = engineRef.current;
    if (engine?.recording) {
      try {
        await engine.stopRecording();
      } catch {
        /* ignore */
      }
    }
    videoElRef.current?.pause();
    recDialogueRef.current = null;
    loopPassRef.current = 0;
    setRecState("idle");
    setCountdownSec(null);
    setMicLevel(0);
    toast("Recording cancelled — nothing was kept.");
  }, [stopWatch]);

  const startRecording = useCallback(async () => {
    if (recordingBusy) return;
    const video = videoElRef.current;
    const engine = engineRef.current;
    if (!video || !engine || !videoUrl) {
      toast.error("Import a movie first — recordings follow the movie clock.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      toast.error("This browser cannot record audio.");
      return;
    }
    cancelRequestedRef.current = false;
    const dialogue = recMode === "continuous" ? null : armedDialogue;
    const character = dialogue
      ? findCharacter(projectRef.current, dialogue.characterId)
      : findCharacter(projectRef.current, selectedCharacterId);
    const charFx = character?.fx && character.fx !== "natural" ? character.fx : fx;
    try {
      setRecState("preparing");
      await engine.startRecording({
        deviceId: deviceId ?? undefined,
        fx: charFx,
        monitor,
        cleanMic,
        onLevel: setMicLevel,
      });
      setFx(charFx);
      // Seek to the recording start position (paused) for dialogue modes.
      const startMs = dialogue
        ? Math.max(0, dialogue.startMs)
        : Math.round(video.currentTime * 1000);
      if (dialogue) seekTo(startMs);
      recStartMsRef.current = startMs;
      recDialogueRef.current = dialogue;
      loopPassRef.current = 0;
      const lead =
        recMode === "continuous"
          ? 0
          : Math.min(projectRef.current.countdownMs, dialogue ? dialogueWindowMs(dialogue) : 3000);
      if (lead > 0) {
        setRecState("countdown");
        const seconds = Math.max(1, Math.round(lead / 1000));
        for (let s = seconds; s >= 1; s--) {
          setCountdownSec(s);
          await new Promise<void>((resolve) => {
            const t = window.setTimeout(resolve, 1000);
            countdownTimers.current.push(t);
          });
          if (cancelRequestedRef.current) return;
        }
        setCountdownSec(null);
      }
      setRecState("recording");
      setRecElapsedMs(0);
      // The engine grabbed the mic (a user gesture), but the movie audio is
      // routed through the WebAudio graph — make sure it is running before
      // the video starts, or the element stalls at 0:00.
      await wakeAudioGraph();
      await video.play().catch(() => undefined);
      // Watch loop: updates elapsed, auto-stops at the dialogue tail,
      // restarts passes in loop mode, and stops when the video pauses.
      const watch = () => {
        const v = videoElRef.current;
        if (!v || !engineRef.current?.recording) {
          recWatchRef.current = null;
          return;
        }
        const tMs = Math.round(v.currentTime * 1000);
        setRecElapsedMs(Math.max(0, tMs - recStartMsRef.current));
        const target = recDialogueRef.current;
        if (target) {
          const stopAt = target.endMs + projectRef.current.recordTailMs;
          if (tMs >= stopAt) {
            const isLoop = recMode === "loop";
            void finishRecording(!isLoop).then(() => {
              if (isLoop && !cancelRequestedRef.current) {
                // Next loop pass: rewind and record again.
                loopPassRef.current += 1;
                void startPassLoopRef.current(target);
              }
            });
            return;
          }
        }
        recWatchRef.current = requestAnimationFrame(watch);
      };
      recWatchRef.current = requestAnimationFrame(watch);
    } catch (err) {
      setRecState("idle");
      setCountdownSec(null);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("denied")) {
        setMicDenied(true);
        toast.error("Microphone access was denied. Allow the mic in your browser's site settings.");
      } else {
        toast.error(msg || "Could not start recording.");
      }
    }
  }, [
    recordingBusy,
    videoUrl,
    recMode,
    armedDialogue,
    selectedCharacterId,
    fx,
    monitor,
    cleanMic,
    deviceId,
    seekTo,
    finishRecording,
    wakeAudioGraph,
  ]);

  const startPassLoopRef = useRef<(dialogue: StudioDialogue) => Promise<void>>(
    async () => undefined,
  );

  const startPassLoop = useCallback(
    async (dialogue: StudioDialogue) => {
      const video = videoElRef.current;
      const engine = engineRef.current;
      if (!video || !engine) return;
      try {
        const pre = 400;
        seekTo(Math.max(0, dialogue.startMs - pre));
        recStartMsRef.current = Math.max(0, dialogue.startMs - pre);
        recDialogueRef.current = dialogue;
        setRecState("recording");
        await engine.startRecording({
          deviceId: deviceId ?? undefined,
          fx,
          monitor,
          cleanMic,
          onLevel: setMicLevel,
        });
        await wakeAudioGraph();
        await video.play().catch(() => undefined);
        const watch = () => {
          const v = videoElRef.current;
          if (!v || !engineRef.current?.recording) {
            recWatchRef.current = null;
            return;
          }
          const tMs = Math.round(v.currentTime * 1000);
          setRecElapsedMs(Math.max(0, tMs - recStartMsRef.current));
          const target = recDialogueRef.current;
          if (target && tMs >= target.endMs + projectRef.current.recordTailMs) {
            void finishRecording(false).then(() => {
              if (!cancelRequestedRef.current) {
                loopPassRef.current += 1;
                void startPassLoopRef.current(target);
              }
            });
            return;
          }
          recWatchRef.current = requestAnimationFrame(watch);
        };
        recWatchRef.current = requestAnimationFrame(watch);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Loop pass failed.");
        setRecState("idle");
      }
    },
    [deviceId, fx, monitor, cleanMic, seekTo, finishRecording, wakeAudioGraph],
  );

  useEffect(() => {
    startPassLoopRef.current = startPassLoop;
  }, [startPassLoop]);

  const toggleRecord = useCallback(() => {
    if (recState === "recording") {
      // Manual stop ends the loop session too.
      cancelRequestedRef.current = true;
      void finishRecording(recMode !== "loop");
    } else if (recState === "countdown" || recState === "preparing") {
      void cancelRecording();
    } else {
      void startRecording();
    }
  }, [recState, finishRecording, cancelRecording, startRecording, recMode]);

  // Auto-stop when the video pauses mid-recording (movie clock is the master).
  useEffect(() => {
    const v = videoElRef.current;
    if (!v || !videoUrl) return;
    const onPause = () => {
      if (engineRef.current?.recording && !stoppingRef.current && recState === "recording") {
        void finishRecording(recMode !== "loop");
      }
    };
    v.addEventListener("pause", onPause);
    return () => v.removeEventListener("pause", onPause);
  }, [videoUrl, recState, recMode, finishRecording]);

  const acceptTake = useCallback(
    (takeId: string) => {
      const take = projectRef.current.takes.find((t) => t.id === takeId);
      if (!take) return;
      mutate((p) => ({
        ...p,
        dialogues: take.dialogueId
          ? p.dialogues.map((d) =>
              d.id === take.dialogueId ? { ...d, selectedTakeId: take.id } : d,
            )
          : p.dialogues,
      }));
      if (take.dialogueId && autoAdvance) {
        const dialogue = projectRef.current.dialogues.find((d) => d.id === take.dialogueId);
        const next = dialogue
          ? nextDialogue(projectRef.current.dialogues, dialogue.startMs, 1)
          : null;
        if (next && next.id !== dialogue?.id) {
          setSelectedDialogueId(next.id);
          seekTo(next.startMs);
        }
      }
      toast.success(`Using “${take.label}”.`);
    },
    [mutate, autoAdvance, seekTo],
  );

  const deleteTake = useCallback(
    (takeId: string) => {
      mutate((p) => ({
        ...p,
        takes: p.takes.filter((t) => t.id !== takeId),
        clips: p.clips.filter((c) => !(c.sourceKind === "take" && c.sourceId === takeId)),
        dialogues: p.dialogues.map((d) =>
          d.selectedTakeId === takeId ? { ...d, selectedTakeId: null } : d,
        ),
      }));
      // Blob intentionally kept in storage so Undo can restore the take.
      toast("Take removed from the timeline (original kept until project reset).");
    },
    [mutate],
  );

  const renameTake = useCallback(
    (takeId: string, label: string) => {
      mutate((p) => ({
        ...p,
        takes: p.takes.map((t) => (t.id === takeId ? { ...t, label } : t)),
        clips: p.clips.map((c) =>
          c.sourceKind === "take" && c.sourceId === takeId ? { ...c, name: label } : c,
        ),
      }));
    },
    [mutate],
  );

  const offsetTake = useCallback(
    (takeId: string, delta: number) => {
      mutate((p) => {
        const take = p.takes.find((t) => t.id === takeId);
        if (!take) return p;
        const newOffset = take.offsetMs + delta;
        return {
          ...p,
          takes: p.takes.map((t) => (t.id === takeId ? { ...t, offsetMs: newOffset } : t)),
          clips: p.clips.map((c) =>
            c.sourceKind === "take" && c.sourceId === takeId
              ? { ...c, startMs: Math.max(0, take.startMs + newOffset) }
              : c,
          ),
        };
      });
    },
    [mutate],
  );

  const previewTake = useCallback(
    (takeId: string) => {
      const take = projectRef.current.takes.find((t) => t.id === takeId);
      if (!take) return;
      const url = urlsRef.current.get(take.mediaKey) ?? ensureTakeUrl(take.mediaKey);
      if (!url) return;
      void new Audio(url).play().catch(() => undefined);
    },
    [ensureTakeUrl],
  );

  const importAudioTake = useCallback(
    async (file: File) => {
      try {
        const durationMs = await measureAudioMs(URL.createObjectURL(file));
        await addTake(
          { blob: file, mime: file.type || "audio/mpeg", durationMs },
          {
            dialogue: armedDialogue,
            character: armedCharacter ?? findCharacter(projectRef.current, selectedCharacterId),
            startMs: armedDialogue ? armedDialogue.startMs : Math.round(currentTimeMs),
            label: file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Imported audio",
          },
        );
        toast.success(`Imported “${file.name}” as a take.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not import that audio file.");
      }
    },
    [addTake, armedDialogue, armedCharacter, selectedCharacterId, currentTimeMs],
  );

  const alignTakeToDialogue = useCallback(
    async (takeId: string) => {
      const take = projectRef.current.takes.find((t) => t.id === takeId);
      if (!take) return;
      const dialogue = take.dialogueId
        ? projectRef.current.dialogues.find((d) => d.id === take.dialogueId)
        : null;
      setAlignBusy(true);
      try {
        const buffer = await ensureBuffer(take.mediaKey);
        if (!buffer) throw new Error("Take audio is not available.");
        const onset = speechOnsetMs(buffer);
        if (onset == null) {
          toast("This take seems silent — nothing to align.");
          return;
        }
        const target = dialogue ? dialogue.startMs : take.startMs;
        const newOffset = Math.round(target - (take.startMs + onset) - take.offsetMs * 0);
        const delta = target - (take.startMs + onset);
        mutate((p) => ({
          ...p,
          takes: p.takes.map((t) =>
            t.id === takeId ? { ...t, offsetMs: t.offsetMs + Math.round(delta) } : t,
          ),
          clips: p.clips.map((c) =>
            c.sourceKind === "take" && c.sourceId === takeId
              ? { ...c, startMs: Math.max(0, c.startMs + Math.round(delta)) }
              : c,
          ),
        }));
        void newOffset;
        toast.success(`Aligned: first speech now lands on ${formatClock(target)}.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Alignment failed.");
      } finally {
        setAlignBusy(false);
      }
    },
    [mutate, ensureBuffer],
  );

  // ------------------------------------------------------------------
  // AI voices (ElevenLabs / OpenAI / free on-device) — batch takes
  // ------------------------------------------------------------------
  const dialogueIdsWithTake = useMemo(
    () => new Set(project.takes.map((t) => t.dialogueId).filter(Boolean) as string[]),
    [project.takes],
  );

  const saveAiTake = useCallback(
    async (input: {
      dialogue: StudioDialogue;
      character: StudioCharacter;
      blob: Blob;
      mime: string;
      durationMs: number;
      label: string;
    }) => {
      await addTake(
        { blob: input.blob, mime: input.mime, durationMs: input.durationMs },
        {
          dialogue: input.dialogue,
          character: input.character,
          startMs: Math.max(0, input.dialogue.startMs),
          label: input.label,
        },
      );
    },
    [addTake],
  );

  // ------------------------------------------------------------------
  // Assets (music / sfx)
  // ------------------------------------------------------------------
  const importAudioAssets = useCallback(
    async (files: FileList, kind: "music" | "sfx") => {
      const trackId =
        kind === "music"
          ? projectRef.current.tracks.find((t) => t.kind === "music")?.id
          : projectRef.current.tracks.find((t) => t.kind === "sfx")?.id;
      if (!trackId) return;
      for (const file of Array.from(files)) {
        try {
          const assetId = `asset_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
          const mediaKey = `asset:${assetId}`;
          await putStudioMedia(mediaKey, file, file.type || "audio/mpeg", file.name);
          const buffer = await decodeBlob(file);
          buffersRef.current.set(mediaKey, buffer);
          peaksRef.current.set(mediaKey, computePeaks(buffer));
          const durationMs = Math.round((buffer.duration || 0) * 1000);
          const startMs = Math.round(currentTimeMs);
          const clip: StudioClip = {
            id: `clip_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
            trackId,
            sourceKind: "asset",
            sourceId: assetId,
            name: file.name.replace(/\.[^.]+$/, "").slice(0, 40),
            startMs,
            durationMs,
            trimInMs: 0,
            gain: kind === "music" ? 0.6 : 1,
            fadeInMs: kind === "music" ? 800 : 0,
            fadeOutMs: kind === "music" ? 800 : 0,
            muted: false,
          };
          mutate((p) => ({
            ...p,
            assets: [
              ...p.assets,
              {
                id: assetId,
                name: file.name,
                kind,
                mediaKey,
                mime: file.type || "audio/mpeg",
                durationMs,
              },
            ],
            clips: [...p.clips, clip],
          }));
        } catch (err) {
          toast.error(`${file.name}: ${err instanceof Error ? err.message : "import failed"}`);
        }
      }
      toast.success(`${kind === "music" ? "Music" : "Sound effects"} added at the playhead.`);
    },
    [currentTimeMs, mutate],
  );

  // ------------------------------------------------------------------
  // Characters
  // ------------------------------------------------------------------
  const addCharacter = useCallback(
    (name: string) => {
      mutate((p) => {
        const { project: next } = createCharacter(p, name);
        return next;
      });
    },
    [mutate],
  );

  const updateCharacter = useCallback(
    (id: string, patch: Partial<StudioCharacter>) => {
      mutate(
        (p) => ({
          ...p,
          characters: p.characters.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        }),
        { history: false },
      );
    },
    [mutate],
  );

  const deleteCharacter = useCallback(
    (id: string) => {
      mutate((p) => {
        const perCharTrack = p.tracks.find((t) => t.characterId === id);
        const fallback = p.tracks.find((t) => t.kind === "dialogue");
        return {
          ...p,
          characters: p.characters.filter((c) => c.id !== id),
          dialogues: p.dialogues.map((d) =>
            d.characterId === id ? { ...d, characterId: null } : d,
          ),
          tracks: p.tracks.filter((t) => t.characterId !== id),
          clips: perCharTrack
            ? p.clips.map((c) =>
                c.trackId === perCharTrack.id ? { ...c, trackId: fallback?.id ?? c.trackId } : c,
              )
            : p.clips,
        };
      });
      if (selectedCharacterId === id) setSelectedCharacterId(null);
    },
    [mutate, selectedCharacterId],
  );

  const createCharacterTrack = useCallback(
    (characterId: string) => {
      mutate((p) => {
        if (p.tracks.some((t) => t.characterId === characterId)) return p;
        const character = p.characters.find((c) => c.id === characterId);
        const track: StudioTrack = {
          id: `trk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          kind: "dialogue",
          name: character?.name ?? "Character",
          characterId,
          volume: character?.volume ?? 1,
          pan: character?.pan ?? 0,
          muted: false,
          solo: false,
          locked: false,
        };
        // Move this character's existing clips onto the new track.
        const clipIds = new Set(
          p.takes.filter((t) => t.characterId === characterId).map((t) => t.id),
        );
        return {
          ...p,
          tracks: [...p.tracks, track],
          clips: p.clips.map((c) =>
            c.sourceKind === "take" && clipIds.has(c.sourceId) ? { ...c, trackId: track.id } : c,
          ),
        };
      });
    },
    [mutate],
  );

  // ------------------------------------------------------------------
  // Timeline operations
  // ------------------------------------------------------------------
  const updateClip = useCallback(
    (id: string, patch: Partial<StudioClip>, opts?: { history?: boolean }) => {
      mutate(
        (p) => ({
          ...p,
          clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        }),
        { history: opts?.history !== false },
      );
    },
    [mutate],
  );

  const updateTrack = useCallback(
    (id: string, patch: Partial<StudioTrack>, opts?: { history?: boolean }) => {
      mutate(
        (p) => ({
          ...p,
          tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        }),
        { history: opts?.history !== false },
      );
    },
    [mutate],
  );

  const splitClip = useCallback(
    (id: string) => {
      const p = projectRef.current;
      const clip = p.clips.find((c) => c.id === id);
      if (!clip) return;
      const at = Math.round(currentTimeMs);
      if (at <= clip.startMs + 60 || at >= clipEnd(clip) - 60) {
        toast.error("Move the playhead inside the clip first.");
        return;
      }
      mutate((prev) => ({
        ...prev,
        clips: [
          ...prev.clips.filter((c) => c.id !== id),
          {
            ...clip,
            durationMs: at - clip.startMs,
          },
          {
            ...clip,
            id: `clip_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
            name: `${clip.name} B`,
            startMs: at,
            durationMs: clipEnd(clip) - at,
            trimInMs: clip.trimInMs + (at - clip.startMs),
            fadeInMs: 0,
          },
        ],
      }));
    },
    [currentTimeMs, mutate],
  );

  const duplicateClip = useCallback(
    (id: string) => {
      const clip = projectRef.current.clips.find((c) => c.id === id);
      if (!clip) return;
      mutate((p) => ({
        ...p,
        clips: [
          ...p.clips,
          {
            ...clip,
            id: `clip_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
            startMs: clipEnd(clip) + 100,
          },
        ],
      }));
    },
    [mutate],
  );

  const deleteClip = useCallback(
    (id: string) => {
      mutate((p) => ({ ...p, clips: p.clips.filter((c) => c.id !== id) }));
      if (selectedClipId === id) setSelectedClipId(null);
    },
    [mutate, selectedClipId],
  );

  // ------------------------------------------------------------------
  // Dialogue editing
  // ------------------------------------------------------------------
  const editDialogue = useCallback(
    (id: string, patch: Partial<StudioDialogue>, opts?: { history?: boolean }) => {
      mutate(
        (p) => ({
          ...p,
          dialogues: p.dialogues.map((d) => (d.id === id ? { ...d, ...patch } : d)),
        }),
        { history: opts?.history !== false },
      );
    },
    [mutate],
  );

  const jumpDialogue = useCallback(
    (direction: 1 | -1) => {
      const target = nextDialogue(projectRef.current.dialogues, currentTimeMs, direction);
      if (target) {
        setSelectedDialogueId(target.id);
        seekTo(Math.max(0, target.startMs - 300));
      } else {
        toast("No more dialogue lines in this direction.");
      }
    },
    [currentTimeMs, seekTo],
  );

  // Loop the current dialogue scene.
  useEffect(() => {
    if (!loopDialogue || !playing) return;
    const target = armedDialogue;
    if (!target) return;
    const v = videoElRef.current;
    if (!v) return;
    const check = () => {
      if (!loopDialogue) return;
      if (v.currentTime * 1000 >= target.endMs) {
        v.currentTime = Math.max(0, target.startMs / 1000);
      }
      rafRef.current = requestAnimationFrame(check);
    };
    rafRef.current = requestAnimationFrame(check);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [loopDialogue, playing, armedDialogue]);

  // ------------------------------------------------------------------
  // Keyboard shortcuts (Phase 17)
  // ------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (exportOpen || shortcutsOpen || scriptOpen || translateOpen) {
        if (e.key === "Escape") {
          // Radix dialogs close themselves; nothing extra needed.
        }
        return;
      }
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (meta && e.key.toLowerCase() === "y") {
        e.preventDefault();
        doRedo();
        return;
      }
      if (meta && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveNow();
        return;
      }
      if (meta) return;
      switch (e.key) {
        case " ":
          e.preventDefault();
          togglePlay();
          break;
        case "r":
        case "R":
          e.preventDefault();
          toggleRecord();
          break;
        case "Enter": {
          const dialogue = armedDialogue;
          const takeId = dialogue?.selectedTakeId;
          if (takeId) {
            e.preventDefault();
            acceptTake(takeId);
          }
          break;
        }
        case "Escape":
          if (recState !== "idle") {
            e.preventDefault();
            void cancelRecording();
          }
          break;
        case "ArrowLeft":
          e.preventDefault();
          if (e.shiftKey) seekTo(currentTimeMs - 1000);
          else jumpDialogue(-1);
          break;
        case "ArrowRight":
          e.preventDefault();
          if (e.shiftKey) seekTo(currentTimeMs + 1000);
          else jumpDialogue(1);
          break;
        case "ArrowUp":
          e.preventDefault();
          jumpDialogue(-1);
          break;
        case "ArrowDown":
          e.preventDefault();
          jumpDialogue(1);
          break;
        case ",":
          stepFrames(-1);
          break;
        case ".":
          stepFrames(1);
          break;
        case "Delete":
        case "Backspace":
          if (selectedClipId) {
            e.preventDefault();
            deleteClip(selectedClipId);
          }
          break;
        case "m":
        case "M":
          if (selectedTrack) {
            updateTrack(selectedTrack.id, { muted: !selectedTrack.muted });
          }
          break;
        case "l":
        case "L":
          setLoopDialogue((v) => !v);
          break;
        case "t":
        case "T":
          setTeleprompterOpen((v) => !v);
          break;
        case "?":
          setShortcutsOpen(true);
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    doRedo,
    doUndo,
    saveNow,
    togglePlay,
    toggleRecord,
    armedDialogue,
    acceptTake,
    recState,
    cancelRecording,
    currentTimeMs,
    seekTo,
    jumpDialogue,
    stepFrames,
    selectedClipId,
    deleteClip,
    selectedTrack,
    updateTrack,
  ]);

  // ------------------------------------------------------------------
  // Project management
  // ------------------------------------------------------------------
  const newProject = useCallback(async () => {
    const fresh = createStudioProject(`Dub ${new Date().toLocaleDateString()}`);
    historyRef.current = createHistory();
    setProject(fresh);
    setSelectedDialogueId(null);
    setSelectedCharacterId(null);
    setSelectedClipId(null);
    videoFileRef.current = null;
    if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    videoUrlRef.current = null;
    setVideoUrl(null);
    buffersRef.current.clear();
    peaksRef.current.clear();
    lastImportRef.current = "";
    await saveStudioProject(fresh);
    await refreshProjectList();
    toast.success("New project created.");
  }, [refreshProjectList]);

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  if (!loaded) {
    return (
      <AppShell>
        <div className="flex min-h-[50vh] items-center justify-center gap-3 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" /> Opening the dubbing studio…
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell wide>
      {/* -mx-3.5 matches the mobile .studio-content inline padding
          (0.875rem per side, see styles.css); md:-mx-8 matches md:px-8.
          Mismatched values push the workspace past the viewport edge. */}
      <div className="studio-page-enter -mx-3.5 -my-6 flex h-[calc(100dvh-4.125rem-4rem)] flex-col md:-mx-8 md:-my-8 md:h-[calc(100dvh-4.125rem)]">
        <StudioToolbar
          projectName={project.name}
          projects={projects}
          dirty={dirty}
          saving={saving}
          canUndo={historyRef.current.past.length > 0}
          canRedo={historyRef.current.future.length > 0}
          hasVideo={!!videoUrl}
          hasDialogue={project.dialogues.length > 0}
          onRename={(name) => mutate((p) => ({ ...p, name }))}
          onNewProject={() => void newProject()}
          onOpenProject={(id) => void openProject(id)}
          onSave={() => void saveNow()}
          onUndo={doUndo}
          onRedo={doRedo}
          onImportVideo={(f) => void importVideo(f)}
          onImportSubtitles={(f) => void importSubtitlesFile(f)}
          onPasteScript={() => setScriptOpen(true)}
          onImportAudio={(files, kind) => void importAudioAssets(files, kind)}
          onAutoTranscribe={() => void autoTranscribe()}
          onTranslate={() => setTranslateOpen(true)}
          onExportSrt={() => downloadProjectSrt(projectRef.current)}
          onExport={() => setExportOpen(true)}
          onShortcuts={() => setShortcutsOpen(true)}
          onGuide={() => setGuideOpen(true)}
          transcribing={transcribing}
          translating={translating}
        />

        {loadError && (
          <div className="mx-3 mt-2 flex items-center gap-2 rounded-lg border-2 border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <AlertCircle className="size-4" /> {loadError}
          </div>
        )}

        {/* Workspace — only ONE variant mounts (shared <video> element).
            NOTE: the workspace helpers below are plain functions invoked
            directly (not <Jsx/> components) — nested component definitions
            would give React a new element type on every render and remount
            the whole workspace (resetting the <video>) at ~15 fps. */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {isDesktop ? DesktopWorkspace() : MobileWorkspace()}
        </div>

        {/* Dialogs */}
        <Dialog open={scriptOpen} onOpenChange={setScriptOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Paste a dialogue script</DialogTitle>
              <DialogDescription>
                Plain script lines like <code className="font-mono">JOHN: Hello there</code> (one
                per line), or a full SRT / VTT / ASS with timestamps. Speakers become characters
                automatically.
              </DialogDescription>
            </DialogHeader>
            <textarea
              value={scriptDraft}
              onChange={(e) => setScriptDraft(e.target.value)}
              rows={10}
              placeholder={"JOHN: We need to move.\nSARAH: Give me a second…"}
              className="w-full rounded-md border border-border bg-background p-3 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <DialogFooter>
              <Button
                onClick={() => {
                  if (scriptDraft.trim()) {
                    importScriptText(scriptDraft, "script");
                    setScriptOpen(false);
                    setScriptDraft("");
                  }
                }}
              >
                Import lines
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={translateOpen} onOpenChange={setTranslateOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Languages className="size-4" /> Translate dialogue
              </DialogTitle>
              <DialogDescription>
                Uses your translation provider (Settings → Provider). Translations appear under each
                line and are optional — you can always dub in the original language.
              </DialogDescription>
            </DialogHeader>
            <div>
              <Label htmlFor="target-lang">Target language</Label>
              <Input
                id="target-lang"
                value={translateLang}
                onChange={(e) => setTranslateLang(e.target.value)}
                placeholder="e.g. hindi, spanish, de…"
              />
            </div>
            <DialogFooter>
              <Button onClick={() => void runTranslation()} disabled={translating}>
                {translating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Languages className="size-4" />
                )}
                Translate {sortedDialogues.length} lines
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          project={project}
          videoBlob={videoFileRef.current}
          buffers={buffersRef.current}
          onSettingsChange={(patch) =>
            mutate((p) => ({ ...p, exportSettings: { ...p.exportSettings, ...patch } }), {
              history: false,
            })
          }
        />
        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
        <MovieDubGuideDialog open={guideOpen} onOpenChange={setGuideOpen} />
      </div>
    </AppShell>
  );

  // ------------------------------------------------------------------
  // Inner render helpers (plain functions — call them as f(), NOT as
  // <F/>, so React keeps element identity between renders)
  // ------------------------------------------------------------------

  function LeftTabs() {
    return (
      <div className="flex flex-nowrap items-stretch gap-0.5 overflow-x-auto border-b border-border px-1.5 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {[
          { id: "recording" as LeftTab, label: "Record", icon: Mic },
          { id: "characters" as LeftTab, label: "Cast", icon: Users },
          { id: "voices" as LeftTab, label: "AI Voices", icon: AudioLines },
          { id: "takes" as LeftTab, label: "Script", icon: FileText },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setLeftTab(tab.id)}
            className={cn(
              "flex shrink-0 items-center gap-1 rounded-t-md border-2 border-b-0 px-2 py-1.5 text-[11px] font-bold whitespace-nowrap",
              leftTab === tab.id
                ? "border-foreground bg-card text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <tab.icon className="size-3.5" /> {tab.label}
          </button>
        ))}
      </div>
    );
  }

  function LeftPanelContent() {
    return (
      <div key={leftTab} className="studio-tab-panel min-h-0 flex-1">
        {leftTab === "recording" && (
          <RecordingPanel
            mode={recMode}
            onModeChange={setRecMode}
            recState={recState}
            micLevel={micLevel}
            elapsedMs={recElapsedMs}
            countdownSec={countdownSec}
            fx={fx}
            onFxChange={setFx}
            monitor={monitor}
            onMonitorChange={setMonitor}
            cleanMic={cleanMic}
            onCleanMicChange={setCleanMic}
            countdownMs={project.countdownMs}
            onCountdownMsChange={(v) =>
              mutate((p) => ({ ...p, countdownMs: v }), { history: false })
            }
            tailMs={project.recordTailMs}
            onTailMsChange={(v) => mutate((p) => ({ ...p, recordTailMs: v }), { history: false })}
            autoAdvance={autoAdvance}
            onAutoAdvanceChange={setAutoAdvance}
            devices={devices}
            deviceId={deviceId}
            onDeviceChange={setDeviceId}
            onRefreshDevices={() => {
              void navigator.mediaDevices
                ?.enumerateDevices()
                .then((list) => setDevices(list.filter((d) => d.kind === "audioinput")))
                .catch(() => undefined);
            }}
            activeDialogue={armedDialogue}
            activeCharacter={armedCharacter}
            canRecord={!!videoUrl}
            micDenied={micDenied}
            onRecord={toggleRecord}
            onStop={() => {
              cancelRequestedRef.current = true;
              void finishRecording(recMode !== "loop");
            }}
            takes={takeRows}
            objectUrls={urlsRef.current}
            onAcceptTake={acceptTake}
            onDeleteTake={deleteTake}
            onRenameTake={renameTake}
            onOffsetTake={offsetTake}
            onPreviewTake={previewTake}
            onImportAudioTake={(f) => void importAudioTake(f)}
          />
        )}
        {leftTab === "characters" && (
          <CharacterManager
            characters={project.characters}
            dialogueCounts={dialogueCounts}
            selectedId={selectedCharacterId}
            canRecord={!!videoUrl}
            onSelect={setSelectedCharacterId}
            onAdd={addCharacter}
            onUpdate={updateCharacter}
            onDelete={deleteCharacter}
            onCreateTrack={createCharacterTrack}
            charactersWithTracks={charactersWithTracks}
          />
        )}
        {leftTab === "voices" && (
          <AiVoicePanel
            characters={project.characters}
            dialogues={project.dialogues}
            selectedCharacterId={selectedCharacterId}
            onSelectCharacter={setSelectedCharacterId}
            onUpdateVoice={(characterId, voiceValue) =>
              updateCharacter(characterId, { aiVoice: voiceValue })
            }
            onSaveTake={saveAiTake}
            dialogueIdsWithTake={dialogueIdsWithTake}
            targetLanguage={project.targetLanguage}
          />
        )}
        {leftTab === "takes" && DialogueListPanel()}
      </div>
    );
  }

  function RightTabs() {
    return (
      <div className="flex gap-0.5 border-b border-border px-1.5 pt-1.5">
        {[
          { id: "mixer" as RightTab, label: "Mixer", icon: AudioLines },
          { id: "clip" as RightTab, label: "Clip", icon: Gauge },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setRightTab(tab.id)}
            className={cn(
              "flex items-center gap-1 rounded-t-md border-2 border-b-0 px-2 py-1.5 text-[11px] font-bold whitespace-nowrap",
              rightTab === tab.id
                ? "border-foreground bg-card text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <tab.icon className="size-3.5" /> {tab.label}
          </button>
        ))}
      </div>
    );
  }

  function RightPanelContent() {
    return (
      <div key={rightTab} className="studio-tab-panel min-h-0 flex-1">
        {rightTab === "mixer" ? (
          <MixerPanel
            project={project}
            selectedClip={selectedClip}
            selectedTake={selectedClipTake}
            onUpdateTrack={(id, patch) => updateTrack(id, patch, { history: false })}
            onUpdateMixer={(patch: Partial<StudioMixerSettings>) =>
              mutate((p) => ({ ...p, mixer: { ...p.mixer, ...patch } }), { history: false })
            }
            onUpdateClip={(id, patch) => updateClip(id, patch, { history: false })}
            onUpdateTake={(id, patch) => {
              mutate(
                (p) => ({
                  ...p,
                  takes: p.takes.map((t) => (t.id === id ? { ...t, ...patch } : t)),
                  clips:
                    patch.offsetMs != null
                      ? p.clips.map((c) => {
                          if (c.sourceKind !== "take" || c.sourceId !== id) return c;
                          const take = p.takes.find((t) => t.id === id);
                          return take
                            ? { ...c, startMs: Math.max(0, take.startMs + patch.offsetMs!) }
                            : c;
                        })
                      : p.clips,
                }),
                { history: false },
              );
            }}
            onUpdateExport={(patch: Partial<StudioExportSettings>) =>
              mutate((p) => ({ ...p, exportSettings: { ...p.exportSettings, ...patch } }), {
                history: false,
              })
            }
            onAlignTake={(id) => void alignTakeToDialogue(id)}
            alignBusy={alignBusy}
          />
        ) : (
          ClipPropertiesPanel()
        )}
      </div>
    );
  }

  function TimelinePanel() {
    return (
      <MultitrackTimeline
        project={project}
        currentTimeMs={currentTimeMs}
        durationMs={durationMs}
        selectedClipId={selectedClipId}
        selectedTrackId={selectedTrackId}
        peaks={peaksRef.current}
        playing={playing}
        onSelectClip={(id, trackId) => {
          setSelectedClipId(id);
          if (trackId) setSelectedTrackId(trackId);
          if (rightTab !== "clip") setRightTab("clip");
        }}
        onSelectTrack={setSelectedTrackId}
        onUpdateTrack={(id, patch) => updateTrack(id, patch, { history: false })}
        onUpdateClip={(id, patch, opts) => updateClip(id, patch, { history: opts?.history })}
        onCommitHistory={commitHistory}
        onSplitClip={splitClip}
        onDuplicateClip={duplicateClip}
        onDeleteClip={deleteClip}
        onSeek={seekTo}
        follow={followPlayhead}
      />
    );
  }

  function DesktopWorkspace() {
    return (
      <ResizablePanelGroup orientation="vertical">
        <ResizablePanel defaultSize="62" minSize="30">
          <ResizablePanelGroup orientation="horizontal">
            <ResizablePanel defaultSize="26" minSize="17" className="min-w-0">
              <div className="flex h-full min-h-0 flex-col bg-card/30">
                {LeftTabs()}
                {LeftPanelContent()}
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize="50" minSize="30" className="min-w-0">
              <div className="flex h-full min-h-0 flex-col bg-card/30">{CenterStage()}</div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize="24" minSize="18" className="min-w-0">
              <div className="flex h-full min-h-0 flex-col bg-card/30">
                {RightTabs()}
                {RightPanelContent()}
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize="38" minSize="20">
          <div className="flex h-full min-h-0 flex-col bg-card/30">{TimelinePanel()}</div>
        </ResizablePanel>
      </ResizablePanelGroup>
    );
  }

  function DialogueListPanel() {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-b border-border px-3 py-2">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Dialogue ({sortedDialogues.length})
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Click a line to arm it for recording; double-click seeks to it.
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
          {sortedDialogues.map((d) => {
            const character = findCharacter(project, d.characterId);
            return (
              <div
                key={d.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedDialogueId(d.id)}
                onDoubleClick={() => {
                  seekTo(Math.max(0, d.startMs - 300));
                  setSelectedDialogueId(d.id);
                }}
                className={cn(
                  "cursor-pointer rounded-lg border-2 p-2 text-xs transition-colors",
                  d.id === selectedDialogueId
                    ? "border-foreground bg-card shadow-[2px_2px_0_var(--ink)]"
                    : "border-border bg-card/60 hover:border-foreground/40",
                )}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ background: character?.color ?? "#94a3b8" }}
                  />
                  <span className="font-bold">{character?.name ?? "Unassigned"}</span>
                  <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                    {formatClock(d.startMs)}
                  </span>
                  {d.selectedTakeId && (
                    <Badge className="bg-emerald-500/15 text-emerald-600">✓</Badge>
                  )}
                </div>
                <p className="mt-1 line-clamp-2 text-foreground/85">{d.text}</p>
                <select
                  value={d.characterId ?? ""}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => editDialogue(d.id, { characterId: e.target.value || null })}
                  className="mt-1.5 h-7 w-full rounded border border-border bg-background px-1 text-[11px]"
                >
                  <option value="">Unassigned</option>
                  {project.characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
          {sortedDialogues.length === 0 && (
            <p className="p-3 text-xs text-muted-foreground">
              No dialogue yet. Use the toolbar: import SRT/VTT, paste a script, or auto-transcribe
              the movie audio.
            </p>
          )}
        </div>
      </div>
    );
  }

  function CenterStage() {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {/* Video + transport — flexible: the video letterboxes into whatever
            space the transport, seek bar and armed strip leave behind. */}
        <div className="flex min-h-[170px] flex-1 flex-col border-b border-border p-3 pb-2">
          <div className="relative min-h-[90px] flex-1 overflow-hidden rounded-lg border-2 border-foreground/20 bg-black">
            <video
              ref={videoElRef}
              src={videoUrl ?? undefined}
              onPlay={onVideoPlay}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              className="h-full w-full bg-black object-contain"
              onContextMenu={(e) => e.preventDefault()}
            />
            {!videoUrl && (
              <label className="absolute inset-0 flex cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden bg-background/90 px-3 text-center">
                <Film className="size-8 shrink-0 text-muted-foreground" />
                <p className="text-sm font-bold">Import a movie to start dubbing</p>
                <p className="hidden max-w-xs text-xs text-muted-foreground sm:block">
                  MP4 / WebM / MOV up to 3 GB — stored only on this device.
                </p>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void importVideo(f);
                    e.target.value = "";
                  }}
                />
                <Button size="sm" variant="secondary" className="pointer-events-none">
                  Choose a video file
                </Button>
              </label>
            )}
            {recState === "countdown" && countdownSec != null && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                <span className="animate-ping text-7xl font-black text-comic-yellow">
                  {countdownSec}
                </span>
              </div>
            )}
            {recState === "recording" && (
              <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-destructive px-2.5 py-1 text-xs font-bold text-destructive-foreground">
                <span className="size-2 animate-pulse rounded-full bg-white" /> REC{" "}
                {formatClock(recElapsedMs)}
              </div>
            )}
            {loopDialogue && (
              <Badge className="absolute right-2 top-2 bg-comic-yellow text-foreground">
                <Repeat className="size-3" /> Loop
              </Badge>
            )}
          </div>

          {/* Transport controls */}
          <div className="mt-2 flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Previous dialogue"
              onClick={() => jumpDialogue(-1)}
            >
              <SkipBack className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Frame back"
              onClick={() => stepFrames(-1)}
              title="One frame back (,)"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={playing ? "Pause" : "Play"}
              onClick={togglePlay}
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Frame forward"
              onClick={() => stepFrames(1)}
              title="One frame forward (.)"
            >
              <ChevronRight className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Next dialogue"
              onClick={() => jumpDialogue(1)}
            >
              <SkipForward className="size-4" />
            </Button>
            <span className="ml-1 font-mono text-xs text-muted-foreground">
              {formatTimecode(currentTimeMs, project.fps)} /{" "}
              {formatTimecode(mediaDurationMs, project.fps)}
            </span>
            <select
              value={String(playbackRate)}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              className="h-7 rounded border border-border bg-background px-1 text-xs"
              aria-label="Playback speed"
            >
              {[0.5, 0.75, 1, 1.25, 1.5].map((r) => (
                <option key={r} value={String(r)}>
                  {r}×
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setLoopDialogue((v) => !v)}
              className={cn(
                "flex items-center gap-1 rounded-md border-2 px-2 py-1 text-[11px] font-semibold",
                loopDialogue
                  ? "border-foreground bg-comic-yellow text-foreground"
                  : "border-border text-muted-foreground",
              )}
              title="Loop the armed dialogue scene (L)"
            >
              <Repeat className="size-3.5" /> Loop line
            </button>
            <button
              type="button"
              onClick={() => videoElRef.current?.requestFullscreen?.().catch(() => undefined)}
              className="flex items-center gap-1 rounded-md border-2 border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:border-foreground/40"
              title="Fullscreen"
            >
              <Maximize className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTeleprompterOpen((v) => !v)}
              className={cn(
                "flex items-center gap-1 rounded-md border-2 px-2 py-1 text-[11px] font-semibold",
                teleprompterOpen
                  ? "border-foreground bg-comic-cyan text-foreground"
                  : "border-border text-muted-foreground",
              )}
              title="Fullscreen teleprompter (T)"
            >
              <FileText className="size-3.5" /> Teleprompter
            </button>
          </div>

          {/* Seek bar */}
          <div className="mt-1.5 shrink-0">
            <input
              type="range"
              min={0}
              max={Math.max(1000, mediaDurationMs)}
              value={Math.min(currentTimeMs, mediaDurationMs || currentTimeMs)}
              onChange={(e) => seekTo(Number(e.target.value))}
              className="w-full accent-foreground"
              aria-label="Seek"
            />
          </div>

          {/* Armed character strip */}
          {armedDialogue && (
            <div className="mt-1.5 flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5">
              <span
                className="size-3.5 rounded-full border border-foreground/30"
                style={{ background: armedCharacter?.color ?? "#94a3b8" }}
              />
              <span className="text-xs font-bold">{armedCharacter?.name ?? "Unassigned"}</span>
              {armedCharacter?.voiceActor && (
                <span className="text-[11px] text-muted-foreground">
                  ({armedCharacter.voiceActor})
                </span>
              )}
              <span className="ml-1 truncate text-xs text-foreground/80">
                “{armedDialogue.text.slice(0, 80)}
                {armedDialogue.text.length > 80 ? "…" : ""}”
              </span>
              <select
                value={armedDialogue.characterId ?? ""}
                onChange={(e) =>
                  editDialogue(armedDialogue.id, { characterId: e.target.value || null })
                }
                className="ml-auto h-7 rounded border border-border bg-background px-1 text-[11px]"
                title="Assign this line to a character"
              >
                <option value="">Unassigned</option>
                {project.characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {armedDialogue.selectedTakeId && (
                <Badge className="bg-emerald-500/15 text-emerald-600">take ready</Badge>
              )}
            </div>
          )}
        </div>

        {/* Live dialogue reader — guaranteed slice of the panel so the
            teleprompter is never crushed by the video. */}
        <div className="h-[34%] min-h-[140px] shrink-0">
          <DialogueReader
            dialogues={sortedDialogues}
            characters={project.characters}
            currentTimeMs={currentTimeMs}
            activeDialogueId={activeDialogue?.id ?? null}
            selectedDialogueId={selectedDialogueId}
            recording={recState === "recording"}
            countdownMs={project.countdownMs}
            targetLanguage={project.targetLanguage}
            teleprompterOpen={teleprompterOpen}
            onTeleprompterOpenChange={setTeleprompterOpen}
            onSelect={(id) => setSelectedDialogueId(id)}
            onSeek={(ms) => seekTo(Math.max(0, ms - 300))}
            onEdit={editDialogue}
            onPrev={() => jumpDialogue(-1)}
            onNext={() => jumpDialogue(1)}
          />
        </div>
      </div>
    );
  }

  function ClipPropertiesPanel() {
    return (
      <div className="space-y-3 overflow-y-auto p-3 text-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
          Selected clip
        </p>
        {selectedClip ? (
          <>
            <p className="font-bold">{selectedClip.name}</p>
            <p className="text-xs text-muted-foreground">
              {formatClock(selectedClip.startMs)} → {formatClock(clipEnd(selectedClip))} on{" "}
              {project.tracks.find((t) => t.id === selectedClip.trackId)?.name}
            </p>
            <div>
              <Label className="text-xs text-muted-foreground">Clip gain</Label>
              <Slider
                value={[selectedClip.gain]}
                min={0}
                max={2}
                step={0.05}
                onValueChange={(v) => updateClip(selectedClip.id, { gain: v[0] })}
                className="mt-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs text-muted-foreground">Fade in (ms)</Label>
                <Input
                  type="number"
                  min={0}
                  max={2000}
                  step={25}
                  value={selectedClip.fadeInMs}
                  onChange={(e) =>
                    updateClip(selectedClip.id, { fadeInMs: Number(e.target.value) })
                  }
                  className="mt-1 h-8"
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Fade out (ms)</Label>
                <Input
                  type="number"
                  min={0}
                  max={2000}
                  step={25}
                  value={selectedClip.fadeOutMs}
                  onChange={(e) =>
                    updateClip(selectedClip.id, { fadeOutMs: Number(e.target.value) })
                  }
                  className="mt-1 h-8"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox
                checked={selectedClip.muted}
                onCheckedChange={(v) => updateClip(selectedClip.id, { muted: !!v })}
              />
              Mute this clip
            </label>
            <div className="flex flex-wrap gap-1.5 border-t border-border pt-2">
              <Button variant="outline" size="sm" onClick={() => splitClip(selectedClip.id)}>
                Split at playhead
              </Button>
              <Button variant="outline" size="sm" onClick={() => duplicateClip(selectedClip.id)}>
                Duplicate
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive"
                onClick={() => deleteClip(selectedClip.id)}
              >
                Delete clip
              </Button>
            </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            Click a clip in the timeline to edit its gain, fades and placement. Drag clips to move
            them; drag their edges to trim.
          </p>
        )}
        {selectedTrack && (
          <div className="border-t border-border pt-3">
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Track · {selectedTrack.name}
            </p>
            <div className="mt-2 space-y-1.5">
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={selectedTrack.muted}
                  onCheckedChange={(v) => updateTrack(selectedTrack.id, { muted: !!v })}
                />
                Muted
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={selectedTrack.solo}
                  onCheckedChange={(v) => updateTrack(selectedTrack.id, { solo: !!v })}
                />
                Solo
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={selectedTrack.locked}
                  onCheckedChange={(v) => updateTrack(selectedTrack.id, { locked: !!v })}
                />
                Locked (no edits)
              </label>
            </div>
          </div>
        )}
      </div>
    );
  }

  function MobileWorkspace() {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto px-3 py-3">
        <section className="flex min-h-[560px] flex-col rounded-xl border-2 border-border bg-card p-3">
          {CenterStage()}
        </section>
        <section className="rounded-xl border-2 border-border bg-card p-3">
          <div className="mb-2 grid grid-cols-4 gap-1">
            {[
              { id: "recording" as LeftTab, label: "Record", icon: Mic },
              { id: "characters" as LeftTab, label: "Cast", icon: Users },
              { id: "voices" as LeftTab, label: "AI Voices", icon: AudioLines },
              { id: "takes" as LeftTab, label: "Script", icon: FileText },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLeftTab(tab.id)}
                className={cn(
                  "rounded-md border-2 px-1 py-1.5 text-[11px] font-bold whitespace-nowrap",
                  leftTab === tab.id
                    ? "border-foreground bg-comic-yellow text-foreground"
                    : "border-border text-muted-foreground",
                )}
              >
                <tab.icon className="mr-0.5 inline size-3.5" />
                {tab.label}
              </button>
            ))}
          </div>
          <div className="max-h-[60vh] min-h-0 overflow-y-auto">{LeftPanelContent()}</div>
        </section>
        <section className="rounded-xl border-2 border-border bg-card p-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Timeline
          </p>
          <div className="h-80">{TimelinePanel()}</div>
        </section>
      </div>
    );
  }
}
