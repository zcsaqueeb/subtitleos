import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Upload,
  Mic,
  Loader2,
  Download,
  Sparkles,
  Wand2,
  ShieldCheck,
  Volume2,
  CheckCircle2,
  XCircle,
  Circle,
  Play,
  Pause,
  Square,
  RotateCw,
  SkipForward,
  CircleHelp,
  Users2,
  Rocket,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { transcribeAudio } from "@/lib/transcribe.functions";
import {
  synthesizeDub,
  synthesizeDubCues,
  cloneVoice,
  startLipSync,
  pollLipSync,
  previewVoice,
  createLipSyncUpload,
} from "@/lib/dub.functions";
import { translateCuesChunk } from "@/lib/translate-stream.functions";
import { chunkMediaFile, parseSrtCues, shiftSrt } from "@/lib/audio-chunk";
import { LanguagePicker } from "@/components/language-picker";
import { ProviderSettings, useProviderConfig } from "@/components/provider-settings";
import { VOICE_GROUPS, ALL_VOICE_OPTIONS, DEFAULT_VOICE } from "@/lib/dub-voices";
import {
  TranscriptionSettings,
  useTranscriptionConfig,
  validateTranscriptionConfig,
  openTranscriptionSettings,
} from "@/components/transcription-settings";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { initializeEncoder, runEncoder } from "@/lib/browser-encoder";
import { synthesizeBrowser } from "@/lib/browser-clone";
import { downloadText } from "@/lib/subtitle-workflow";
import {
  buildDubCues,
  estimateSpeechMs,
  mediaExtension,
  paceForWindow,
  type DubCue,
} from "@/lib/dubbing-workflow";
import { mixdownDubTrack } from "@/lib/dub-mixdown";
import { deviceTranscribeBlob, synthesizeBrowserLong } from "@/lib/device-transcribe";
import { deleteStoredBlob, getStoredBlob, putStoredBlob } from "@/lib/idb-blob";
import { safeRemoveItem, safeSetJSON } from "@/lib/safe-storage";
import {
  getUserElevenLabsKey,
  getUserSyncSoKey,
  getUserOpenAiKey,
  useUserConnectorsVersion,
} from "@/lib/user-connectors";
import { MultiCharacterPanel } from "@/components/dubbing/multi-character-panel";
import { AiDubGuideDialog } from "@/components/dubbing/studio-guide";

export const Route = createFileRoute("/_authenticated/dub/")({
  validateSearch: (search: Record<string, unknown>): { tab?: "quick" | "characters" } => {
    if (search.tab === "characters" || search.tab === "quick") {
      return { tab: search.tab };
    }
    return {};
  },
  head: () => ({
    meta: [
      { property: "og:title", content: "AI Dubbing \u2014 SubtitleOS" },
      {
        property: "og:description",
        content:
          "Automatic AI dubbing in one place: single-voice Quick Dub or the Multi-Character Studio with a cast of voices.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },

      { title: "AI Dubbing (Voice + Multi-Character) — SubtitleOS" },
      {
        name: "description",
        content:
          "Automatic AI dubbing in one place: single-voice Quick Dub or the Multi-Character Studio with a cast of voices.",
      },
    ],
  }),
  component: UnifiedDubPage,
});

type StepId = "transcribe" | "translate" | "synth" | "lipsync";
type StepStatus = "pending" | "running" | "done" | "error" | "skipped" | "paused";
type StepState = {
  id: StepId;
  label: string;
  status: StepStatus;
  progress?: string;
  pct?: number;
  error?: string;
};

const STEP_DEFS: Array<{ id: StepId; label: string }> = [
  { id: "transcribe", label: "Transcribe" },
  { id: "translate", label: "Translate (timed cues)" },
  { id: "synth", label: "Re-voice (timed TTS)" },
  { id: "lipsync", label: "Lip-sync" },
];

const TIMED_MIX_MAX_MS = 2 * 60 * 60 * 1000; // OfflineAudioContext safety cap

type JobSnapshot = {
  fileKey: string;
  transcript: string;
  translated: string;
  audioMime: string;
  steps: StepState[];
  language: string;
  srt?: string;
  cues?: DubCue[];
};

function freshSteps(): StepState[] {
  return STEP_DEFS.map((s) => ({ id: s.id, label: s.label, status: "pending" }));
}

/** The dubbed audio track lives in IndexedDB as a native Blob (no base64
 * copies, no localStorage 5 MB ceiling, no QuotaExceededError crashes). */
function audioMediaKey(fileKey: string): string {
  return `dub-audio:${fileKey}`;
}

function QuickDubPanel() {
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState("en");
  const [voice, setVoice] = useState<string>(DEFAULT_VOICE);
  const [provider, setProvider] = useProviderConfig();
  // Re-render when connector keys hydrate (async decrypt at startup) or change.
  useUserConnectorsVersion();

  // Job state
  const [steps, setSteps] = useState<StepState[]>(freshSteps);
  const [running, setRunning] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [translated, setTranslated] = useState("");
  const [srt, setSrt] = useState("");
  const [cues, setCues] = useState<DubCue[]>([]);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioMime, setAudioMime] = useState<string>("audio/mpeg");
  // Mixing the finished dub over the original soundtrack
  const [keepBackground, setKeepBackground] = useState(true);
  const [bgVolume, setBgVolume] = useState(0.15);
  // Muxed output video (when input is a video file)
  const [muxing, setMuxing] = useState(false);
  const [muxProgress, setMuxProgress] = useState(0);
  const [muxedUrl, setMuxedUrl] = useState<string | null>(null);
  const [mp3Busy, setMp3Busy] = useState(false);
  const [mp3Url, setMp3Url] = useState<string | null>(null);
  const isVideoInput =
    !!file && (file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.name));
  const [sourceUrl, setSourceUrl] = useState("");
  const [operationError, setOperationError] = useState("");
  const [paused, setPaused] = useState(false);
  const previewUrlRef = useRef("");
  const muxEncoderRef = useRef<import("@ffmpeg/ffmpeg").FFmpeg | null>(null);
  const muxAbortRef = useRef<AbortController | null>(null);
  const jobRunningRef = useRef(false);

  // Voice cloning
  const [cloneEnabled, setCloneEnabled] = useState(false);
  const [consent, setConsent] = useState(false);
  const [sample, setSample] = useState<File | null>(null);
  const [cloneName, setCloneName] = useState("My voice");
  const [clonedVoiceId, setClonedVoiceId] = useState<string>("");
  const [cloning, setCloning] = useState(false);

  // Lip-sync hook
  const [lipSyncUrl, setLipSyncUrl] = useState("");
  // Built-in Sync.so lip-sync (opt-in, NOT default)
  const [useBuiltInLipSync, setUseBuiltInLipSync] = useState(false);
  const [lipSyncModel, setLipSyncModel] = useState<"lipsync-2" | "lipsync-1.9.0-beta">("lipsync-2");
  const [lipSyncJobId, setLipSyncJobId] = useState<string>("");
  const [lipSyncOutputUrl, setLipSyncOutputUrl] = useState<string>("");

  // Control refs
  const cancelRef = useRef(false);
  const pauseRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sampleRef = useRef<HTMLInputElement>(null);
  // Mirror transcript/translated in refs so sequential pipeline steps
  // read the latest value without waiting for React state to flush.
  const transcriptRef = useRef("");
  const translatedRef = useRef("");
  const audioMimeRef = useRef("audio/mpeg");
  const srtRef = useRef("");
  const cuesRef = useRef<DubCue[]>([]);
  const dubBlobRef = useRef<Blob | null>(null);
  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);
  useEffect(() => {
    translatedRef.current = translated;
  }, [translated]);
  useEffect(() => {
    audioMimeRef.current = audioMime;
  }, [audioMime]);

  const runTranscribe = useServerFn(transcribeAudio);
  const [sttConfig, setSttConfig] = useTranscriptionConfig();
  const runSynth = useServerFn(synthesizeDub);
  const runSynthCues = useServerFn(synthesizeDubCues);
  const runTranslateCues = useServerFn(translateCuesChunk);
  const runClone = useServerFn(cloneVoice);
  const runStartLipSync = useServerFn(startLipSync);
  const runPollLipSync = useServerFn(pollLipSync);
  const runCreateLipSyncUpload = useServerFn(createLipSyncUpload);
  const runPreview = useServerFn(previewVoice);

  async function uploadTempMedia(url: string, blob: Blob, contentType: string) {
    const r = await fetch(url, {
      method: "PUT",
      body: blob,
      headers: { "Content-Type": contentType },
    });
    if (!r.ok) throw new Error(`Upload failed (${r.status})`);
  }

  const [previewLoading, setPreviewLoading] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  async function handlePreviewVoice() {
    if (previewLoading) return;
    setOperationError("");
    setPreviewLoading(true);
    try {
      const selected = ALL_VOICE_OPTIONS.find((o) => o.value === voice);
      const usingClone = cloneEnabled && !!clonedVoiceId;
      const useClonedId = usingClone
        ? clonedVoiceId
        : selected?.kind === "elevenlabs"
          ? selected.elevenId
          : undefined;
      const userElevenKey = getUserElevenLabsKey();
      const userOpenAiKey = getUserOpenAiKey();
      if (selected?.kind === "elevenlabs" && !userElevenKey && !usingClone) {
        toast.error(
          "This ElevenLabs voice needs an API key. Add your own in Settings → Connectors.",
        );
        return;
      }
      if (selected?.kind === "openai" && !userOpenAiKey && !usingClone) {
        toast.error(
          "OpenAI voices need your OpenAI API key. Add it in Settings → Connectors, or pick an ElevenLabs voice.",
        );
        return;
      }
      const res = await runPreview({
        data: {
          voice: selected?.kind === "openai" ? voice : "alloy",
          clonedVoiceId: useClonedId,
          language,
          userElevenLabsKey: userElevenKey,
          userOpenAiKey,
        },
      });
      const blob = base64ToBlob(res.base64, res.mime);
      const url = URL.createObjectURL(blob);
      if (previewAudioRef.current) {
        try {
          previewAudioRef.current.pause();
        } catch {
          /* ignore */
        }
      }
      const audio = new Audio(url);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = url;
      previewAudioRef.current = audio;
      audio.play().catch((err) => toast.error(err?.message ?? "Could not play preview"));
    } catch (e: any) {
      // Guests without an ElevenLabs key still get an audible sample via the
      // free on-device engine (clearly labeled as an approximation).
      try {
        const blob = await synthesizeBrowser({
          text: "Hello! This is a short preview of how your dub will sound.",
        });
        const audio = new Audio(URL.createObjectURL(blob));
        if (previewAudioRef.current) previewAudioRef.current.pause();
        previewAudioRef.current = audio;
        audio.play().catch(() => {});
        toast.message("On-device sample", {
          description:
            "Approximate voice — add your ElevenLabs key in Connectors to hear the real actor.",
        });
      } catch {
        setOperationError(e?.message ?? "Preview failed");
      }
    } finally {
      setPreviewLoading(false);
    }
  }

  useEffect(() => {
    if (!file) {
      setSourceUrl("");
      return;
    }
    const url = URL.createObjectURL(file);
    setSourceUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(
    () => () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    },
    [audioUrl],
  );
  useEffect(
    () => () => {
      if (muxedUrl) URL.revokeObjectURL(muxedUrl);
    },
    [muxedUrl],
  );
  useEffect(
    () => () => {
      cancelRef.current = true;
      pauseRef.current = false;
      previewAudioRef.current?.pause();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      muxAbortRef.current?.abort();
      muxEncoderRef.current?.terminate();
    },
    [],
  );

  const fileKey = file ? `dub:${file.name}:${file.size}` : "";

  // Restore previous job snapshot for the picked file
  useEffect(() => {
    if (!fileKey) return;
    let cancelled = false;
    try {
      const raw = localStorage.getItem(fileKey);
      if (!raw) {
        setSteps(freshSteps());
        return;
      }
      const snap = JSON.parse(raw) as JobSnapshot;
      setSteps(snap.steps.map((s) => (s.status === "running" ? { ...s, status: "paused" } : s)));
      transcriptRef.current = snap.transcript ?? "";
      translatedRef.current = snap.translated ?? "";
      srtRef.current = snap.srt ?? "";
      cuesRef.current = snap.cues ?? [];
      setTranscript(snap.transcript ?? "");
      setTranslated(snap.translated ?? "");
      setSrt(snap.srt ?? "");
      setCues(snap.cues ?? []);

      setLanguage(snap.language || language);
      // Audio is restored from IndexedDB as a native Blob — no base64 string
      // in memory, no localStorage quota risk. A legacy localStorage base64
      // snapshot is migrated once, then deleted.
      void (async () => {
        const mediaKey = audioMediaKey(fileKey);
        const stored = await getStoredBlob(mediaKey);
        if (cancelled) return;
        if (stored?.blob) {
          dubBlobRef.current = stored.blob;
          audioMimeRef.current = stored.mime || "audio/mpeg";
          setAudioMime(stored.mime || "audio/mpeg");
          setAudioUrl(URL.createObjectURL(stored.blob));
          return;
        }
        const audioRaw = localStorage.getItem(`${fileKey}:audio`);
        if (!audioRaw) return;
        try {
          const audioSnap = JSON.parse(audioRaw) as { audioB64?: string; audioMime?: string };
          if (audioSnap.audioB64) {
            const mime = audioSnap.audioMime || "audio/mpeg";
            const blob = base64ToBlob(audioSnap.audioB64, mime);
            dubBlobRef.current = blob;
            audioMimeRef.current = mime;
            setAudioMime(mime);
            setAudioUrl(URL.createObjectURL(blob));
            void putStoredBlob(mediaKey, blob, { mime });
          }
        } catch {
          /* corrupt legacy snapshot — ignore */
        } finally {
          safeRemoveItem(`${fileKey}:audio`);
        }
      })();
    } catch {
      /* ignore */
    }
    return () => {
      cancelled = true;
    };
  }, [fileKey]);

  // Persist on change — debounced so progress ticks don't re-serialize a
  // large transcript many times a second, and quota-safe so a full browser
  // can never crash the job. The audio track itself is stored in IndexedDB
  // at each synthesis step, never in this snapshot.
  const latestSnapRef = useRef<JobSnapshot | null>(null);
  const lastSnapJsonRef = useRef("");
  useEffect(() => {
    if (!fileKey) return;
    latestSnapRef.current = {
      fileKey,
      transcript,
      translated,
      audioMime,
      steps,
      language,
      srt,
      cues,
    };
    const timer = window.setTimeout(() => {
      const cur = latestSnapRef.current;
      if (!cur) return;
      const json = JSON.stringify(cur);
      if (json === lastSnapJsonRef.current) return;
      if (safeSetJSON(fileKey, cur)) lastSnapJsonRef.current = json;
    }, 800);
    return () => window.clearTimeout(timer);
  }, [fileKey, transcript, translated, srt, cues, steps, language, audioMime]);
  // Final flush on unmount (page leave / tab close) so the last change is
  // never lost to the debounce window.
  useEffect(
    () => () => {
      const cur = latestSnapRef.current;
      if (cur) safeSetJSON(cur.fileKey, cur);
    },
    [],
  );

  function onPick(f: File | null) {
    if (!f || running || muxing || cloning) return;
    if (!(
      f.type.startsWith("video/") ||
      f.type.startsWith("audio/") ||
      /\.(mp4|mov|webm|mkv|avi|m4v|mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(f.name)
    )) {
      setOperationError("Choose a video or audio file.");
      return;
    }
    const MAX = 3 * 1024 * 1024 * 1024; // 3 GB / ~3 hours
    if (f.size > MAX) {
      toast.error("File too large (max 3 GB / ~3 hours).");
      return;
    }
    setSteps(freshSteps());
    setTranscript("");
    transcriptRef.current = "";
    setTranslated("");
    translatedRef.current = "";
    setSrt("");
    srtRef.current = "";
    setCues([]);
    cuesRef.current = [];
    dubBlobRef.current = null;
    setMuxedUrl(null);
    setLipSyncJobId("");
    setLipSyncOutputUrl("");
    setOperationError("");
    setFile(f);
    setAudioUrl(null);
  }

  function updateStep(id: StepId, patch: Partial<StepState>) {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  async function waitWhilePaused() {
    while (pauseRef.current && !cancelRef.current) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (cancelRef.current) throw new Error("Canceled");
  }

  async function stepTranscribe() {
    if (!file) throw new Error("No file");
    const cfgErr = validateTranscriptionConfig(sttConfig);
    if (cfgErr) {
      toast.error(cfgErr, {
        action: { label: "Open settings", onClick: () => openTranscriptionSettings() },
      });
      throw new Error(cfgErr);
    }
    updateStep("transcribe", { status: "running", progress: "Preparing media…", pct: 0 });
    const { chunks } = await chunkMediaFile(file, {
      onProgress: (progress) => updateStep("transcribe", { progress }),
    });
    await waitWhilePaused();
    if (!chunks.length) throw new Error("No decodable audio found.");
    const fileId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let combined = "";
    let combinedSrt = "";
    let nextCue = 1;
    for (let i = 0; i < chunks.length; i++) {
      await waitWhilePaused();
      const c = chunks[i];
      updateStep("transcribe", {
        progress: `Transcribing chunk ${i + 1}/${chunks.length}…`,
        pct: Math.round((i / chunks.length) * 100),
      });
      const b64 = await blobToBase64(c.blob);
      const deviceStt = sttConfig.providerId === "device";
      const res = deviceStt
        ? await deviceTranscribeBlob(c.blob, {
            model: sttConfig.model || undefined,
            onProgress: (pct, label) =>
              updateStep("transcribe", {
                progress: `Chunk ${i + 1}/${chunks.length} — ${label}`,
              }),
          })
        : await runTranscribe({
            data: {
              fileName: file.name,
              mime: c.blob.type || file.type || "audio/webm",
              base64: b64,
              durationSec: c.endSec - c.startSec,
              fileId,
              chunkIndex: i,
              providerId: sttConfig.providerId,
              apiKey: sttConfig.apiKey || undefined,
              url: sttConfig.url || undefined,
              model: sttConfig.model || undefined,
            },
          });
      await waitWhilePaused();
      if (!res.text?.trim())
        throw new Error(`No speech returned for part ${i + 1}. Completed transcript is preserved.`);
      combined += (combined ? "\n\n" : "") + res.text;
      transcriptRef.current = combined;
      setTranscript(combined);
      // Keep the cue timestamps so the dub can be aligned to the original timing.
      if (res.srt) {
        const shifted = shiftSrt(res.srt, c.startSec, nextCue, c.endSec - c.startSec);
        combinedSrt = combinedSrt
          ? `${combinedSrt.replace(/\s*$/, "")}\n\n${shifted.srt.trim()}`
          : shifted.srt.trim();
        nextCue = shifted.nextCueNumber;
        srtRef.current = combinedSrt;
        setSrt(combinedSrt);
      }
    }
    if (!combined.trim()) throw new Error("Empty transcript.");
    updateStep("transcribe", {
      status: "done",
      progress: srtRef.current
        ? `${combined.length} chars · ${parseSrtCues(srtRef.current).length} timed cues`
        : `${combined.length} chars · no timestamps`,
      pct: 100,
    });
  }

  /** Translate the transcribed cues line-by-line, keeping their timestamps. */
  async function stepTranslate() {
    await waitWhilePaused();
    const needsTranslate = language && language !== "en";
    const currentSrt = srtRef.current || srt;
    const parsed = currentSrt.trim() ? parseSrtCues(currentSrt) : [];
    if (!parsed.length) {
      cuesRef.current = [];
      setCues([]);
      updateStep("translate", {
        status: "skipped",
        progress: needsTranslate ? "No cue timestamps — one continuous track" : "Source language",
      });
      return;
    }
    if (!needsTranslate) {
      cuesRef.current = buildDubCues(parsed);
      setCues(cuesRef.current);
      updateStep("translate", {
        status: "skipped",
        progress: `${cuesRef.current.length} cues · source language`,
      });
      return;
    }
    updateStep("translate", {
      status: "running",
      progress: `Translating ${parsed.length} cues to ${language}…`,
      pct: 0,
    });
    const texts: string[] = [];
    const BATCH = 20;
    for (let i = 0; i < parsed.length; i += BATCH) {
      await waitWhilePaused();
      const batch = parsed.slice(i, i + BATCH).map((c) => c.text.slice(0, 4000));
      const r = await runTranslateCues({
        data: {
          sourceLang: "auto",
          targetLang: language,
          cues: batch,
          providerId: provider.providerId,
          apiKey: provider.apiKey || undefined,
          url: provider.url || undefined,
          model: provider.model || undefined,
          region: provider.region || undefined,
          apiVersion: provider.apiVersion || undefined,
          folderId: provider.folderId || undefined,
        },
      });
      texts.push(...r.translations);
      const done = Math.min(parsed.length, i + BATCH);
      updateStep("translate", {
        progress: `Translated ${done}/${parsed.length} cues…`,
        pct: Math.round((done / parsed.length) * 100),
      });
    }
    cuesRef.current = buildDubCues(parsed, texts);
    setCues(cuesRef.current);
    updateStep("translate", {
      status: "done",
      progress: `${cuesRef.current.length} timed cues`,
      pct: 100,
    });
  }

  /** Generate the dubbed voice: per-cue timed clips mixed onto the original timeline. */
  async function stepSynth() {
    await waitWhilePaused();
    const selected = ALL_VOICE_OPTIONS.find((o) => o.value === voice);
    const useClonedId =
      cloneEnabled && clonedVoiceId
        ? clonedVoiceId
        : selected?.kind === "elevenlabs"
          ? selected.elevenId
          : undefined;
    // Zero-setup fallback: with no cloud keys, render the dub on-device.
    const cloudVoiceReady =
      !!useClonedId ||
      (selected?.kind === "openai"
        ? !!getUserOpenAiKey()
        : selected?.kind === "elevenlabs"
          ? !!getUserElevenLabsKey()
          : true);
    const deviceVoice = !cloudVoiceReady;
    if (deviceVoice) {
      toast.message("Using the free on-device voice", {
        description:
          "English on-device synthesis — add your OpenAI or ElevenLabs key in Settings → Connectors for premium voices and other languages.",
      });
    }
    setMuxedUrl(null);
    setLipSyncJobId("");
    setLipSyncOutputUrl("");
    if (mp3Url) {
      URL.revokeObjectURL(mp3Url);
      setMp3Url(null);
    }

    const currentCues = cuesRef.current;
    const lastCueEnd = currentCues.length ? currentCues[currentCues.length - 1].end_ms : 0;

    if (currentCues.length && lastCueEnd <= TIMED_MIX_MAX_MS) {
      // ---- Timed mode: one TTS clip per cue, mixed onto the original timeline.
      updateStep("synth", {
        status: "running",
        progress: deviceVoice
          ? `Voicing ${currentCues.length} timed cues on-device…`
          : `Voicing ${currentCues.length} timed cues…`,
        pct: 0,
      });
      const audioById = new Map<string, { base64: string; mime: string }>();
      if (deviceVoice) {
        for (let i = 0; i < currentCues.length; i++) {
          await waitWhilePaused();
          const c = currentCues[i];
          try {
            const wav = await synthesizeBrowser({
              text: c.text.slice(0, 500),
              onLoadProgress: (p) =>
                updateStep("synth", {
                  progress: `Loading on-device voice engine (${Math.round(p)}%)…`,
                  pct: 0,
                }),
            });
            audioById.set(c.id, { base64: await blobToBase64(wav), mime: "audio/wav" });
          } catch (e) {
            // Skip a failed cue rather than losing the whole dub.
            console.warn("on-device synth failed for cue", c.id, e);
          }
          const done = i + 1;
          updateStep("synth", {
            progress: `On-device voice: ${done}/${currentCues.length} cues…`,
            pct: Math.round((done / currentCues.length) * 80),
          });
        }
      } else {
        const BATCH = 12;
        for (let i = 0; i < currentCues.length; i += BATCH) {
          await waitWhilePaused();
          const batch = currentCues.slice(i, i + BATCH).map((c) => ({
            id: c.id,
            text: c.text.slice(0, 1500),
            speed: paceForWindow(estimateSpeechMs(c.text), c.end_ms - c.start_ms),
          }));
          const r = await runSynthCues({
            data: {
              cues: batch,
              language,
              voice: selected?.kind === "openai" ? voice : "alloy",
              clonedVoiceId: useClonedId,
              userElevenLabsKey: getUserElevenLabsKey(),
              userOpenAiKey: getUserOpenAiKey(),
            },
          });
          for (const item of r.items)
            audioById.set(item.id, { base64: item.base64, mime: item.mime });
          const done = Math.min(currentCues.length, i + BATCH);
          updateStep("synth", {
            progress: `Voiced ${done}/${currentCues.length} cues…`,
            pct: Math.round((done / currentCues.length) * 80),
          });
        }
      }
      if (!audioById.size) throw new Error("No dubbed audio was generated.");
      const mixedLines = currentCues
        .filter((c) => audioById.has(c.id))
        .map((c) => {
          const a = audioById.get(c.id)!;
          return {
            idx: Number(c.id.slice(1)) || 0,
            start_ms: c.start_ms,
            end_ms: c.end_ms,
            audio_url: `data:${a.mime};base64,${a.base64}`,
          };
        });
      updateStep("synth", { progress: "Mixing the timed dub track…" });
      const mixed = await mixdownDubTrack(mixedLines, {
        sampleRate: 24000,
        onProgress: (pct, msg) =>
          updateStep("synth", { progress: msg, pct: 80 + Math.round(pct * 0.2) }),
      });
      dubBlobRef.current = mixed.blob;
      audioMimeRef.current = "audio/wav";
      setAudioMime("audio/wav");
      // The timed WAV can be hundreds of MB — IndexedDB stores it natively.
      // Any stale legacy localStorage audio snapshot is dropped so a reload
      // never restores outdated audio.
      if (fileKey) {
        void putStoredBlob(audioMediaKey(fileKey), mixed.blob, { mime: "audio/wav" });
        safeRemoveItem(`${fileKey}:audio`);
      }
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(URL.createObjectURL(mixed.blob));
      updateStep("synth", {
        status: "done",
        progress: `${mixed.mixedLines} cues · aligned to the original timing`,
        pct: 100,
      });
      return;
    }

    if (currentCues.length) {
      // Very long media: skip in-browser mixing, still use the translated cues.
      updateStep("synth", {
        status: "running",
        progress: "Long media — rendering one continuous track…",
      });
      const joined = currentCues.map((c) => c.text).join(" ");
      translatedRef.current = joined;
      setTranslated(joined);
      updateStep("translate", {
        status: "done",
        progress: `${joined.length} chars (continuous fallback)`,
      });
      await synthContinuous(joined, undefined);
      return;
    }
    await waitWhilePaused();
    const currentTranscript = transcriptRef.current || transcript;
    if (!currentTranscript.trim())
      throw new Error("No transcript available — run Transcribe first.");
    const needsTranslate = language && language !== "en";
    updateStep("translate", {
      status: needsTranslate ? "running" : "skipped",
      progress: needsTranslate ? `Translating to ${language}…` : "Source language",
    });
    await synthContinuous(
      currentTranscript,
      needsTranslate
        ? {
            providerId: provider.providerId,
            apiKey: provider.apiKey,
            url: provider.url,
            model: provider.model,
            region: provider.region,
            apiVersion: provider.apiVersion,
            folderId: provider.folderId,
          }
        : undefined,
    );
  }

  /** Legacy continuous synthesis (no timestamps or overly long media). */
  async function synthContinuous(
    text: string,
    translateWith:
      | {
          providerId: string;
          apiKey?: string;
          url?: string;
          model?: string;
          region?: string;
          apiVersion?: string;
          folderId?: string;
        }
      | undefined,
  ) {
    updateStep("synth", { status: "running", progress: "Generating dubbed audio…" });
    const selected = ALL_VOICE_OPTIONS.find((o) => o.value === voice);
    const useClonedId =
      cloneEnabled && clonedVoiceId
        ? clonedVoiceId
        : selected?.kind === "elevenlabs"
          ? selected.elevenId
          : undefined;
    const cloudVoiceReady =
      !!useClonedId ||
      (selected?.kind === "openai"
        ? !!getUserOpenAiKey()
        : selected?.kind === "elevenlabs"
          ? !!getUserElevenLabsKey()
          : true);

    if (!cloudVoiceReady) {
      // Free on-device voice — English SpeechT5, chunked for long text.
      const wav = await synthesizeBrowserLong(text.slice(0, 20_000), {
        onProgress: (p: number) =>
          updateStep("synth", {
            status: "running",
            progress: `Loading on-device voice engine (${Math.round(p)}%)…`,
          }),
      });
      await waitWhilePaused();
      audioMimeRef.current = "audio/wav";
      dubBlobRef.current = wav;
      setAudioMime("audio/wav");
      if (fileKey) void putStoredBlob(audioMediaKey(fileKey), wav, { mime: "audio/wav" });
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(URL.createObjectURL(wav));
      updateStep("synth", {
        status: "done",
        progress: "on-device voice (free)",
        pct: 100,
      });
      return;
    }

    const res = await runSynth({
      data: {
        text,
        language,
        sourceLang: "auto",
        voice: selected?.kind === "openai" ? voice : "alloy",
        clonedVoiceId: useClonedId,
        userElevenLabsKey: getUserElevenLabsKey(),
        userOpenAiKey: getUserOpenAiKey(),
        translateWith,
      },
    });
    await waitWhilePaused();
    const spoken = (res as any).spokenText ?? text;
    translatedRef.current = spoken;
    setTranslated(spoken);
    if (translateWith)
      updateStep("translate", { status: "done", progress: `${spoken.length} chars`, pct: 100 });
    audioMimeRef.current = res.mime;
    const blob = base64ToBlob(res.base64, res.mime);
    dubBlobRef.current = blob;
    setAudioMime(res.mime);
    if (fileKey) void putStoredBlob(audioMediaKey(fileKey), blob, { mime: res.mime });
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(URL.createObjectURL(blob));
    updateStep("synth", { status: "done", progress: `via ${res.provider}`, pct: 100 });
  }

  async function stepLipSync() {
    // Built-in Sync.so path (opt-in)
    if (useBuiltInLipSync) {
      if (!file) throw new Error("Source video missing");
      const dubBlob = dubBlobRef.current;
      if (!dubBlob) throw new Error("Dubbed audio missing — run Re-voice first");
      const currentAudioMime = audioMimeRef.current || audioMime;
      let jobId = lipSyncJobId;
      if (!jobId) {
        updateStep("lipsync", { status: "running", progress: "Requesting upload URLs…" });
        const upl = (await runCreateLipSyncUpload({ data: { videoName: file.name } })) as {
          video: { path: string; token: string; signedUrl: string };
          audio: { path: string; token: string; signedUrl: string };
        };
        updateStep("lipsync", { status: "running", progress: "Uploading video…" });
        await uploadTempMedia(upl.video.signedUrl, file, file.type || "video/mp4");
        updateStep("lipsync", { status: "running", progress: "Uploading dubbed audio…" });
        await uploadTempMedia(upl.audio.signedUrl, dubBlob, currentAudioMime);
        updateStep("lipsync", { status: "running", progress: "Queuing Sync.so…" });
        const start = await runStartLipSync({
          data: {
            videoPath: upl.video.path,
            audioPath: upl.audio.path,
            videoName: file.name,
            model: lipSyncModel,
            userSyncSoKey: getUserSyncSoKey(),
          },
        });
        jobId = (start as any).jobId as string;
        setLipSyncJobId(jobId);
      }
      // Poll loop
      const deadline = Date.now() + 30 * 60 * 1000; // 30 min
      while (Date.now() < deadline) {
        await waitWhilePaused();
        if (cancelRef.current) throw new Error("Cancelled");
        await new Promise((r) => setTimeout(r, 5000));
        await waitWhilePaused();
        const p = (await runPollLipSync({
          data: { jobId, userSyncSoKey: getUserSyncSoKey() },
        })) as { status: string; outputUrl: string | null; error: string | null };
        updateStep("lipsync", { status: "running", progress: `Sync.so: ${p.status}` });
        if (p.status === "COMPLETED" && p.outputUrl) {
          setLipSyncOutputUrl(p.outputUrl);
          updateStep("lipsync", { status: "done", progress: "Rendered" });
          return;
        }
        if (p.status === "FAILED" || p.status === "REJECTED" || p.status === "CANCELED") {
          throw new Error(`Sync.so ${p.status}${p.error ? `: ${p.error}` : ""}`);
        }
      }
      throw new Error("Sync.so render timed out");
    }
    // Webhook hand-off (existing behaviour)
    if (!lipSyncUrl.trim()) {
      updateStep("lipsync", { status: "skipped", progress: "No webhook configured" });
      return;
    }
    updateStep("lipsync", { status: "running", progress: "Posting to webhook…" });
    try {
      const webhookB64 = dubBlobRef.current ? await blobToBase64(dubBlobRef.current) : "";
      if (!webhookB64) throw new Error("Dubbed audio missing — run Re-voice first");
      const r = await fetch(lipSyncUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audio_mime: audioMime,
          audio_base64: webhookB64,
          source_file_name: file?.name,
          language,
        }),
      });
      if (!r.ok) throw new Error(`Webhook ${r.status}`);
      updateStep("lipsync", { status: "done", progress: "Handed off" });
    } catch (e: any) {
      throw new Error(e?.message ?? "Lip-sync webhook failed");
    }
  }

  const STEP_FNS: Record<StepId, () => Promise<void>> = {
    transcribe: stepTranscribe,
    translate: stepTranslate,
    synth: stepSynth,
    lipsync: stepLipSync,
  };

  async function runFrom(startIdx: number, force = false) {
    if (!file || jobRunningRef.current) return;
    jobRunningRef.current = true;
    setOperationError("");
    setPaused(false);
    cancelRef.current = false;
    pauseRef.current = false;
    setRunning(true);
    try {
      for (let i = startIdx; i < steps.length; i++) {
        const s = steps[i];
        if (!force && (s.status === "done" || s.status === "skipped")) continue;
        try {
          await waitWhilePaused();
          await STEP_FNS[s.id]();
        } catch (e: any) {
          const msg = e?.message ?? "Step failed";
          updateStep(s.id, { status: msg === "Canceled" ? "paused" : "error", error: msg });
          if (msg === "Canceled") {
            toast.message("Job canceled. Click Resume to continue.");
          } else {
            setOperationError(`${s.label}: ${msg}`);
          }
          return;
        }
      }
      toast.success("Dub complete.");
    } finally {
      setRunning(false);
      jobRunningRef.current = false;
      setPaused(false);
      pauseRef.current = false;
    }
  }

  function firstUndoneIndex() {
    const idx = steps.findIndex((s) => s.status !== "done" && s.status !== "skipped");
    return idx < 0 ? steps.length : idx;
  }

  async function handleStart() {
    await runFrom(0);
  }
  async function handleResume() {
    await runFrom(firstUndoneIndex());
  }

  function handlePause() {
    if (!running) return;
    pauseRef.current = true;
    setPaused(true);
    setSteps((prev) =>
      prev.map((s) =>
        s.status === "running" ? { ...s, status: "paused", progress: "Paused" } : s,
      ),
    );
    toast.message("Paused. Click Resume to continue.");
  }

  function handleCancel() {
    cancelRef.current = true;
    pauseRef.current = false;
    setSteps((prev) =>
      prev.map((s) =>
        s.status === "running" || s.status === "paused"
          ? { ...s, status: "error", error: "Canceled" }
          : s,
      ),
    );
    setPaused(false);
    toast.message("Stopping after the current request finishes.");
  }

  async function handleRetryStep(id: StepId) {
    if (running) return;
    // reset this and downstream
    const idx = steps.findIndex((s) => s.id === id);
    setSteps((prev) =>
      prev.map((s, i) =>
        i >= idx
          ? { ...s, status: "pending", error: undefined, progress: undefined, pct: undefined }
          : s,
      ),
    );
    await runFrom(idx, true);
  }

  function handleReset() {
    if (running) return;
    setSteps(freshSteps());
    setOperationError("");
    setTranscript("");
    setTranslated("");
    transcriptRef.current = "";
    translatedRef.current = "";
    setSrt("");
    srtRef.current = "";
    setCues([]);
    cuesRef.current = [];
    dubBlobRef.current = null;
    setLipSyncJobId("");
    setLipSyncOutputUrl("");
    setAudioUrl(null);
    if (mp3Url) {
      URL.revokeObjectURL(mp3Url);
      setMp3Url(null);
    }
    if (muxedUrl) {
      URL.revokeObjectURL(muxedUrl);
      setMuxedUrl(null);
    }
    if (fileKey) {
      safeRemoveItem(fileKey);
      safeRemoveItem(`${fileKey}:audio`);
      void deleteStoredBlob(audioMediaKey(fileKey));
    }
    lastSnapJsonRef.current = "";
    latestSnapRef.current = null;
  }

  async function muxDubIntoVideo() {
    if (muxing || running) return;
    const abort = new AbortController();
    muxAbortRef.current = abort;
    let encoder: import("@ffmpeg/ffmpeg").FFmpeg | undefined;
    setOperationError("");
    const dubBlob = dubBlobRef.current;
    if (!file || !dubBlob) {
      toast.error("Need a source video and dubbed audio.");
      return;
    }
    if (!isVideoInput) {
      toast.error("Source is audio-only — no video to mux.");
      return;
    }
    try {
      setMuxing(true);
      setMuxProgress(0);
      if (muxedUrl) {
        URL.revokeObjectURL(muxedUrl);
        setMuxedUrl(null);
      }
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");
      const { fetchFile } = await import("@ffmpeg/util");
      const ff = new FFmpeg();
      encoder = ff;
      muxEncoderRef.current = ff;
      ff.on("progress", ({ progress }) =>
        setMuxProgress(Math.round(Math.max(0, Math.min(1, progress)) * 100)),
      );
      await initializeEncoder(ff, abort.signal);
      if (abort.signal.aborted) throw new Error("Cancelled");
      const inExt = (file.name.match(/\.[a-z0-9]+$/i)?.[0] ?? ".mp4").toLowerCase();
      const inName = `in${inExt}`;
      const audExt = mediaExtension(audioMime);
      const audName = `dub.${audExt}`;
      await ff.writeFile(inName, await fetchFile(file));
      await ff.writeFile(audName, await fetchFile(dubBlob));
      const outName = "out.mp4";
      const mixBg = keepBackground && bgVolume > 0.001;
      const encode = async (copyVideo: boolean) => {
        const videoArgs = copyVideo
          ? ["-c:v", "copy"]
          : [
              "-c:v",
              "libx264",
              "-preset",
              "ultrafast",
              "-crf",
              "23",
              "-pix_fmt",
              "yuv420p",
              "-vf",
              "scale=trunc(iw/2)*2:trunc(ih/2)*2",
            ];
        const audioArgs = mixBg
          ? [
              "-filter_complex",
              `[0:a]volume=${bgVolume.toFixed(2)}[bg];[1:a]anull[dv];[bg][dv]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
              "-map",
              "0:v:0",
              "-map",
              "[aout]",
            ]
          : ["-map", "0:v:0", "-map", "1:a:0", "-af", "apad"];
        await runEncoder(ff, [
          "-i",
          inName,
          "-i",
          audName,
          ...audioArgs,
          ...videoArgs,
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-shortest",
          "-movflags",
          "+faststart",
          outName,
        ]);
      };
      // Fast path: stream-copy the video track (no re-encode, seconds instead
      // of minutes). Falls back to re-encoding if the copy is not possible.
      try {
        await encode(true);
      } catch (copyError) {
        if (abort.signal.aborted) throw copyError;
        await encode(false);
      }
      if (abort.signal.aborted) throw new Error("Cancelled");
      const data = await ff.readFile(outName);
      const blob = new Blob([data as unknown as BlobPart], { type: "video/mp4" });
      setMuxedUrl(URL.createObjectURL(blob));
      toast.success(
        mixBg ? "Dubbed video ready — original audio mixed under the dub." : "Dubbed video ready.",
      );
    } catch (e: any) {
      if (!abort.signal.aborted) setOperationError(`Video export failed: ${e?.message ?? e}`);
    } finally {
      encoder?.terminate();
      muxEncoderRef.current = null;
      muxAbortRef.current = null;
      setMuxing(false);
    }
  }

  /** Compress the (possibly large) timed dub WAV into a shareable MP3. */
  async function exportDubMp3() {
    if (mp3Busy || running) return;
    const dubBlob = dubBlobRef.current;
    if (!dubBlob) {
      toast.error("Generate the dub audio first.");
      return;
    }
    setMp3Busy(true);
    setOperationError("");
    let encoder: import("@ffmpeg/ffmpeg").FFmpeg | undefined;
    try {
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");
      const { fetchFile } = await import("@ffmpeg/util");
      const ff = new FFmpeg();
      encoder = ff;
      await initializeEncoder(ff);
      const inExt = mediaExtension(audioMime);
      await ff.writeFile(`dub.${inExt}`, await fetchFile(dubBlob));
      await runEncoder(ff, [
        "-i",
        `dub.${inExt}`,
        "-c:a",
        "libmp3lame",
        "-b:a",
        "160k",
        "-ar",
        "44100",
        "-y",
        "dub.mp3",
      ]);
      const data = await ff.readFile("dub.mp3");
      if (mp3Url) URL.revokeObjectURL(mp3Url);
      setMp3Url(
        URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: "audio/mpeg" })),
      );
      toast.success("MP3 ready.");
    } catch (e: any) {
      setOperationError(`MP3 export failed: ${e?.message ?? e}`);
    } finally {
      encoder?.terminate();
      setMp3Busy(false);
    }
  }

  async function handleClone() {
    if (!sample) {
      toast.error("Pick a 10-60s voice sample (wav/mp3/m4a).");
      return;
    }
    if (!consent) {
      toast.error("You must consent to clone your voice.");
      return;
    }
    try {
      setCloning(true);
      const b64 = await blobToBase64(sample);
      const res = await runClone({
        data: {
          name: cloneName || "My voice",
          sampleBase64: b64,
          sampleMime: sample.type || "audio/mpeg",
          consent: true,
          userElevenLabsKey: getUserElevenLabsKey(),
        },
      });
      setClonedVoiceId(res.voiceId);
      toast.success("Voice clone ready.");
    } catch (e: any) {
      toast.error(e?.message ?? "Voice cloning failed.");
    } finally {
      setCloning(false);
    }
  }

  const hasError = steps.some((s) => s.status === "error");
  const isPaused = steps.some((s) => s.status === "paused");

  return (
    <div className="space-y-6">
      {operationError && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm break-words"
        >
          {operationError}
          <Button variant="outline" onClick={() => setOperationError("")} className="ml-2">
            Dismiss
          </Button>
        </div>
      )}
      <section className="border-t border-border py-5 space-y-4">
        <div
          onClick={() => {
            if (!running && !muxing) inputRef.current?.click();
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onPick(e.dataTransfer.files?.[0] ?? null);
          }}
          className="cursor-pointer rounded-xl border-2 border-dashed border-border p-8 text-center hover:bg-muted/40"
        >
          <Upload className="mx-auto h-7 w-7 text-muted-foreground" />
          <p className="mt-2 text-sm">
            {file ? (
              <span className="break-words font-medium">{file.name}</span>
            ) : (
              "Drop a video or audio file, or click to browse (max 3 GB / ~3 hours)"
            )}
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="video/*,audio/*"
            aria-label="Upload dubbing media"
            disabled={running || muxing}
            className="hidden"
            onChange={(e) => onPick(e.target.files?.[0] ?? null)}
          />
        </div>

        {sourceUrl &&
          (isVideoInput ? (
            <video
              aria-label="Source video preview"
              src={sourceUrl}
              controls
              playsInline
              preload="metadata"
              className="aspect-video w-full rounded-lg bg-ink object-contain"
            />
          ) : (
            <audio
              aria-label="Source audio preview"
              src={sourceUrl}
              controls
              preload="metadata"
              className="w-full"
            />
          ))}
        <fieldset disabled={running || muxing} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <label className="space-y-1">
              <span className="text-muted-foreground">Target language</span>
              <LanguagePicker value={language} onChange={setLanguage} className="w-full" />
            </label>
            <label className="space-y-1">
              <span className="text-muted-foreground">Dub voice</span>
              <div className="flex items-center gap-2">
                <select
                  disabled={cloneEnabled && !!clonedVoiceId}
                  value={voice}
                  onChange={(e) => setVoice(e.target.value as any)}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 disabled:opacity-50"
                >
                  {VOICE_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <Button
                  variant="outline"
                  type="button"
                  onClick={handlePreviewVoice}
                  disabled={previewLoading}
                  title="Play a short sample so you can hear the accent"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-2 text-xs font-medium hover:bg-muted disabled:opacity-50"
                >
                  {previewLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  Preview
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Hear a ~1-line sample before rendering.
              </p>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ProviderSettings config={provider} onChange={setProvider} />
            <TranscriptionSettings config={sttConfig} onChange={setSttConfig} />
          </div>

          {/* Voice cloning */}
          <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                checked={cloneEnabled}
                onChange={(e) => setCloneEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <Volume2 className="h-4 w-4" /> Use voice cloning (ElevenLabs)
            </label>
            {!getUserElevenLabsKey() && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                Voice cloning needs an ElevenLabs API key. Add your own in Settings → Connectors.
              </div>
            )}
            {cloneEnabled && (
              <div className="space-y-3 pl-6">
                <label className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <span className="flex items-start gap-1">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />I confirm the voice in
                    the sample is mine (or I have written permission from the speaker) and I consent
                    to creating a voice clone.
                  </span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    placeholder="Voice name"
                    className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                  />
                  <input
                    ref={sampleRef}
                    type="file"
                    accept="audio/*"
                    onChange={(e) => setSample(e.target.files?.[0] ?? null)}
                    className="text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={handleClone}
                    disabled={!sample || !consent || cloning}
                    className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-medium disabled:opacity-50"
                  >
                    {cloning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    {cloning ? "Cloning…" : "Create voice clone"}
                  </Button>
                  {clonedVoiceId && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600">
                      Clone ready · {clonedVoiceId.slice(0, 8)}…
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Lip-sync */}
          <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
            <div className="flex items-start gap-2">
              <input
                id="builtin-lipsync"
                type="checkbox"
                checked={useBuiltInLipSync}
                onChange={(e) => setUseBuiltInLipSync(e.target.checked)}
                className="mt-1"
              />
              <label htmlFor="builtin-lipsync" className="text-sm">
                <span className="font-medium">🎬 Built-in lip-sync (Sync.so)</span>
                <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600">
                  Opt-in · costs credits
                </span>
                <p className="text-[11px] text-muted-foreground mt-1">
                  Renders the dubbed audio over the source video using Sync.so's lipsync model.
                  Source video ≤ 5 min.
                </p>
              </label>
            </div>
            {useBuiltInLipSync && (
              <div className="ml-6 space-y-2">
                <label className="text-xs font-medium block">Model</label>
                <select
                  value={lipSyncModel}
                  onChange={(e) => setLipSyncModel(e.target.value as any)}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                >
                  <option value="lipsync-2">lipsync-2 (recommended)</option>
                  <option value="lipsync-1.9.0-beta">lipsync-1.9.0-beta</option>
                </select>
                {lipSyncJobId && (
                  <p className="text-[11px] text-muted-foreground">
                    Job: {lipSyncJobId.slice(0, 12)}…
                  </p>
                )}
                {lipSyncOutputUrl && (
                  <div className="space-y-1">
                    <video
                      src={lipSyncOutputUrl}
                      controls
                      className="w-full rounded-md border border-border"
                    />
                    <a href={lipSyncOutputUrl} download className="text-xs underline">
                      Download rendered MP4
                    </a>
                  </div>
                )}
              </div>
            )}
            <div className="pt-2 border-t border-border/50">
              <label className="text-sm font-medium">
                Or hand off to your own renderer (webhook)
              </label>
              <input
                value={lipSyncUrl}
                onChange={(e) => setLipSyncUrl(e.target.value)}
                placeholder="https://your-lipsync-service.example.com/render"
                className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Ignored when built-in lip-sync is enabled. Otherwise POSTs the dubbed audio (base64)
                + source filename to your URL.
              </p>
            </div>
          </div>
        </fieldset>
        {cues.length > 0 && (
          <p className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Timed dubbing:</span> {cues.length} cues
            will each be voiced and placed at their original timestamps, then mixed over the source
            audio — the result follows the original pacing instead of one flat narration.
          </p>
        )}
        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {!running && !isPaused && !hasError && firstUndoneIndex() === 0 && (
            <Button
              variant="outline"
              onClick={handleStart}
              disabled={!file}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              <Wand2 className="h-4 w-4" /> Dub it
            </Button>
          )}
          {!running &&
            (isPaused ||
              hasError ||
              (firstUndoneIndex() > 0 && firstUndoneIndex() < steps.length)) && (
              <Button
                variant="outline"
                onClick={handleResume}
                disabled={!file}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              >
                <Play className="h-4 w-4" /> Resume
              </Button>
            )}
          {running && (
            <>
              {paused ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    pauseRef.current = false;
                    setPaused(false);
                  }}
                >
                  <Play />
                  Continue
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={handlePause}
                  className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
                >
                  <Pause className="h-4 w-4" /> Pause
                </Button>
              )}
              <Button
                variant="outline"
                onClick={handleCancel}
                className="inline-flex items-center gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
              >
                <Square className="h-4 w-4" /> Cancel
              </Button>
            </>
          )}
          {!running && (
            <Button
              variant="outline"
              onClick={handleReset}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <RotateCw className="h-4 w-4" /> Reset
            </Button>
          )}
          {audioUrl && (
            <a
              href={audioUrl}
              download={`${(file?.name ?? "dub").replace(/\.[^.]+$/, "")}.${language}.${mediaExtension(audioMime)}`}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <Download className="h-4 w-4" /> Download dub
            </a>
          )}
          {audioUrl && !mp3Url && (
            <Button variant="outline" onClick={exportDubMp3} disabled={mp3Busy}>
              {mp3Busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {mp3Busy ? "Encoding MP3…" : "Dub audio MP3"}
            </Button>
          )}
          {mp3Url && (
            <a
              href={mp3Url}
              download={`${(file?.name ?? "dub").replace(/\.[^.]+$/, "")}.${language}.mp3`}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <Download className="h-4 w-4" /> Download MP3
            </a>
          )}
          {transcript && (
            <Button
              variant="outline"
              onClick={() =>
                downloadText(
                  transcript,
                  `${file?.name.replace(/\.[^.]+$/, "") ?? "dub"}.transcript.txt`,
                )
              }
            >
              <Download />
              Transcript TXT
            </Button>
          )}
          {translated && (
            <Button
              variant="outline"
              onClick={() =>
                downloadText(
                  translated,
                  `${file?.name.replace(/\.[^.]+$/, "") ?? "dub"}.${language}.txt`,
                )
              }
            >
              <Download />
              Translation TXT
            </Button>
          )}
          {isVideoInput && audioUrl && !muxedUrl && !muxing && (
            <Button
              variant="outline"
              onClick={muxDubIntoVideo}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <Wand2 className="h-4 w-4" /> Export dubbed video
            </Button>
          )}
          {isVideoInput && audioUrl && !muxing && (
            <div className="flex w-full flex-wrap items-center gap-4 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  checked={keepBackground}
                  onChange={(e) => setKeepBackground(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Keep original audio under the dub
              </label>
              {keepBackground && (
                <label className="flex min-w-48 flex-1 items-center gap-2 text-xs text-muted-foreground">
                  <Volume2 className="h-3.5 w-3.5 shrink-0" />
                  <input
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.05}
                    value={bgVolume}
                    onChange={(e) => setBgVolume(Number(e.target.value))}
                    className="w-full accent-primary"
                    aria-label="Original audio volume in the mix"
                  />
                  <span className="tabular-nums">{Math.round(bgVolume * 100)}%</span>
                </label>
              )}
            </div>
          )}
          {muxing && (
            <span className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Muxing video… {muxProgress}%
            </span>
          )}
          {muxing && (
            <Button
              variant="outline"
              onClick={() => {
                muxAbortRef.current?.abort();
                muxEncoderRef.current?.terminate();
              }}
            >
              <Square />
              Cancel export
            </Button>
          )}
          {muxedUrl && (
            <a
              href={muxedUrl}
              download={`${(file?.name ?? "dub").replace(/\.[^.]+$/, "")}.${language}.mp4`}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <Download className="h-4 w-4" /> Download dubbed video
            </a>
          )}
          {lipSyncOutputUrl && (
            <a
              href={lipSyncOutputUrl}
              download
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
            >
              <Download className="h-4 w-4" /> Lip-synced MP4
            </a>
          )}
        </div>
      </section>

      {/* Job progress */}
      <section className="border-t border-border py-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Job progress</h2>
          {(() => {
            const total = steps.length || 1;
            const done = steps.filter((s) => s.status === "done" || s.status === "skipped").length;
            const overall = Math.round((done / total) * 100);
            return (
              <span className="text-xs tabular-nums text-muted-foreground">
                {done}/{total} · {overall}%{running ? " · running" : ""}
              </span>
            );
          })()}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-gold transition-all"
            style={{
              width: `${Math.round((steps.filter((s) => s.status === "done" || s.status === "skipped").length / (steps.length || 1)) * 100)}%`,
            }}
          />
        </div>
        <ol className="space-y-2">
          {steps.map((s, i) => (
            <li
              key={s.id}
              className="flex items-start gap-3 rounded-lg border border-border/60 bg-background/40 p-3"
            >
              <StepIcon status={s.status} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-medium">
                    {i + 1}. {s.label}
                  </div>
                  <StatusBadge status={s.status} />
                </div>
                {s.progress && (
                  <div className="mt-0.5 text-xs text-muted-foreground truncate">{s.progress}</div>
                )}
                {typeof s.pct === "number" && s.status === "running" && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${s.pct}%` }}
                    />
                  </div>
                )}
                {s.error && s.status === "error" && (
                  <div className="mt-1 text-xs text-destructive">{s.error}</div>
                )}
              </div>
              {!running &&
                (s.status === "error" || s.status === "paused" || s.status === "done") && (
                  <div className="flex gap-1">
                    {(s.status === "error" || s.status === "paused" || s.status === "done") && (
                      <Button
                        variant="outline"
                        onClick={() => handleRetryStep(s.id)}
                        title="Re-run this step (and downstream)"
                        className="rounded-md border border-border p-1.5 text-xs hover:bg-muted"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    {s.status === "error" && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          updateStep(s.id, {
                            status: "skipped",
                            error: undefined,
                            progress: "Skipped",
                          })
                        }
                        title="Skip this step"
                        className="rounded-md border border-border p-1.5 text-xs hover:bg-muted"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                )}
            </li>
          ))}
        </ol>
      </section>

      {(audioUrl || muxedUrl) && (
        <section className="border-t border-border py-5 space-y-3">
          <h2 className="text-lg font-semibold">Preview</h2>
          {muxedUrl ? (
            <video controls src={muxedUrl} className="w-full rounded-md border border-border" />
          ) : audioUrl ? (
            <audio controls src={audioUrl} className="w-full" />
          ) : null}
        </section>
      )}

      {(transcript || translated) && (
        <details className="border-t border-border py-5">
          <summary className="cursor-pointer text-sm font-medium">
            Show transcript & translation
          </summary>
          <div className="mt-3 space-y-3 text-xs text-muted-foreground">
            {transcript && (
              <div>
                <div className="mb-1 font-medium text-foreground">Source transcript</div>
                <Textarea
                  aria-label="Edit source transcript"
                  value={transcript}
                  disabled={running || muxing}
                  onChange={(e) => {
                    setTranscript(e.target.value);
                    transcriptRef.current = e.target.value;
                    setAudioUrl(null);
                    dubBlobRef.current = null;
                    setMuxedUrl(null);
                    // Manual edits drop the old cue timestamps — the dub
                    // falls back to one continuous track until re-run.
                    setSrt("");
                    srtRef.current = "";
                    setCues([]);
                    cuesRef.current = [];
                    setSteps((prev) =>
                      prev.map((step) =>
                        step.id === "transcribe"
                          ? { ...step, status: "done" }
                          : { ...step, status: "pending", error: undefined },
                      ),
                    );
                  }}
                  rows={8}
                  dir="auto"
                />
              </div>
            )}
            {translated && translated !== transcript && (
              <div>
                <div className="mb-1 font-medium text-foreground">Translated ({language})</div>
                <pre className="whitespace-pre-wrap break-words">{translated}</pre>
              </div>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

type DubTab = "quick" | "characters";

const DUB_MODES: Array<{
  id: DubTab;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "quick",
    label: "Quick Dub",
    hint: "One AI voice for the whole video — transcribe, translate, re-voice, download.",
    icon: Rocket,
  },
  {
    id: "characters",
    label: "Multi-Character Studio",
    hint: "Detect every speaker, cast a different voice per character, review each line.",
    icon: Users2,
  },
];

/** Unified AI Dubbing page: Quick Dub + Multi-Character Studio in one place. */
function UnifiedDubPage() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const active: DubTab = tab === "characters" ? "characters" : "quick";
  const [guideOpen, setGuideOpen] = useState(false);

  // Show the built-in guide once per device.
  useEffect(() => {
    try {
      if (!localStorage.getItem("subtitleos.ai-dub.guide-v1")) {
        localStorage.setItem("subtitleos.ai-dub.guide-v1", "1");
        setGuideOpen(true);
      }
    } catch {
      /* private mode — skip the first-run guide */
    }
  }, []);

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-2xl font-semibold">
              <Mic className="size-6 text-primary" />
              AI Dubbing
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Automatic dubbing with AI — pick a single voice or cast one per character. Your own
              live recording lives in Movie Dubbing.
            </p>
          </div>
          <Button variant="outline" onClick={() => setGuideOpen(true)} className="shrink-0">
            <CircleHelp className="size-4" /> How it works
          </Button>
        </header>

        {/* Mode switcher */}
        <div
          role="tablist"
          aria-label="AI dubbing mode"
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {DUB_MODES.map((mode) => {
            const selected = active === mode.id;
            return (
              <button
                key={mode.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => {
                  if (!selected) {
                    void navigate({ to: "/dub", search: { tab: mode.id }, replace: true });
                  }
                }}
                className={`rounded-xl border-2 p-3 text-left transition-colors ${
                  selected
                    ? "border-foreground bg-card shadow-[2px_2px_0_var(--ink)]"
                    : "border-border bg-card/40 hover:border-foreground/40"
                }`}
              >
                <span className="flex items-center gap-2 text-sm font-bold">
                  <mode.icon className="size-4 text-primary" />
                  {mode.label}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">{mode.hint}</span>
              </button>
            );
          })}
        </div>

        <div key={active} className="studio-tab-panel">
          {active === "quick" ? <QuickDubPanel /> : <MultiCharacterPanel />}
        </div>

        <AiDubGuideDialog open={guideOpen} onOpenChange={setGuideOpen} />
      </div>
    </AppShell>
  );
}

function StepIcon({ status }: { status: StepStatus }) {
  if (status === "done") return <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />;
  if (status === "error") return <XCircle className="h-5 w-5 text-destructive shrink-0" />;
  if (status === "running")
    return <Loader2 className="h-5 w-5 animate-spin text-primary shrink-0" />;
  if (status === "paused") return <Pause className="h-5 w-5 text-amber-500 shrink-0" />;
  if (status === "skipped")
    return <SkipForward className="h-5 w-5 text-muted-foreground shrink-0" />;
  return <Circle className="h-5 w-5 text-muted-foreground/60 shrink-0" />;
}

function StatusBadge({ status }: { status: StepStatus }) {
  const map: Record<StepStatus, string> = {
    pending: "bg-muted text-muted-foreground",
    running: "bg-primary/15 text-primary",
    done: "bg-emerald-500/15 text-emerald-600",
    error: "bg-destructive/15 text-destructive",
    skipped: "bg-muted text-muted-foreground",
    paused: "bg-amber-500/15 text-amber-600",
  };
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${map[status]}`}>
      {status}
    </span>
  );
}

async function blobToBase64(b: Blob): Promise<string> {
  const buf = await b.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}
function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type: mime });
}
