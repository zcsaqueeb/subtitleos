import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Play,
  Lock,
  LockOpen,
  Trash2,
  Plus,
  Wand2,
  RefreshCw,
  Users2,
  Languages,
  Download,
  CheckSquare,
  Square,
  Upload,
  Video,
  Loader2,
  AudioLines,
  Mic,
  Circle,
  CheckCircle2,
  Paperclip,
  MonitorPlay,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { BackButton } from "@/components/back-button";
import {
  getDubProject,
  updateDubCharacter,
  addDubCharacter,
  deleteDubCharacter,
  deleteDubProject,
  updateDubLine,
  addDubLine,
  deleteDubLine,
  renderDubLine,
  renderDubProject,
  translateDubProject,
  exportDubProject,
  validateDubProject,
  getDubProgress,
  updateDubProjectMeta,
  setDubLineAudio,
  setDubLineAudioMeta,
} from "@/lib/dub-projects-client";
import { previewVoice, createLipSyncUpload, startLipSync, pollLipSync } from "@/lib/dub.functions";
import {
  CHARACTER_TYPES,
  EMOTIONS,
  labelForType,
  defaultVoiceForType,
} from "@/lib/dub-character-types";
import { VOICE_GROUPS, ALL_VOICE_OPTIONS, findVoiceOption, voiceLabel } from "@/lib/dub-voices";
import { STYLE_PRESETS } from "@/lib/translation/style-presets";
import {
  getUserElevenLabsKey,
  getUserSyncSoKey,
  getUserOpenAiKey,
  useUserConnectorsVersion,
} from "@/lib/user-connectors";
import {
  saveCloneSample,
  hasCloneSample,
  synthesizeBrowser,
  blobToDataUrl,
} from "@/lib/browser-clone";
import { measureAudioMs } from "@/lib/audio-measure";
import { mixdownDubTrack } from "@/lib/dub-mixdown";
import { initializeEncoder, runEncoder } from "@/lib/browser-encoder";
import { createMicRecorder, countdown, type MicRecorderHandle } from "@/lib/dub-own-voice";
import {
  deleteProjectVideo,
  getProjectVideo,
  getProjectVideoName,
  hasProjectVideo,
  saveProjectVideo,
} from "@/lib/dub-video-store";

export const Route = createFileRoute("/_authenticated/dub/projects_/$id")({
  head: () => ({
    meta: [
      {
        name: "description",
        content: "Edit character voices, review dialogue, and manage a SubtitleOS dubbing project.",
      },
      { property: "og:title", content: "Dubbing Project \u2014 SubtitleOS" },
      {
        property: "og:description",
        content: "Edit character voices, review dialogue, and manage a SubtitleOS dubbing project.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "Dubbing Project — SubtitleOS" },
    ],
  }),
  component: DubProjectPage,
  errorComponent: ({ error, reset }) => (
    <AppShell>
      <div className="mx-auto max-w-3xl p-6">
        <BackButton />
        <p className="text-sm text-destructive">
          Error: {String((error as { message?: string })?.message ?? error)}
        </p>
        <Button
          variant="outline"
          onClick={() => reset()}
          className="mt-3 rounded-md border px-3 py-1.5 text-xs"
        >
          Retry
        </Button>
      </div>
    </AppShell>
  ),
  notFoundComponent: () => (
    <AppShell>
      <div className="mx-auto max-w-3xl p-6">
        <BackButton />
        <p className="text-sm">Project not found.</p>
      </div>
    </AppShell>
  ),
});

function DubProjectPage() {
  const { id } = Route.useParams();
  const router = useRouter();
  // Re-render when connector keys hydrate (async decrypt at startup) or change.
  useUserConnectorsVersion();
  const fetchProject = getDubProject;
  const {
    data,
    isLoading,
    refetch,
    error: projectError,
  } = useQuery({
    queryKey: ["dub-project", id],
    queryFn: () => fetchProject({ data: { projectId: id } }),
  });
  const updateChar = updateDubCharacter;
  const addChar = addDubCharacter;
  const delChar = deleteDubCharacter;
  const updateLine = updateDubLine;
  const renderLine = renderDubLine;
  const renderAll = renderDubProject;
  const translateAll = translateDubProject;
  const exportAll = exportDubProject;
  const validate = validateDubProject;
  const getProgress = getDubProgress;
  const saveAudioMeta = setDubLineAudioMeta;
  const removeProject = deleteDubProject;
  const preview = useServerFn(previewVoice);

  const [operationError, setOperationError] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [renderingIds, setRenderingIds] = useState<Set<string>>(new Set());

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [targetLang, setTargetLang] = useState<string>("");
  const [stylePreset, setStylePreset] = useState<string>("dub");
  const [search, setSearch] = useState("");
  const [filterChar, setFilterChar] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<
    "all" | "missing_tx" | "missing_audio" | "unassigned" | "needs_review"
  >("all");
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Sequential dialogue playback (reads the whole script in timing order)
  const [playingDialogue, setPlayingDialogue] = useState(false);
  const [playingLineId, setPlayingLineId] = useState<string | null>(null);
  const dialogueStopRef = useRef(false);
  const dialogueTimerRef = useRef<number | null>(null);
  const dialogueAudioRef = useRef<HTMLAudioElement | null>(null);

  // Inline "add line" form
  const [showAddLine, setShowAddLine] = useState(false);
  const [newLineChar, setNewLineChar] = useState("");
  const [newLineText, setNewLineText] = useState("");
  const [newLineTranslated, setNewLineTranslated] = useState("");

  useEffect(() => {
    if (data?.project) {
      setTargetLang(data.project.target_lang ?? "");
      setStylePreset(data.project.style_preset ?? "dub");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.project?.id]);

  const characters = data?.characters ?? [];
  const lines = data?.lines ?? [];
  const charById = useMemo(() => new Map(characters.map((c: any) => [c.id, c])), [characters]);
  const colorForChar = (cid?: string | null) => {
    if (!cid) return "hsl(0 0% 60%)";
    let h = 0;
    for (let i = 0; i < cid.length; i++) h = (h * 31 + cid.charCodeAt(i)) >>> 0;
    return `hsl(${h % 360} 70% 55%)`;
  };
  const visibleLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lines.filter((l: any) => {
      if (filterChar === "unassigned" && l.character_id) return false;
      if (filterChar !== "all" && filterChar !== "unassigned" && l.character_id !== filterChar)
        return false;
      if (filterStatus === "missing_tx" && l.translated_text) return false;
      if (filterStatus === "missing_audio" && l.audio_url) return false;
      if (filterStatus === "unassigned" && l.character_id) return false;
      if (filterStatus === "needs_review" && l.reviewed) return false;
      if (q) {
        const hay = `${l.text ?? ""} ${l.translated_text ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lines, search, filterChar, filterStatus]);

  // Review & preview statistics — drives the review panel and its per-character
  // readiness table.
  const review = useMemo(() => {
    const total = lines.length;
    let rendered = 0;
    let missingAudio = 0;
    let missingTx = 0;
    let unassigned = 0;
    let overflow = 0;
    let reviewed = 0;
    const byChar = new Map<
      string,
      { name: string; lines: number; rendered: number; reviewed: number }
    >();
    for (const l of lines as any[]) {
      const hasAudio = !!l.audio_url;
      if (hasAudio) rendered++;
      else missingAudio++;
      if (!l.translated_text) missingTx++;
      if (!l.character_id) unassigned++;
      if (
        l.rendered_ms != null &&
        l.start_ms != null &&
        l.end_ms != null &&
        l.rendered_ms - (l.end_ms - l.start_ms) > 400
      )
        overflow++;
      if (l.reviewed) reviewed++;
      const key = l.character_id ?? "__none";
      const entry =
        byChar.get(key) ??
        ({
          name: charById.get(l.character_id)?.name ?? "Unassigned",
          lines: 0,
          rendered: 0,
          reviewed: 0,
        } as any);
      entry.lines++;
      if (hasAudio) entry.rendered++;
      if (l.reviewed) entry.reviewed++;
      byChar.set(key, entry);
    }
    return {
      total,
      rendered,
      missingAudio,
      missingTx,
      unassigned,
      overflow,
      reviewed,
      needsReview: total - reviewed,
      byChar: Array.from(byChar.entries()).map(([id, v]) => ({ id, ...v })),
      ready: total > 0 && missingAudio === 0,
    };
  }, [lines, charById]);

  const { data: validation, refetch: refetchValidation } = useQuery({
    queryKey: ["dub-validation", id],
    queryFn: () => validate({ data: { projectId: id } }),
    enabled: !!data?.project,
    refetchOnWindowFocus: false,
  });

  const [bulkBusy, setBulkBusyState] = useState(false);
  const setBulkBusy = (b: boolean) => setBulkBusyState(b);
  const { data: progress } = useQuery({
    queryKey: ["dub-progress", id],
    queryFn: () => getProgress({ data: { projectId: id } }),
    enabled: bulkBusy,
    refetchInterval: bulkBusy ? 1000 : false,
  });

  async function saveChar(id: string, patch: any) {
    try {
      await updateChar({ data: { characterId: id, ...patch } });
      await refetch();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : "Could not save character.");
    }
  }
  async function saveLine(id: string, patch: any) {
    try {
      await updateLine({ data: { lineId: id, ...patch } });
      await refetch();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : "Could not save dialogue.");
    }
  }
  async function playPreview(voiceId: string, voiceProvider?: string) {
    if (previewBusy) return;
    setPreviewBusy(true);
    const sampleText = "Hello! This is a short preview of how this voice will sound in your dub.";
    try {
      const isEleven = (voiceProvider ?? "openai") === "elevenlabs";
      const r = await preview({
        data: {
          voice: isEleven ? "alloy" : voiceId || "alloy",
          clonedVoiceId: isEleven ? voiceId : undefined,
          language: data?.project?.target_lang ?? "en",
          userElevenLabsKey: isEleven ? getUserElevenLabsKey() : undefined,
          userOpenAiKey: isEleven ? undefined : getUserOpenAiKey(),
        },
      });
      const audio = new Audio(`data:${r.mime};base64,${r.base64}`);
      audioRef.current?.pause();
      audioRef.current = audio;
      await audio.play();
    } catch (serverError: any) {
      // No key / no built-in credits for this session: fall back to the free
      // on-device engine so the pipeline is still testable (clearly labeled).
      try {
        const blob = await synthesizeBrowser({ text: sampleText });
        const audio = new Audio(URL.createObjectURL(blob));
        audioRef.current?.pause();
        audioRef.current = audio;
        await audio.play();
        toast.message("On-device sample", {
          description:
            "Approximate voice — add your ElevenLabs key in Connectors to hear the real actor.",
        });
      } catch {
        setOperationError(serverError?.message ?? "Preview failed");
      }
    } finally {
      setPreviewBusy(false);
    }
  }
  async function playLine(url: string) {
    audioRef.current?.pause();
    const audio = new Audio(url);
    audioRef.current = audio;
    try {
      await audio.play();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : "Could not play dialogue.");
    }
  }

  function cleanupDialogue() {
    setPlayingDialogue(false);
    setPlayingLineId(null);
    dialogueAudioRef.current?.pause();
    dialogueAudioRef.current = null;
    if (dialogueTimerRef.current != null) {
      clearTimeout(dialogueTimerRef.current);
      dialogueTimerRef.current = null;
    }
  }

  /** Play every rendered line back in timeline order, keeping the script's pauses. */
  function playDialogue() {
    const queue = [...lines]
      .filter((l: any) => l.audio_url && l.start_ms != null)
      .sort((a: any, b: any) => a.start_ms - b.start_ms);
    if (!queue.length) {
      toast.error("Render some timed lines first — nothing to play yet.");
      return;
    }
    audioRef.current?.pause();
    dialogueStopRef.current = false;
    setPlayingDialogue(true);
    // Virtual clock anchored at the first cue so the original pacing is kept.
    const t0 = performance.now() - queue[0].start_ms;
    let idx = 0;
    const next = () => {
      if (dialogueStopRef.current) {
        cleanupDialogue();
        return;
      }
      if (idx >= queue.length) {
        cleanupDialogue();
        return;
      }
      const line = queue[idx++];
      const waitMs = Math.max(0, t0 + line.start_ms - performance.now());
      dialogueTimerRef.current = window.setTimeout(() => {
        if (dialogueStopRef.current) {
          cleanupDialogue();
          return;
        }
        setPlayingLineId(line.id);
        const audio = new Audio(line.audio_url);
        dialogueAudioRef.current = audio;
        audio.onended = () => {
          if (!dialogueStopRef.current) next();
        };
        audio.play().catch(() => next());
        document
          .getElementById(`dub-line-${line.id}`)
          ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, waitMs);
    };
    next();
  }

  function stopDialogue() {
    dialogueStopRef.current = true;
    cleanupDialogue();
  }

  async function handleAddLine() {
    if (!newLineText.trim()) {
      toast.error("Write the line text first.");
      return;
    }
    if (!newLineChar) {
      toast.error("Pick a character for the line.");
      return;
    }
    try {
      await addDubLine({
        data: {
          projectId: id,
          characterId: newLineChar,
          text: newLineText,
          translatedText: newLineTranslated.trim() || null,
        },
      });
      setNewLineText("");
      setNewLineTranslated("");
      setShowAddLine(false);
      await refetch();
      refetchValidation();
      toast.success("Line added — render it to hear the voice.");
    } catch (e: any) {
      setOperationError(e?.message ?? "Could not add the line.");
    }
  }

  async function handleDeleteLine(lineId: string) {
    if (!confirm("Delete this dialogue line? Its rendered audio is removed too.")) return;
    try {
      await deleteDubLine({ data: { lineId } });
      await refetch();
      refetchValidation();
      toast.success("Line deleted.");
    } catch (e: any) {
      setOperationError(e?.message ?? "Could not delete the line.");
    }
  }

  // Review pass: mark every rendered line (optionally only the visible ones)
  // as listened-to/approved so the review panel tracks real progress.
  async function setReviewFlags(lineIds: string[], reviewed: boolean, quiet = false) {
    try {
      for (const lineId of lineIds) {
        await updateLine({ data: { lineId, reviewed } });
      }
      await refetch();
      if (!quiet) {
        toast.success(
          reviewed
            ? `Marked ${lineIds.length} line${lineIds.length === 1 ? "" : "s"} reviewed.`
            : `Review cleared on ${lineIds.length} line${lineIds.length === 1 ? "" : "s"}.`,
        );
      }
    } catch (e: any) {
      setOperationError(e?.message ?? "Could not update the review state.");
    }
  }
  // Decode rendered audio and persist the true duration so the validation
  // gate judges real clip lengths instead of a text-based estimate.
  async function measureAndPersist(lineIds: string[], projectData?: { lines?: any[] }) {
    const source = projectData?.lines ?? lines;
    let measured = 0;
    for (const lineId of lineIds) {
      try {
        const line = source.find((l: any) => l.id === lineId);
        if (!line?.audio_url) continue;
        const ms = await measureAudioMs(line.audio_url);
        if (ms > 0) {
          await saveAudioMeta({ data: { lineId, renderedMs: ms } });
          measured++;
        }
      } catch {
        /* keep the text-based estimate for this line */
      }
    }
    return measured;
  }

  async function renderOne(lineId: string) {
    setRenderingIds((s) => new Set(s).add(lineId));
    try {
      const line = lines.find((l: any) => l.id === lineId);
      const character = line ? (charById.get(line.character_id) as any) : null;
      const text = (line?.translated_text ?? line?.text ?? "").toString();
      const useOnDevice =
        character?.clone_provider === "browser" ||
        (!!character && !getUserElevenLabsKey() && !getUserOpenAiKey());
      if (useOnDevice) {
        // Client-side, on-device synthesis via @huggingface/transformers.
        if (!text.trim()) throw new Error("Empty line");
        if (character?.clone_provider !== "browser") {
          toast.message("Rendering with the free on-device voice", {
            description:
              "Add your OpenAI or ElevenLabs key in Settings → Connectors to use the character's cloud voice.",
          });
        }
        const blob = await synthesizeBrowser({ text, characterId: character.id });
        const dataUrl = await blobToDataUrl(blob);
        await setDubLineAudio(lineId, dataUrl);
        const { data: fresh } = await refetch();
        await measureAndPersist([lineId], fresh);
        refetchValidation();
      } else {
        await renderLine({
          data: {
            lineId,
            userElevenLabsKey: getUserElevenLabsKey(),
            userOpenAiKey: getUserOpenAiKey(),
          },
        });
        const { data: fresh } = await refetch();
        await measureAndPersist([lineId], fresh);
        refetchValidation();
      }
    } catch (e: any) {
      setOperationError(e?.message ?? "Render failed");
    } finally {
      setRenderingIds((s) => {
        const n = new Set(s);
        n.delete(lineId);
        return n;
      });
    }
  }
  async function renderProject(onlyMissing: boolean, lineIds?: string[]) {
    setBulkBusy(true);
    try {
      const noCloudKeys = !getUserElevenLabsKey() && !getUserOpenAiKey();
      // Server fn doesn't accept lineIds; fallback: render individually for selection subset
      if (lineIds && lineIds.length) {
        let done = 0,
          failed = 0;
        const okIds: string[] = [];
        for (const lineId of lineIds) {
          try {
            const line = lines.find((l: any) => l.id === lineId);
            const character = line ? (charById.get(line.character_id) as any) : null;
            if (noCloudKeys && character?.clone_provider !== "browser") {
              const text = (line?.translated_text ?? line?.text ?? "").toString();
              const blob = await synthesizeBrowser({ text, characterId: character?.id });
              const dataUrl = await blobToDataUrl(blob);
              await setDubLineAudio(lineId, dataUrl);
              done++;
              okIds.push(lineId);
              continue;
            }
            await renderLine({
              data: {
                lineId,
                userElevenLabsKey: getUserElevenLabsKey(),
                userOpenAiKey: getUserOpenAiKey(),
              },
            });
            done++;
            okIds.push(lineId);
          } catch (error) {
            failed++;
            setOperationError(error instanceof Error ? error.message : "Line rendering failed.");
            break;
          }
        }
        const { data: fresh } = await refetch();
        await measureAndPersist(okIds, fresh);
        refetchValidation();
        toast.success(
          `Rendered ${done}/${lineIds.length}${failed ? `, ${failed} failed` : ""}${noCloudKeys && done ? " (on-device voice)" : ""}.`,
        );
      } else if (noCloudKeys) {
        // No cloud keys: render every pending line on-device, one at a time.
        const targets = (lines as any[]).filter((l) => !onlyMissing || !l.audio_url);
        let done = 0;
        const okIds: string[] = [];
        for (const line of targets) {
          try {
            const character = charById.get(line.character_id) as any;
            const text = (line.translated_text ?? line.text ?? "").toString();
            if (!text.trim()) continue;
            const blob = await synthesizeBrowser({ text, characterId: character?.id });
            const dataUrl = await blobToDataUrl(blob);
            await setDubLineAudio(line.id, dataUrl);
            done++;
            okIds.push(line.id);
            setBulkBusy(true);
          } catch {
            /* skip this line */
          }
        }
        const { data: fresh } = await refetch();
        await measureAndPersist(okIds, fresh);
        refetchValidation();
        toast.success(
          done
            ? `Rendered ${done}/${targets.length} lines with the free on-device voice.`
            : "No lines were rendered — record voice samples or add a cloud key.",
        );
      } else {
        const r = await renderAll({
          data: {
            projectId: id,
            onlyMissing,
            userElevenLabsKey: getUserElevenLabsKey(),
            userOpenAiKey: getUserOpenAiKey(),
          },
        });
        const { data: fresh } = await refetch();
        const renderedIds: string[] = (r as any)?.renderedIds ?? [];
        const measured = await measureAndPersist(renderedIds, fresh);
        refetchValidation();
        toast.success(
          `Rendered ${r.rendered}/${r.total} lines${r.failed ? `, ${r.failed} failed` : ""}${measured ? ` · ${measured} durations verified` : ""}.`,
        );
      }
    } catch (e: any) {
      setOperationError(e?.message ?? "Render failed");
    } finally {
      setBulkBusy(false);
    }
  }
  async function translateProject(onlyMissing: boolean, lineIds?: string[]) {
    if (!targetLang) {
      toast.error("Set a target language first.");
      return;
    }
    setBulkBusy(true);
    try {
      const r = await translateAll({
        data: {
          projectId: id,
          lineIds,
          targetLang,
          stylePreset,
          sourceLang: data?.project?.source_lang ?? undefined,
          onlyMissing,
        },
      });
      toast.success(
        `Translated ${r.translated}/${r.total} lines${r.failed ? `, ${r.failed} failed` : ""}.`,
      );
      await refetch();
      refetchValidation();
    } catch (e: any) {
      setOperationError(e?.message ?? "Translation failed");
    } finally {
      setBulkBusy(false);
    }
  }
  function downloadBlob(name: string, data: string, mime: string) {
    const blob = new Blob([data], { type: mime });
    downloadBlobFile(name, blob);
  }
  function downloadBlobFile(name: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function exportProject(useTranslation: boolean) {
    setBulkBusy(true);
    try {
      const r = await exportAll({ data: { projectId: id, useTranslation } });
      const base = (data?.project?.name || "dub-project").replace(/[^a-z0-9-_]+/gi, "_");
      downloadBlob(
        `${base}.${useTranslation ? "translated" : "source"}.srt`,
        r.srt,
        "application/x-subrip",
      );
      downloadBlob(
        `${base}.manifest.json`,
        JSON.stringify(r.manifest, null, 2),
        "application/json",
      );
      toast.success("Exported SRT + audio manifest.");
    } catch (e: any) {
      setOperationError(e?.message ?? "Export failed");
    } finally {
      setBulkBusy(false);
    }
  }
  // Real audio processing: build the finished dub track on the project's
  // timeline (all rendered characters, peak-normalized) as a downloadable WAV.
  const [mixState, setMixState] = useState<{ pct: number; msg: string } | null>(null);
  async function exportDubTrack() {
    const timedLines = lines.filter(
      (l: any) => l.audio_url && l.start_ms != null && l.end_ms != null,
    );
    if (!timedLines.length) {
      toast.error("Render some timed dialogue first — nothing to mix yet.");
      return;
    }
    setBulkBusy(true);
    setMixState({ pct: 0, msg: "Preparing timeline…" });
    try {
      const res = await mixdownDubTrack(
        timedLines.map((l: any) => ({
          idx: l.idx,
          start_ms: l.start_ms,
          end_ms: l.end_ms,
          audio_url: l.audio_url,
        })),
        { onProgress: (pct, msg) => setMixState({ pct, msg }) },
      );
      const base = (data?.project?.name || "dub-project").replace(/[^a-z0-9-_]+/gi, "_");
      downloadBlobFile(`${base}.dub-track.wav`, res.blob);
      toast.success(
        `Dub track exported (${res.mixedLines} lines mixed${res.skippedLines ? `, ${res.skippedLines} untimed skipped` : ""}).`,
      );
    } catch (e: any) {
      setOperationError(e?.message ?? "Mixdown failed");
    } finally {
      setBulkBusy(false);
      setMixState(null);
    }
  }
  function toggleSelect(lineId: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(lineId)) n.delete(lineId);
      else n.add(lineId);
      return n;
    });
  }
  function toggleSelectAll() {
    setSelected((s) => {
      const visIds = visibleLines.map((l: any) => l.id);
      const allSelected = visIds.every((id: string) => s.has(id));
      const next = new Set(s);
      if (allSelected) {
        for (const id of visIds) next.delete(id);
      } else {
        for (const id of visIds) next.add(id);
      }
      return next;
    });
  }

  useEffect(
    () => () => {
      audioRef.current?.pause();
      dialogueStopRef.current = true;
      if (dialogueTimerRef.current != null) clearTimeout(dialogueTimerRef.current);
      dialogueAudioRef.current?.pause();
    },
    [],
  );

  if (projectError)
    return (
      <AppShell>
        <div className="p-6 space-y-3">
          <BackButton />
          <p role="alert" className="text-sm text-destructive">
            {projectError.message}
          </p>
          <Button variant="outline" onClick={() => refetch()}>
            Retry project
          </Button>
        </div>
      </AppShell>
    );
  if (isLoading)
    return (
      <AppShell>
        <div className="p-6 text-sm text-muted-foreground">Loading project…</div>
      </AppShell>
    );

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl space-y-6">
        <BackButton />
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
        <header
          className="relative overflow-hidden rounded-2xl border border-primary/40 p-5"
          style={{
            background:
              "radial-gradient(ellipse at top right, color-mix(in oklab, var(--primary) 28%, transparent), transparent 60%), linear-gradient(135deg, var(--card), var(--background))",
          }}
        >
          <div className="absolute right-4 top-4 hidden sm:flex -space-x-2 opacity-80">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-8 w-8 rounded-full border-2 border-card bg-gradient-to-br from-primary/70 to-primary/30 ring-1 ring-primary/40"
              />
            ))}
          </div>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary ring-1 ring-primary/40">
                <Users2 className="h-6 w-6" />
              </div>
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
                  Multi-Character Studio · Timeline
                </div>
                <h1 className="mt-1 font-display text-3xl leading-tight">{data?.project?.name}</h1>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-md bg-muted px-2 py-0.5 font-medium">
                    {data?.project?.source_lang ?? "auto"} → {data?.project?.target_lang ?? "—"}
                  </span>
                  <span className="rounded-md bg-primary/15 px-2 py-0.5 font-medium text-primary">
                    {characters.length} characters
                  </span>
                  <span className="rounded-md bg-muted px-2 py-0.5 font-medium">
                    {lines.length} lines
                  </span>
                  <span className="rounded-md bg-muted px-2 py-0.5 font-medium capitalize">
                    {data?.project?.status}
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Per-character voices, emotions, and manual line-by-line editing. For one-shot
                  narrator dubs, use{" "}
                  <a href="/dub" className="text-gold underline underline-offset-2">
                    Voice Dubbing
                  </a>
                  .
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                onClick={() => renderProject(true)}
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                style={{ boxShadow: "var(--shadow-gold)" }}
              >
                <Wand2 className="h-4 w-4" /> {bulkBusy ? "Rendering…" : "Render missing"}
              </Button>
              <Button
                variant="outline"
                onClick={() => renderProject(false)}
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-sm hover:bg-accent disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4" /> Re-render all
              </Button>
              <Button
                variant="outline"
                title="Delete this project permanently"
                disabled={bulkBusy}
                onClick={async () => {
                  if (
                    !confirm(
                      `Delete project "${data?.project?.name}"? All characters, lines, audio and the stored video are removed. This cannot be undone.`,
                    )
                  )
                    return;
                  try {
                    await removeProject({ data: { projectId: id } });
                    await deleteProjectVideo(id);
                    toast.success("Project deleted.");
                    router.navigate({ to: "/dub", search: { tab: "characters" } });
                  } catch (e: any) {
                    setOperationError(e?.message ?? "Delete failed");
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-destructive/40 px-3 py-2 text-sm text-destructive hover:bg-destructive/10 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" /> Delete
              </Button>
            </div>
          </div>
        </header>

        {/* Live progress bar (during any bulk action) */}
        {bulkBusy && (
          <div className="rounded-2xl border border-gold/40 bg-card p-3">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium">
                {mixState
                  ? mixState.msg
                  : progress?.progress?.stage === "batch_done"
                    ? "Finalizing…"
                    : "Working…"}
                {!mixState && progress?.progress?.message ? ` · ${progress.progress.message}` : ""}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {mixState ? mixState.pct : (progress?.progress?.pct ?? 0)}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-gold transition-all"
                style={{ width: `${mixState ? mixState.pct : (progress?.progress?.pct ?? 0)}%` }}
              />
            </div>
          </div>
        )}

        {/* Validation gate */}
        {validation &&
          (() => {
            const v = validation;
            const tone = v.ok
              ? "border-emerald-500/40 bg-emerald-500/5"
              : v.missingLineIds.length
                ? "border-destructive/40 bg-destructive/5"
                : "border-amber-500/40 bg-amber-500/5";
            const chip = v.ok
              ? "bg-emerald-500/15 text-emerald-500"
              : v.missingLineIds.length
                ? "bg-destructive/15 text-destructive"
                : "bg-amber-500/15 text-amber-500";
            const label = v.ok
              ? "Ready to export"
              : v.missingLineIds.length
                ? "Incomplete"
                : "Warnings";
            return (
              <div className={`rounded-2xl border ${tone} p-3 text-xs`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 font-medium ${chip}`}>{label}</span>
                  <span className="text-muted-foreground">
                    {v.dubbedLines}/{v.totalLines} dubbed · drift {Math.round(v.driftMs)} ms
                    {v.unverifiedDurations > 0
                      ? ` · ${v.unverifiedDurations} duration${v.unverifiedDurations === 1 ? "" : "s"} not yet measured`
                      : ""}
                  </span>
                  {!v.ok && v.missingLineIds.length > 0 && (
                    <Button
                      variant="outline"
                      onClick={() => renderProject(true)}
                      disabled={bulkBusy}
                      className="ml-auto rounded-md border border-border px-2 py-1 hover:bg-accent disabled:opacity-50"
                    >
                      Fix {v.missingLineIds.length} missing
                    </Button>
                  )}
                </div>
                {!v.ok && v.issues.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {v.issues.slice(0, 3).map((i: any, k: number) => (
                      <li key={k}>{i.message}</li>
                    ))}
                    {v.issues.length > 3 && <li>+ {v.issues.length - 3} more…</li>}
                  </ul>
                )}
              </div>
            );
          })()}

        {/* Review & preview — the quality gate before export */}
        <ReviewPanel
          review={review}
          voiceLabelFor={(cid: string | null) => {
            const c = charById.get(cid) as any | undefined;
            if (!c) return "No voice";
            if (c.clone_provider === "browser") return "Your voice (on-device)";
            return voiceLabel(c.voice_id);
          }}
          playingDialogue={playingDialogue}
          onPlayDialogue={playDialogue}
          onStopDialogue={stopDialogue}
          onMarkVisibleReviewed={() =>
            setReviewFlags(
              visibleLines.filter((l: any) => l.audio_url).map((l: any) => l.id),
              true,
            )
          }
          onMarkAllReviewed={() =>
            setReviewFlags(
              lines.filter((l: any) => l.audio_url).map((l: any) => l.id),
              true,
            )
          }
          onResetReview={() =>
            setReviewFlags(
              lines.filter((l: any) => l.reviewed).map((l: any) => l.id),
              false,
            )
          }
          onFilterNeedsReview={() => {
            setFilterStatus("needs_review");
            document
              .getElementById("dub-lines-section")
              ?.scrollIntoView({ block: "start", behavior: "smooth" });
          }}
        />

        {/* Translation & Export toolbar */}
        <section className="rounded-2xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 text-xs">
              <Languages className="h-4 w-4 text-muted-foreground" />
              <label className="text-muted-foreground">Target</label>
              <input
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                placeholder="e.g. es, hi, ja"
                className="w-24 rounded-md border border-border bg-background px-2 py-1 focus:border-gold/60 focus:outline-none"
              />
              <label className="text-muted-foreground ml-2">Style</label>
              <select
                value={stylePreset}
                onChange={(e) => setStylePreset(e.target.value)}
                className="rounded-md border border-border bg-background px-2 py-1"
              >
                {STYLE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                onClick={() => translateProject(true)}
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                <Languages className="h-3.5 w-3.5" /> Translate missing
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  translateProject(false, selected.size ? Array.from(selected) : undefined)
                }
                disabled={bulkBusy}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                <Languages className="h-3.5 w-3.5" />{" "}
                {selected.size ? `Translate ${selected.size} selected` : "Re-translate all"}
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  renderProject(false, selected.size ? Array.from(selected) : undefined)
                }
                disabled={bulkBusy || !selected.size}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                <Wand2 className="h-3.5 w-3.5" /> Re-dub {selected.size || 0} selected
              </Button>
              <Button
                variant="outline"
                onClick={() => exportProject(true)}
                disabled={bulkBusy || !validation?.ok}
                title={
                  validation?.ok
                    ? ""
                    : (validation?.issues?.[0]?.message ??
                      "Complete all missing lines to enable export")
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" /> Export SRT + manifest
              </Button>
              <Button
                variant="outline"
                onClick={exportDubTrack}
                disabled={bulkBusy}
                title="Mix every rendered character onto the project timeline and download the finished dub track as WAV"
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
              >
                <AudioLines className="h-3.5 w-3.5" /> Export dub audio (WAV)
              </Button>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Translation is character-aware: each speaker keeps a consistent register and personality
            across the whole project. Selecting lines below scopes re-translate and re-dub to only
            those cues.
          </p>
        </section>

        {/* Character Voice Mapping */}
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-display text-lg flex items-center gap-2">
              <Users2 className="h-4 w-4" /> Character Voice Mapping
            </h2>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  const targets = characters.filter((c: any) => !c.locked);
                  if (!targets.length) {
                    toast.message("All characters are already locked.");
                    return;
                  }
                  await Promise.all(
                    targets.map((c: any) =>
                      updateChar({ data: { characterId: c.id, locked: true } }),
                    ),
                  );
                  toast.success(
                    `Locked ${targets.length} voice${targets.length === 1 ? "" : "s"}.`,
                  );
                  refetch();
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
              >
                <Lock className="h-3 w-3" /> Lock all
              </Button>
              <Button
                variant="outline"
                onClick={async () => {
                  const targets = characters.filter((c: any) => c.locked);
                  if (!targets.length) {
                    toast.message("No locked characters.");
                    return;
                  }
                  await Promise.all(
                    targets.map((c: any) =>
                      updateChar({ data: { characterId: c.id, locked: false } }),
                    ),
                  );
                  toast.success(
                    `Unlocked ${targets.length} voice${targets.length === 1 ? "" : "s"}.`,
                  );
                  refetch();
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
              >
                <LockOpen className="h-3 w-3" /> Unlock all
              </Button>
              <AddCharacterInline
                onAdd={async (name) => {
                  await addChar({ data: { projectId: id, name, character_type: "neutral" } });
                  refetch();
                }}
              />
            </div>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="text-left py-2">Character</th>
                  <th className="text-left py-2">Type</th>
                  <th className="text-left py-2">Clone provider</th>
                  <th className="text-left py-2">Voice</th>
                  <th className="text-left py-2 w-40">Actions</th>
                </tr>
              </thead>
              <tbody>
                {characters.map((c: any) => (
                  <Fragment key={c.id}>
                    <tr key={c.id} className="border-b border-border/40">
                      <td className="py-2 pr-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ background: colorForChar(c.id) }}
                          />
                          <input
                            defaultValue={c.name}
                            onBlur={(e) =>
                              e.target.value !== c.name && saveChar(c.id, { name: e.target.value })
                            }
                            className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 hover:border-border focus:border-gold/60 focus:outline-none"
                          />
                        </div>
                      </td>
                      <td className="py-2 pr-2">
                        <select
                          value={c.character_type}
                          disabled={c.locked}
                          onChange={(e) =>
                            saveChar(c.id, {
                              character_type: e.target.value,
                              voice_id: defaultVoiceForType(e.target.value),
                            })
                          }
                          className="rounded-md border border-border bg-background px-2 py-1 text-xs disabled:opacity-50"
                        >
                          {CHARACTER_TYPES.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 pr-2">
                        <CloneProviderCell
                          character={c}
                          onChange={(cp) => saveChar(c.id, { clone_provider: cp })}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <VoicePickerCell
                          character={c}
                          disabled={c.locked || c.clone_provider === "browser"}
                          onSave={(patch) => saveChar(c.id, patch)}
                        />
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-1">
                          <Button
                            variant="outline"
                            disabled={previewBusy || !c.voice_id}
                            title="Preview this voice actor"
                            onClick={() => c.voice_id && playPreview(c.voice_id, c.voice_provider)}
                            className="rounded-md border border-border p-1.5 hover:bg-accent"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="outline"
                            title={c.locked ? "Unlock" : "Lock voice"}
                            onClick={() => saveChar(c.id, { locked: !c.locked })}
                            className={`rounded-md border p-1.5 ${c.locked ? "border-gold/60 bg-gold/10 text-gold" : "border-border hover:bg-accent"}`}
                          >
                            {c.locked ? (
                              <Lock className="h-3.5 w-3.5" />
                            ) : (
                              <LockOpen className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          <Button
                            variant="outline"
                            title="Delete character"
                            onClick={async () => {
                              if (
                                !confirm(
                                  `Delete character "${c.name}"? Lines stay but become unassigned.`,
                                )
                              )
                                return;
                              await delChar({ data: { characterId: c.id } });
                              refetch();
                            }}
                            className="rounded-md border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                    <tr key={c.id + ":persona"} className="border-b border-border/60">
                      <td colSpan={5} className="pb-2 pl-6 pr-2">
                        <input
                          defaultValue={c.sample_line ?? ""}
                          placeholder="Persona brief (e.g. 'gruff detective, dry humor, low register') — used by translation & TTS instructions"
                          onBlur={(e) =>
                            e.target.value !== (c.sample_line ?? "") &&
                            saveChar(c.id, { sample_line: e.target.value || null })
                          }
                          className="w-full rounded-md border border-border/60 bg-background/40 px-2 py-1 text-xs italic text-muted-foreground focus:border-gold/60 focus:outline-none"
                        />
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Voices are persistent per character, chosen from the grouped catalogue of real voice
            actors (ElevenLabs multilingual characters, narrators, and standard voices). Once
            locked, "Re-render all" reuses the same voice. "Custom voice id…" accepts any ElevenLabs
            voice, including your cloned voices.
          </p>
        </section>

        {/* Lines */}
        <section id="dub-lines-section" className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg">Dialogue lines</h2>
            <div className="flex flex-wrap items-center gap-2">
              {playingDialogue ? (
                <Button
                  variant="outline"
                  onClick={stopDialogue}
                  title="Stop the read-through"
                  className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
                >
                  <Square className="h-3.5 w-3.5" /> Stop read-through
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={playDialogue}
                  title="Play every rendered line in timeline order, keeping the script's pauses"
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
                >
                  <Play className="h-3.5 w-3.5" /> Read dialogue
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setShowAddLine((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
              >
                <Plus className="h-3.5 w-3.5" /> Add line
              </Button>
              <Button
                variant="outline"
                onClick={toggleSelectAll}
                className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
              >
                {visibleLines.length > 0 && visibleLines.every((l: any) => selected.has(l.id)) ? (
                  <>
                    <CheckSquare className="h-3.5 w-3.5" /> Deselect visible
                  </>
                ) : (
                  <>
                    <Square className="h-3.5 w-3.5" /> Select visible
                  </>
                )}
                {selected.size > 0 && (
                  <span className="text-muted-foreground">({selected.size})</span>
                )}
              </Button>
            </div>
          </div>
          {showAddLine && (
            <div className="mt-3 space-y-2 rounded-xl border border-gold/50 bg-gold/5 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={newLineChar}
                  onChange={(e) => setNewLineChar(e.target.value)}
                  aria-label="Character for the new line"
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                >
                  <option value="">Pick a character…</option>
                  {characters.map((ch: any) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name} ({labelForType(ch.character_type)})
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-muted-foreground">
                  Timing is set automatically after the last timed line.
                </span>
              </div>
              <textarea
                value={newLineText}
                onChange={(e) => setNewLineText(e.target.value)}
                rows={2}
                dir="auto"
                aria-label="New line text"
                placeholder="Line text (source language)"
                className="w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:border-gold/60 focus:outline-none"
              />
              <input
                value={newLineTranslated}
                onChange={(e) => setNewLineTranslated(e.target.value)}
                dir="auto"
                aria-label="New line translation"
                placeholder="Translation (optional — Translate missing fills it)"
                className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm italic focus:border-gold/60 focus:outline-none"
              />
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={handleAddLine}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                >
                  <Plus className="h-3.5 w-3.5" /> Add line
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setShowAddLine(false)}
                  className="rounded-md border border-border px-3 py-1.5 text-xs"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-background/40 p-2 text-xs">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dialogue or translation…"
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 focus:border-gold/60 focus:outline-none"
            />
            <select
              value={filterChar}
              onChange={(e) => setFilterChar(e.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1"
            >
              <option value="all">All characters</option>
              <option value="unassigned">Unassigned</option>
              {characters.map((ch: any) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as any)}
              className="rounded-md border border-border bg-background px-2 py-1"
            >
              <option value="all">All status</option>
              <option value="missing_tx">Missing translation</option>
              <option value="missing_audio">Missing audio</option>
              <option value="unassigned">Unassigned character</option>
              <option value="needs_review">Needs review</option>
            </select>
            <span className="text-muted-foreground">
              {visibleLines.length}/{lines.length} shown
            </span>
            {(search || filterChar !== "all" || filterStatus !== "all") && (
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("");
                  setFilterChar("all");
                  setFilterStatus("all");
                }}
                className="rounded-md border border-border px-2 py-1 hover:bg-accent"
              >
                Reset
              </Button>
            )}
          </div>
          <div className="mt-3 space-y-2">
            {visibleLines.length === 0 && (
              <p className="rounded-xl border border-dashed border-border/60 p-4 text-center text-xs text-muted-foreground">
                No lines match the current filters.
              </p>
            )}
            {visibleLines.map((l: any) => {
              const c = charById.get(l.character_id) as any | undefined;
              const rendering = renderingIds.has(l.id);
              const isSel = selected.has(l.id);
              const isPlaying = playingLineId === l.id;
              const overflowMs =
                l.rendered_ms != null && l.start_ms != null && l.end_ms != null
                  ? Math.round(l.rendered_ms - (l.end_ms - l.start_ms))
                  : 0;
              return (
                <div
                  key={l.id}
                  id={`dub-line-${l.id}`}
                  className={`rounded-xl border p-3 ${
                    isPlaying
                      ? "border-gold bg-gold/10 shadow-[0_0_0_1px_var(--gold)]"
                      : isSel
                        ? "border-gold/60 bg-gold/5"
                        : "border-border"
                  }`}
                  style={{ borderLeftWidth: 3, borderLeftColor: colorForChar(l.character_id) }}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Button
                      variant="outline"
                      onClick={() => toggleSelect(l.id)}
                      title={isSel ? "Deselect" : "Select"}
                      className="rounded p-0.5 hover:bg-accent"
                    >
                      {isSel ? (
                        <CheckSquare className="h-3.5 w-3.5 text-gold" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <span className="font-mono">#{l.idx + 1}</span>
                    <select
                      value={l.character_id ?? ""}
                      onChange={(e) => saveLine(l.id, { character_id: e.target.value || null })}
                      className="rounded-md border border-border bg-background px-1.5 py-0.5 text-xs"
                    >
                      <option value="">— unassigned —</option>
                      {characters.map((ch: any) => (
                        <option key={ch.id} value={ch.id}>
                          {ch.name} ({labelForType(ch.character_type)})
                        </option>
                      ))}
                    </select>
                    <select
                      value={l.emotion ?? "neutral"}
                      onChange={(e) => saveLine(l.id, { emotion: e.target.value })}
                      className="rounded-md border border-border bg-background px-1.5 py-0.5 text-xs capitalize"
                    >
                      {EMOTIONS.map((e) => (
                        <option key={e} value={e}>
                          {e}
                        </option>
                      ))}
                    </select>
                    {l.start_ms != null && (
                      <span className="font-mono">
                        {fmt(l.start_ms)} → {fmt(l.end_ms ?? l.start_ms)}
                      </span>
                    )}
                    {l.rendered_ms != null && (
                      <span className="font-mono" title="Measured or estimated clip duration">
                        {fmt(l.rendered_ms)}
                      </span>
                    )}
                    {overflowMs > 400 && (
                      <span
                        className="rounded-full bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive"
                        title="The rendered clip is longer than the cue window — it will overlap the next line. Re-render, shorten the line, or nudge the emotion."
                      >
                        +{overflowMs}ms over
                      </span>
                    )}
                    {isPlaying && (
                      <span className="rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] font-medium text-gold">
                        playing
                      </span>
                    )}
                    <Button
                      variant="outline"
                      onClick={() => saveLine(l.id, { locked: !l.locked })}
                      className={`ml-auto rounded-md border px-1.5 py-0.5 text-[11px] ${l.locked ? "border-gold/60 bg-gold/10 text-gold" : "border-border hover:bg-accent"}`}
                    >
                      {l.locked ? "Locked" : "Unlocked"}
                    </Button>
                    <Button
                      variant="outline"
                      title={l.reviewed ? "Reviewed — click to un-mark" : "Mark as reviewed"}
                      onClick={() => saveLine(l.id, { reviewed: !l.reviewed })}
                      className={`rounded-md border p-1 ${l.reviewed ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-500" : "border-border hover:bg-accent"}`}
                    >
                      {l.reviewed ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <Circle className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => handleDeleteLine(l.id)}
                      disabled={bulkBusy || rendering}
                      aria-label={`Delete line ${l.idx + 1}`}
                      title="Delete this line"
                      className="rounded-md border border-destructive/40 px-1.5 py-0.5 text-[11px] text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                  <textarea
                    defaultValue={l.text}
                    rows={1}
                    onBlur={(e) =>
                      e.target.value !== l.text && saveLine(l.id, { text: e.target.value })
                    }
                    dir="auto"
                    aria-label={`Source line ${l.idx + 1}`}
                    disabled={bulkBusy || rendering}
                    className="mt-2 w-full resize-y min-h-16 rounded-md border border-border bg-background/60 px-2 py-1.5 text-sm focus:border-gold/60 focus:outline-none"
                  />
                  {l.translated_text != null && (
                    <textarea
                      defaultValue={l.translated_text}
                      rows={1}
                      placeholder="Translation"
                      onBlur={(e) =>
                        e.target.value !== l.translated_text &&
                        saveLine(l.id, { translated_text: e.target.value })
                      }
                      dir="auto"
                      aria-label={`Translation line ${l.idx + 1}`}
                      disabled={bulkBusy || rendering}
                      className="mt-1 w-full resize-y min-h-16 rounded-md border border-border bg-background/40 px-2 py-1.5 text-sm italic text-muted-foreground focus:border-gold/60 focus:outline-none"
                    />
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      onClick={() => renderOne(l.id)}
                      disabled={rendering || bulkBusy}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
                    >
                      <Wand2 className="h-3 w-3" />{" "}
                      {rendering ? "Rendering…" : l.audio_url ? "Re-render" : "Render"}
                    </Button>
                    <LineOwnVoiceRecorder
                      lineId={l.id}
                      prompt={l.translated_text || l.text}
                      disabled={rendering || bulkBusy}
                      onSaved={async () => {
                        const { data: fresh } = await refetch();
                        await measureAndPersist([l.id], fresh);
                        refetchValidation();
                      }}
                    />
                    {l.audio_url && (
                      <Button
                        variant="outline"
                        onClick={() => playLine(l.audio_url)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
                      >
                        <Play className="h-3 w-3" /> Play
                      </Button>
                    )}
                    {c && (
                      <span className="text-[11px] text-muted-foreground">
                        Voice: {c.name} —{" "}
                        <span className="font-mono">{(c.voice_id ?? "").slice(0, 12)}…</span>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Final video — always offered; the section handles attaching a
            video on-device when the project was created without one. */}
        {data?.project && <LipSyncSection projectId={id} project={data.project} lines={lines} />}
      </div>
    </AppShell>
  );
}

// Grouped voice-actor catalogue picker. The stored shape stays backward
// compatible: ElevenLabs voices save the raw voice_id with provider
// "elevenlabs"; standard OpenAI-style voices save the voice name with provider
// "openai" (rendered with the user's own OpenAI key; the legacy "lovable"
// provider id is read as "openai"). Custom ids are still allowed.
function VoicePickerCell({
  character,
  disabled,
  onSave,
}: {
  character: any;
  disabled: boolean;
  onSave: (patch: { voice_id: string | null; voice_provider: "elevenlabs" | "openai" }) => void;
}) {
  const [customMode, setCustomMode] = useState(false);
  const [customId, setCustomId] = useState(character.voice_id ?? "");
  const [customProvider, setCustomProvider] = useState<"elevenlabs" | "openai">(
    character.voice_provider === "elevenlabs" ? "elevenlabs" : "openai",
  );
  useEffect(() => {
    setCustomId(character.voice_id ?? "");
    setCustomProvider(character.voice_provider === "elevenlabs" ? "elevenlabs" : "openai");
  }, [character.id, character.voice_id, character.voice_provider]);

  const isOpenAiVoice = character.voice_provider !== "elevenlabs";
  const catalogueOption = isOpenAiVoice
    ? ALL_VOICE_OPTIONS.find((o) => o.kind === "openai" && o.value === character.voice_id)
    : findVoiceOption(character.voice_id);
  const known = !!catalogueOption;
  const selectValue = known ? catalogueOption!.value : "custom";

  if (disabled) {
    return (
      <span className="font-mono text-xs text-muted-foreground">
        {character.clone_provider === "browser" ? "(on-device)" : voiceLabel(character.voice_id)}
      </span>
    );
  }

  if (customMode) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <input
            value={customId}
            onChange={(e) => setCustomId(e.target.value)}
            placeholder="voice_id / voice name"
            className="w-36 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs focus:border-gold/60 focus:outline-none"
          />
          <select
            value={customProvider}
            onChange={(e) => setCustomProvider(e.target.value as any)}
            className="rounded-md border border-border bg-background px-1 py-1 text-xs"
          >
            <option value="elevenlabs">ElevenLabs</option>
            <option value="openai">OpenAI voice</option>
          </select>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            disabled={!customId.trim()}
            onClick={() => {
              onSave({ voice_id: customId.trim() || null, voice_provider: customProvider });
              setCustomMode(false);
            }}
            className="rounded-md border border-border px-2 py-0.5 text-[10px] hover:bg-accent"
          >
            Save
          </Button>
          <Button
            variant="outline"
            onClick={() => setCustomMode(false)}
            className="rounded-md border border-border px-2 py-0.5 text-[10px] hover:bg-accent"
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <select
        value={selectValue}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === "custom") {
            setCustomMode(true);
            return;
          }
          const opt = ALL_VOICE_OPTIONS.find((o) => o.value === e.target.value);
          if (!opt) return;
          if (opt.kind === "openai") onSave({ voice_id: opt.value, voice_provider: "openai" });
          else onSave({ voice_id: opt.elevenId ?? opt.value, voice_provider: "elevenlabs" });
        }}
        className="w-48 rounded-md border border-border bg-background px-2 py-1 text-xs focus:border-gold/60 focus:outline-none"
        title={voiceLabel(character.voice_id)}
      >
        {!known && <option value="custom">{voiceLabel(character.voice_id).slice(0, 40)}</option>}
        {VOICE_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
                {o.note ? ` — ${o.note}` : ""}
              </option>
            ))}
          </optgroup>
        ))}
        <optgroup label="Advanced">
          <option value="custom">Custom voice id…</option>
        </optgroup>
      </select>
    </div>
  );
}

function CloneProviderCell({
  character,
  onChange,
}: {
  character: any;
  onChange: (cp: "elevenlabs" | "browser") => void;
}) {
  const [hasSample, setHasSample] = useState(false);
  useEffect(() => {
    hasCloneSample(character.id).then(setHasSample);
  }, [character.id]);
  // Live microphone recording of this character's voice sample.
  const recRef = useRef<MicRecorderHandle | null>(null);
  const [phase, setPhase] = useState<"idle" | "recording">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [saving, setSaving] = useState(false);

  async function startRec() {
    if (phase !== "idle") return;
    const rec = createMicRecorder({ onLevel: setLevel, onElapsed: setElapsed });
    try {
      await rec.start();
      recRef.current = rec;
      setElapsed(0);
      setPhase("recording");
    } catch (e: any) {
      toast.error(e?.message ?? "Microphone unavailable. Allow mic access and try again.");
    }
  }
  async function stopRec() {
    const rec = recRef.current;
    if (!rec) return;
    setPhase("idle");
    setLevel(0);
    recRef.current = null;
    setSaving(true);
    try {
      const take = await rec.stop();
      if (!take) throw new Error("Nothing was recorded — try again.");
      if (take.durationMs < 800) {
        throw new Error("The sample is too short — hold the line for at least a second.");
      }
      await saveCloneSample(character.id, take.blob);
      setHasSample(true);
      toast.success("Your voice sample saved on-device for this character.");
    } catch (e: any) {
      toast.error(e?.message ?? "Could not save the recording.");
    } finally {
      setSaving(false);
    }
  }
  useEffect(
    () => () => {
      recRef.current?.cancel();
    },
    [],
  );

  const cp = (character.clone_provider ?? "elevenlabs") as "elevenlabs" | "browser";
  return (
    <div className="flex items-center gap-1">
      <select
        value={cp}
        disabled={character.locked}
        onChange={(e) => onChange(e.target.value as any)}
        className="rounded-md border border-border bg-background px-2 py-1 text-xs disabled:opacity-50"
      >
        <option value="elevenlabs">ElevenLabs (cloud)</option>
        <option value="browser">Your voice (on-device)</option>
      </select>
      {cp === "browser" && (
        <>
          {phase === "recording" ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-destructive/50 bg-destructive/5 px-2 py-1 text-[10px] text-destructive">
              <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
              <span className="font-mono tabular-nums">{fmt(elapsed)}</span>
              <span className="h-1 w-8 overflow-hidden rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-destructive transition-[width] duration-100"
                  style={{ width: `${Math.round(level * 100)}%` }}
                />
              </span>
              <button
                type="button"
                onClick={stopRec}
                className="rounded border border-destructive/50 px-1 font-medium hover:bg-destructive/10"
              >
                Stop
              </button>
            </span>
          ) : (
            <Button
              variant="outline"
              disabled={saving}
              title="Record a 5-30s voice sample with your microphone (stored on-device)"
              onClick={startRec}
              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] hover:bg-accent"
            >
              {saving ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Mic className="h-3 w-3 text-destructive" />
              )}
              {saving ? "Saving…" : hasSample ? "Re-record" : "Record live"}
            </Button>
          )}
          <label
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-[10px] hover:bg-accent"
            title="Upload a 5-30s sample; stored on-device."
          >
            <Upload className="h-3 w-3" /> {hasSample ? "Replace" : "Sample"}
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                await saveCloneSample(character.id, f);
                setHasSample(true);
                toast.success("Sample saved on-device.");
              }}
            />
          </label>
        </>
      )}
    </div>
  );
}

function LipSyncSection({
  projectId,
  project,
  lines,
}: {
  projectId: string;
  project: any;
  lines: any[];
}) {
  const signUpload = useServerFn(createLipSyncUpload);
  const start = useServerFn(startLipSync);
  const poll = useServerFn(pollLipSync);
  const saveMeta = updateDubProjectMeta;
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [pct, setPct] = useState(0);
  const [outUrl, setOutUrl] = useState<string | null>(project.final_video_url ?? null);
  // Local video persistence (IndexedDB) — reloaded for lip-sync / local export.
  const [hasVideo, setHasVideo] = useState<boolean | null>(null);
  const [videoName, setVideoName] = useState<string | null>(project.source_video_name ?? null);
  const [localMuxUrl, setLocalMuxUrl] = useState<string | null>(null);
  const [keepBg, setKeepBg] = useState(true);
  const [bgVol, setBgVol] = useState(0.25);
  const attachRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    hasProjectVideo(projectId).then(setHasVideo);
    getProjectVideoName(projectId).then((n) => setVideoName((prev) => n ?? prev));
    return () => abortRef.current?.abort();
  }, [projectId]);

  async function attachVideo(f: File | null) {
    if (!f || busy) return;
    setBusy(true);
    setStep("Storing the video on this device…");
    try {
      await saveProjectVideo(projectId, f, f.name);
      setHasVideo(true);
      setVideoName(f.name);
      toast.success("Video attached — kept on this device only.");
    } catch {
      toast.error("Could not store the video — device storage may be full.");
    } finally {
      setBusy(false);
      setStep("");
    }
  }

  async function removeVideo() {
    if (busy) return;
    await deleteProjectVideo(projectId);
    setHasVideo(false);
    setVideoName(null);
    toast.message("Stored video removed from this device.");
  }

  /** Mix every rendered timed line onto one WAV track in timeline order. */
  async function mixTrack(): Promise<Blob> {
    const withAudio = lines
      .filter((l: any) => l.audio_url && l.start_ms != null && l.end_ms != null)
      .sort((a: any, b: any) => a.start_ms - b.start_ms);
    if (!withAudio.length) {
      throw new Error("Render dubbed audio for at least some lines first.");
    }
    setStep("Mixing dubbed audio timeline…");
    const totalMs = Math.max(...withAudio.map((l: any) => l.end_ms));
    const sr = 44100;
    const ctx = new (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)(
      1,
      Math.ceil((totalMs / 1000) * sr),
      sr,
    );
    for (const l of withAudio) {
      try {
        const r = await fetch(l.audio_url);
        if (!r.ok) throw new Error(`Audio download failed (${r.status})`);
        const buf = await r.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf.slice(0));
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(ctx.destination);
        src.start(l.start_ms / 1000);
      } catch (error) {
        throw new Error(
          `Could not mix line ${l.idx + 1}: ${error instanceof Error ? error.message : "Audio unavailable"}`,
        );
      }
    }
    const rendered = await ctx.startRendering();
    return pcmToWav(rendered.getChannelData(0), sr);
  }

  /** Cloud lip-sync pass via the user's own Sync.so key (BYOK). */
  async function run() {
    if (busy) return;
    if (!getUserSyncSoKey()) {
      toast.error(
        "Add your Sync.so API key in Settings → Connectors — or use the free local export below.",
      );
      return;
    }
    if (!hasVideo) {
      toast.error("Attach the source video first.");
      attachRef.current?.click();
      return;
    }
    setBusy(true);
    setPct(0);
    try {
      const wav = await mixTrack();
      const video = await getProjectVideo(projectId);
      if (!video) throw new Error("Source video missing — attach it again.");

      setStep("Uploading video & dub track…");
      const up0 = await signUpload({
        data: { videoName: project.source_video_name ?? videoName ?? "video.mp4" },
      });
      const [upV, upA] = await Promise.all([
        fetch(up0.video.signedUrl, {
          method: "PUT",
          body: video,
          headers: { "Content-Type": video.type || "video/mp4" },
        }),
        fetch(up0.audio.signedUrl, {
          method: "PUT",
          body: wav,
          headers: { "Content-Type": "audio/wav" },
        }),
      ]);
      if (!upV.ok) throw new Error(`Video upload failed (${upV.status})`);
      if (!upA.ok) throw new Error(`Audio upload failed (${upA.status})`);

      setStep("Starting lip-sync…");
      const { jobId } = await start({
        data: {
          videoName: project.source_video_name ?? videoName ?? "video.mp4",
          videoPath: up0.video.path,
          audioPath: up0.audio.path,
          model: "lipsync-2",
          userSyncSoKey: getUserSyncSoKey(),
        },
      });
      await saveMeta({ data: { projectId, lipsync_job_id: jobId, lipsync_status: "PROCESSING" } });

      // Poll
      for (let i = 0; i < 240; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        setStep(`Lip-sync in progress… (${Math.round((i * 5) / 60)}m)`);
        const p = await poll({ data: { jobId, userSyncSoKey: getUserSyncSoKey() } });
        if (p.status === "COMPLETED" && p.outputUrl) {
          setOutUrl(p.outputUrl);
          await saveMeta({
            data: { projectId, final_video_url: p.outputUrl, lipsync_status: "COMPLETED" },
          });
          toast.success("Lip-synced video ready.");
          return;
        }
        if (p.status === "FAILED" || p.error) throw new Error(p.error ?? "Lip-sync failed");
      }
      throw new Error("Lip-sync timed out");
    } catch (e: any) {
      toast.error(e?.message ?? "Lip-sync failed");
    } finally {
      setBusy(false);
      setStep("");
      setPct(0);
    }
  }

  /**
   * Free local export: mux the mixed dub track over the original video with
   * ffmpeg.wasm — no API key, no upload. Keeps the original picture (and,
   * optionally, the original audio under the dub).
   */
  async function exportLocal() {
    if (busy) return;
    const abort = new AbortController();
    abortRef.current = abort;
    let ff: import("@ffmpeg/ffmpeg").FFmpeg | undefined;
    setBusy(true);
    setPct(0);
    try {
      const wav = await mixTrack();
      const video = await getProjectVideo(projectId);
      if (!video) throw new Error("Attach the source video first.");
      setStep("Loading the local encoder…");
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");
      const { fetchFile } = await import("@ffmpeg/util");
      ff = new FFmpeg();
      const enc = ff;
      ff.on("progress", ({ progress }) =>
        setPct(Math.round(Math.max(0, Math.min(1, progress)) * 100)),
      );
      await initializeEncoder(enc, abort.signal);
      if (abort.signal.aborted) throw new Error("Cancelled");
      const ext = ((videoName ?? "video.mp4").match(/\.[a-z0-9]+$/i)?.[0] ?? ".mp4").toLowerCase();
      const inName = `in${ext}`;
      await enc.writeFile(inName, await fetchFile(video));
      await enc.writeFile("dub.wav", await fetchFile(wav));
      setStep("Muxing the dubbed video…");
      const mixBg = keepBg && bgVol > 0.001;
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
              `[1:a]volume=1.0[dub];[0:a]volume=${bgVol.toFixed(2)}[bg];[bg][dub]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
              "-map",
              "0:v:0",
              "-map",
              "[aout]",
            ]
          : ["-map", "0:v:0", "-map", "1:a:0", "-af", "apad"];
        await runEncoder(enc, [
          "-i",
          inName,
          "-i",
          "dub.wav",
          ...audioArgs,
          ...videoArgs,
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-shortest",
          "-movflags",
          "+faststart",
          "out.mp4",
        ]);
      };
      // Fast path: stream-copy the video track; fall back to re-encoding.
      try {
        await encode(true);
      } catch (copyError) {
        if (abort.signal.aborted) throw copyError;
        await encode(false);
      }
      if (abort.signal.aborted) throw new Error("Cancelled");
      const data = await enc.readFile("out.mp4");
      const blob = new Blob([data as unknown as BlobPart], { type: "video/mp4" });
      if (localMuxUrl) URL.revokeObjectURL(localMuxUrl);
      setLocalMuxUrl(URL.createObjectURL(blob));
      toast.success(
        mixBg ? "Dubbed video ready — original audio mixed under the dub." : "Dubbed video ready.",
      );
    } catch (e: any) {
      if (!abortRef.current?.signal.aborted) {
        toast.error(e?.message ?? "Local export failed");
      }
    } finally {
      ff?.terminate();
      setBusy(false);
      setStep("");
      setPct(0);
    }
  }

  return (
    <section className="rounded-2xl border border-primary/40 bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Video className="h-4 w-4 text-primary" />
          <h2 className="font-display text-lg">Final video — lip-sync or instant export</h2>
        </div>
        {hasVideo && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Paperclip className="h-3.5 w-3.5" />
            <span className="max-w-48 truncate">{videoName ?? "source video"}</span>
            <button
              type="button"
              onClick={removeVideo}
              className="rounded-md border border-border px-1.5 py-0.5 text-[10px] hover:bg-accent"
              title="Remove the stored video from this device"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Mixes every rendered character line onto the original video's timeline. Lip-sync re-animates
        the mouths (needs your Sync.so key); the local export keeps the original picture and works
        offline on this device.
      </p>
      {hasVideo === false && (
        <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
          <span className="font-medium text-amber-500">Source video not attached.</span>{" "}
          <span className="text-muted-foreground">
            Pick the original video file to enable the final render — it stays on this device.
          </span>
          <input
            ref={attachRef}
            type="file"
            accept="video/*"
            disabled={busy}
            onChange={(e) => attachVideo(e.target.files?.[0] ?? null)}
            className="mt-2 block w-full text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-primary-foreground"
          />
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          onClick={run}
          disabled={busy || !hasVideo}
          title={
            hasVideo
              ? "Re-animate the mouths with Sync.so (uses your own API key)"
              : "Attach the source video first"
          }
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          style={{ boxShadow: "var(--shadow-gold)" }}
        >
          {busy && step.startsWith("Lip-sync") ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {step || "Working…"}
            </>
          ) : (
            <>
              <MonitorPlay className="h-4 w-4" /> Render lip-synced video
            </>
          )}
        </Button>
        <Button
          variant="outline"
          onClick={exportLocal}
          disabled={busy || !hasVideo}
          title="Free export on this device: the dub track replaces the original audio (no lip re-animation)"
          className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-sm hover:bg-accent disabled:opacity-50"
        >
          <Download className="h-4 w-4" /> Export dubbed video (free, local)
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={keepBg}
            onChange={(e) => setKeepBg(e.target.checked)}
            className="accent-[var(--primary)]"
          />
          Keep original audio under the dub
        </label>
        {keepBg && (
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            Background
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bgVol}
              onChange={(e) => setBgVol(Number(e.target.value))}
              className="w-24 accent-[var(--primary)]"
            />
            <span className="w-8 tabular-nums">{Math.round(bgVol * 100)}%</span>
          </label>
        )}
        {outUrl && (
          <a
            href={outUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-sm hover:bg-accent"
          >
            <Download className="h-4 w-4" /> Download lip-synced video
          </a>
        )}
        {localMuxUrl && (
          <a
            href={localMuxUrl}
            download={`${(project.name ?? "dub").replace(/[^a-z0-9-_]+/gi, "_")}.dubbed.mp4`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-500 hover:bg-emerald-500/15"
          >
            <Download className="h-4 w-4" /> Save dubbed video
          </a>
        )}
      </div>
      {busy && (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium">{step || "Working…"}</span>
            {pct > 0 && <span className="tabular-nums text-muted-foreground">{pct}%</span>}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full transition-all ${pct > 0 ? "bg-gold" : "bg-gold/40 motion-safe:animate-pulse"}`}
              style={{ width: `${pct > 0 ? pct : 100}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function pcmToWav(pcm: Float32Array, sr: number): Blob {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  let o = 44;
  for (let i = 0; i < pcm.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

function AddCharacterInline({ onAdd }: { onAdd: (name: string) => Promise<void> }) {
  const [name, setName] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await onAdd(name.trim());
        setName("");
      }}
      className="flex items-center gap-1"
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Add character…"
        className="rounded-md border border-border bg-background px-2 py-1 text-xs focus:border-gold/60 focus:outline-none"
      />
      <Button
        variant="outline"
        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
      >
        <Plus className="h-3 w-3" /> Add
      </Button>
    </form>
  );
}

function fmt(ms: number): string {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60)
    .toString()
    .padStart(2, "0");
  const ss = (s % 60).toString().padStart(2, "0");
  const cs = Math.floor((ms % 1000) / 10)
    .toString()
    .padStart(2, "0");
  return `${mm}:${ss}.${cs}`;
}

// ---------------------------------------------------------------------------
// Review & preview panel — the quality gate before export. Shows live stats,
// a per-character readiness table and shortcuts into the review workflow.
// ---------------------------------------------------------------------------
function ReviewPanel({
  review,
  voiceLabelFor,
  playingDialogue,
  onPlayDialogue,
  onStopDialogue,
  onMarkAllReviewed,
  onMarkVisibleReviewed,
  onResetReview,
  onFilterNeedsReview,
}: {
  review: {
    total: number;
    rendered: number;
    missingAudio: number;
    missingTx: number;
    unassigned: number;
    overflow: number;
    reviewed: number;
    needsReview: number;
    ready: boolean;
    byChar: Array<{ id: string; name: string; lines: number; rendered: number; reviewed: number }>;
  };
  voiceLabelFor: (cid: string | null) => string;
  playingDialogue: boolean;
  onPlayDialogue: () => void;
  onStopDialogue: () => void;
  onMarkAllReviewed: () => void;
  onMarkVisibleReviewed: () => void;
  onResetReview: () => void;
  onFilterNeedsReview: () => void;
}) {
  const stats = [
    { label: "Lines", value: review.total, tone: "text-foreground" },
    { label: "Dubbed", value: review.rendered, tone: "text-emerald-500" },
    {
      label: "Missing audio",
      value: review.missingAudio,
      tone: review.missingAudio ? "text-destructive" : "text-muted-foreground",
    },
    {
      label: "Missing translation",
      value: review.missingTx,
      tone: review.missingTx ? "text-amber-500" : "text-muted-foreground",
    },
    {
      label: "Unassigned",
      value: review.unassigned,
      tone: review.unassigned ? "text-amber-500" : "text-muted-foreground",
    },
    {
      label: "Too long",
      value: review.overflow,
      tone: review.overflow ? "text-destructive" : "text-muted-foreground",
    },
    { label: "Reviewed", value: `${review.reviewed}/${review.total}`, tone: "text-primary" },
  ];
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-primary" /> Review &amp; preview
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {playingDialogue ? (
            <Button
              variant="outline"
              onClick={onStopDialogue}
              className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
            >
              <Square className="h-3.5 w-3.5" /> Stop preview
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={onPlayDialogue}
              title="Play every dubbed line in timeline order — the read-through highlights each line"
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
            >
              <Play className="h-3.5 w-3.5" /> Play review read-through
            </Button>
          )}
          <Button
            variant="outline"
            onClick={onFilterNeedsReview}
            disabled={review.needsReview === 0}
            title="Jump to the lines that still need a listen"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
          >
            {review.needsReview} to review
          </Button>
          <Button
            variant="outline"
            onClick={onMarkVisibleReviewed}
            title="Mark the currently filtered lines as reviewed"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Mark visible reviewed
          </Button>
          <Button
            variant="outline"
            onClick={onMarkAllReviewed}
            disabled={review.needsReview === 0}
            title="Mark every dubbed line as reviewed"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Mark all reviewed
          </Button>
          <Button
            variant="outline"
            onClick={onResetReview}
            disabled={review.reviewed === 0}
            title="Clear every review mark"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
          >
            Reset
          </Button>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className={`text-lg font-semibold tabular-nums ${s.tone}`}>{s.value}</div>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {s.label}
            </div>
          </div>
        ))}
      </div>
      {review.byChar.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border/60">
                <th className="py-1.5 text-left font-medium">Character</th>
                <th className="py-1.5 text-left font-medium">Voice</th>
                <th className="py-1.5 text-right font-medium">Lines</th>
                <th className="py-1.5 text-right font-medium">Dubbed</th>
                <th className="py-1.5 text-right font-medium">Reviewed</th>
              </tr>
            </thead>
            <tbody>
              {review.byChar.map((row) => (
                <tr key={row.id} className="border-b border-border/30 last:border-0">
                  <td className="py-1.5 pr-2 font-medium">{row.name}</td>
                  <td className="py-1.5 pr-2 text-muted-foreground">
                    {row.id === "__none" ? "—" : voiceLabelFor(row.id)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{row.lines}</td>
                  <td
                    className={`py-1.5 text-right tabular-nums ${row.rendered < row.lines ? "text-amber-500" : "text-emerald-500"}`}
                  >
                    {row.rendered}/{row.lines}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{row.reviewed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        Listen to the read-through, then approve each line with its checkmark on the line card — or
        filter the list and use "Mark visible reviewed" to approve a subset at once.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Per-line own-voice recorder — dub any line with your own voice, live.
// Countdown → record (timer + level meter) → preview / retake / use take.
// ---------------------------------------------------------------------------
function LineOwnVoiceRecorder({
  lineId,
  prompt,
  disabled,
  onSaved,
}: {
  lineId: string;
  prompt?: string | null;
  disabled?: boolean;
  onSaved: () => Promise<void>;
}) {
  const recRef = useRef<MicRecorderHandle | null>(null);
  const cancelRef = useRef(false);
  const [phase, setPhase] = useState<"idle" | "countdown" | "recording" | "captured">("idle");
  const [count, setCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const takeRef = useRef<{ blob: Blob; durationMs: number } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(
    () => () => {
      cancelRef.current = true;
      recRef.current?.cancel();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function begin() {
    if (busy || phase !== "idle") return;
    setError("");
    setBusy(true);
    cancelRef.current = false;
    const rec = createMicRecorder({ onLevel: setLevel, onElapsed: setElapsed });
    recRef.current = rec;
    try {
      // Warm up the mic first (permission prompt), then count in.
      await rec.start();
      setElapsed(0);
      setPhase("countdown");
      await countdown(3, setCount);
      if (cancelRef.current) {
        rec.cancel();
        setPhase("idle");
        return;
      }
      setPhase("recording");
    } catch (e: any) {
      setError(e?.message ?? "Microphone unavailable. Allow mic access and try again.");
      setPhase("idle");
    } finally {
      setBusy(false);
    }
  }

  async function stopRec() {
    const rec = recRef.current;
    if (!rec) return;
    setPhase("captured");
    setLevel(0);
    recRef.current = null;
    const take = await rec.stop();
    if (!take) {
      setError("Nothing was recorded — try again.");
      setPhase("idle");
      return;
    }
    takeRef.current = take;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(take.blob);
    setPreviewUrl(url);
  }

  function discard() {
    recRef.current?.cancel();
    recRef.current = null;
    takeRef.current = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setError("");
    setPhase("idle");
  }

  async function useTake() {
    const take = takeRef.current;
    if (!take) return;
    setBusy(true);
    try {
      const dataUrl = await blobToDataUrl(take.blob);
      await setDubLineAudio(lineId, dataUrl);
      await onSaved();
      toast.success(
        take.durationMs < 400
          ? "Take saved — it is very short, consider a retake."
          : "Your take is now the line's dub.",
      );
      discard();
    } catch (e: any) {
      setError(e?.message ?? "Could not save the take.");
    } finally {
      setBusy(false);
    }
  }

  if (phase === "idle" && !error) {
    return (
      <Button
        variant="outline"
        disabled={disabled || busy}
        title="Dub this line with your own voice — countdown, record, preview, use"
        onClick={begin}
        className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50"
      >
        <Mic className="h-3 w-3 text-destructive" /> Record own voice
      </Button>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 rounded-md border border-border bg-background/60 px-2 py-1 text-xs">
      {phase === "countdown" && (
        <span className="inline-flex items-center gap-1.5 text-destructive">
          <span className="font-mono text-sm font-bold tabular-nums">{count}</span> get ready…
          <button
            type="button"
            onClick={() => {
              cancelRef.current = true;
              recRef.current?.cancel();
              recRef.current = null;
              setPhase("idle");
            }}
            className="rounded border border-border px-1 hover:bg-accent"
          >
            Cancel
          </button>
        </span>
      )}
      {phase === "recording" && (
        <span className="inline-flex items-center gap-1.5 text-destructive">
          <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
          <span className="font-mono tabular-nums">{fmt(elapsed)}</span>
          <span className="h-1 w-12 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-destructive transition-[width] duration-100"
              style={{ width: `${Math.round(level * 100)}%` }}
            />
          </span>
          <button
            type="button"
            onClick={stopRec}
            className="rounded border border-destructive/50 px-1 font-medium hover:bg-destructive/10"
          >
            Stop
          </button>
        </span>
      )}
      {phase === "captured" && (
        <>
          <audio src={previewUrl ?? undefined} controls className="h-7 max-w-52" />
          <Button
            variant="outline"
            disabled={busy}
            onClick={useTake}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-500 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3 w-3" />
            )}
            Use take
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={begin}
            className="rounded-md border border-border px-2 py-0.5 text-[11px] hover:bg-accent disabled:opacity-50"
          >
            Retake
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={discard}
            className="rounded-md border border-border px-2 py-0.5 text-[11px] hover:bg-accent disabled:opacity-50"
          >
            Discard
          </Button>
        </>
      )}
      {phase !== "captured" && prompt && (
        <span className="max-w-64 truncate text-muted-foreground" title={prompt}>
          “{prompt}”
        </span>
      )}
      {error && (
        <span className="inline-flex items-center gap-1 text-destructive">
          {error}
          <button
            type="button"
            onClick={discard}
            className="rounded border border-border px-1 hover:bg-accent"
          >
            Close
          </button>
        </span>
      )}
    </span>
  );
}
