// Movie Dubbing Studio — AI voices panel.
//
// Assign an AI voice to every character (OpenAI catalogue, ElevenLabs
// catalogue, your own ElevenLabs cloned voices, or the free on-device
// engine), preview it, clone a new voice from a mic sample, and batch-generate
// AI takes for the whole timeline. Everything lands on the timeline as real
// takes (mixdown + export treat them like recorded takes).

import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AudioLines,
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { previewVoice, cloneVoice, listElevenLabsVoices } from "@/lib/dub.functions";
import { createMicRecorder, type MicRecorderHandle } from "@/lib/dub-own-voice";
import {
  buildVoiceCatalog,
  DEVICE_VOICE_VALUE,
  encodeCloneVoice,
  missingKeyForVoice,
  parseAiVoice,
  synthesizeAiTake,
  skipReason,
  type BatchLine,
} from "@/lib/dub-ai-voice";
import { saveCloneSample, hasCloneSample, synthesizeBrowser } from "@/lib/browser-clone";
import { blobToDataUrl } from "@/lib/browser-clone";
import {
  getUserElevenLabsKey,
  getUserOpenAiKey,
  useUserConnectorsVersion,
} from "@/lib/user-connectors";
import type { StudioCharacter, StudioDialogue } from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

type AccountVoice = { id: string; name: string; cloned: boolean };

type Props = {
  characters: StudioCharacter[];
  dialogues: StudioDialogue[];
  selectedCharacterId: string | null;
  onSelectCharacter: (id: string) => void;
  onUpdateVoice: (characterId: string, voiceValue: string) => void;
  /** Persist a generated AI take onto the timeline (real media store + clip). */
  onSaveTake: (input: {
    dialogue: StudioDialogue;
    character: StudioCharacter;
    blob: Blob;
    mime: string;
    durationMs: number;
    label: string;
  }) => Promise<void>;
  /** Dialogue ids that already have at least one take on the timeline. */
  dialogueIdsWithTake: Set<string>;
  targetLanguage: string;
};

const SAMPLE_MAX_BYTES = 6_000_000; // clone relay limit (~6 MB binary)
const SAMPLE_MAX_MS = 45_000;

export function AiVoicePanel({
  characters,
  dialogues,
  selectedCharacterId,
  onSelectCharacter,
  onUpdateVoice,
  onSaveTake,
  dialogueIdsWithTake,
  targetLanguage,
}: Props) {
  const connectorVersion = useUserConnectorsVersion();
  const selected = characters.find((c) => c.id === selectedCharacterId) ?? characters[0] ?? null;

  // Account voices (cloned + library) — loaded on demand from ElevenLabs.
  const [accountVoices, setAccountVoices] = useState<AccountVoice[]>([]);
  const [voicesLoaded, setVoicesLoaded] = useState(false);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const listVoicesFn = useServerFn(listElevenLabsVoices);

  // Clone dialog state.
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [cloneConsent, setCloneConsent] = useState(false);
  const [cloneBusy, setCloneBusy] = useState(false);
  const [cloneSample, setCloneSample] = useState<{ blob: Blob; ms: number } | null>(null);
  const [recording, setRecording] = useState(false);
  const [recMs, setRecMs] = useState(0);
  const recorderRef = useRef<MicRecorderHandle | null>(null);
  const cloneFn = useServerFn(cloneVoice);

  // On-device clone sample for the selected character.
  const [deviceSampleOk, setDeviceSampleOk] = useState(false);
  const [deviceBusy, setDeviceBusy] = useState(false);

  // Preview.
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Batch generation.
  const [genBusy, setGenBusy] = useState(false);
  const [genLabel, setGenLabel] = useState("");
  const [genDone, setGenDone] = useState(0);
  const [genTotal, setGenTotal] = useState(0);
  const genCancelRef = useRef(false);

  const hasEleven = !!getUserElevenLabsKey();
  const hasOpenAi = !!getUserOpenAiKey();
  void connectorVersion; // re-render when keys change

  const catalog = useMemo(() => buildVoiceCatalog(accountVoices), [accountVoices]);

  const linesByCharacter = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of dialogues) {
      if (d.characterId) counts[d.characterId] = (counts[d.characterId] ?? 0) + 1;
    }
    return counts;
  }, [dialogues]);

  const pendingLines = useMemo(
    () =>
      dialogues.filter((d) => {
        if (!d.characterId) return false;
        const c = characters.find((x) => x.id === d.characterId);
        if (!c || parseAiVoice(c.aiVoice).kind === "none") return false;
        const speak = (d.translated || d.text).trim();
        if (!speak) return false;
        return !dialogueIdsWithTake.has(d.id);
      }),
    [dialogues, characters, dialogueIdsWithTake],
  );

  async function loadAccountVoices() {
    const key = getUserElevenLabsKey();
    if (!key) {
      toast.error("Add your ElevenLabs API key in Settings → Connectors first.");
      return;
    }
    setVoicesLoading(true);
    try {
      const r = await listVoicesFn({ data: { userElevenLabsKey: key } });
      setAccountVoices(r.voices.map((v) => ({ id: v.id, name: v.name, cloned: !!v.cloned })));
      setVoicesLoaded(true);
      const cloned = r.voices.filter((v) => v.cloned).length;
      toast.success(
        cloned
          ? `Loaded ${r.voices.length} voices — ${cloned} cloned voice${cloned === 1 ? "" : "s"}.`
          : `Loaded ${r.voices.length} ElevenLabs voices.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load your ElevenLabs voices.");
    } finally {
      setVoicesLoading(false);
    }
  }

  // ------------------------------------------------------------------
  // Preview
  // ------------------------------------------------------------------
  async function previewSelected() {
    if (!selected) return;
    const info = parseAiVoice(selected.aiVoice);
    if (info.kind === "none") {
      toast.error("Assign an AI voice to this character first.");
      return;
    }
    if (info.kind === "device") {
      setPreviewBusy(true);
      try {
        const wav = await synthesizeBrowser({
          text: "Hello! This is how the free on-device voice sounds for this character.",
          characterId: selected.id,
          onLoadProgress: (p) => setGenLabel(`Loading on-device engine ${Math.round(p)}%…`),
        });
        playBlob(wav);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "On-device preview failed.");
      } finally {
        setPreviewBusy(false);
        setGenLabel("");
      }
      return;
    }
    const missing = missingKeyForVoice(info, {
      elevenLabs: getUserElevenLabsKey(),
      openAi: getUserOpenAiKey(),
    });
    if (missing === "elevenlabs") {
      toast.error("Add your ElevenLabs key in Settings → Connectors to preview this voice.");
      return;
    }
    if (missing === "openai") {
      toast.error("Add your OpenAI key in Settings → Connectors to preview this voice.");
      return;
    }
    setPreviewBusy(true);
    try {
      const r = await previewVoice({
        data: {
          voice: info.kind === "openai" ? (info.openAiVoice ?? "alloy") : "alloy",
          clonedVoiceId: info.elevenId,
          language: targetLanguage || "en",
          userElevenLabsKey: getUserElevenLabsKey(),
          userOpenAiKey: getUserOpenAiKey(),
        },
      });
      const res = await fetch(`data:${r.mime};base64,${r.base64}`);
      playBlob(await res.blob());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setPreviewBusy(false);
    }
  }

  function playBlob(blob: Blob) {
    try {
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      audio.onerror = () => URL.revokeObjectURL(url);
      void audio.play().catch(() => undefined);
      previewAudioRef.current = audio;
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------------
  // Voice cloning (ElevenLabs)
  // ------------------------------------------------------------------
  async function startCloneSample() {
    if (recording) return;
    try {
      const rec = createMicRecorder({
        onLevel: () => undefined,
        onElapsed: (ms) => setRecMs(ms),
      });
      recorderRef.current = rec;
      await rec.start();
      setRecording(true);
      setRecMs(0);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not access the microphone.");
    }
  }

  async function stopCloneSample() {
    const rec = recorderRef.current;
    if (!rec) return;
    const result = await rec.stop();
    recorderRef.current = null;
    setRecording(false);
    if (!result) {
      toast.error("Nothing was recorded — try again.");
      return;
    }
    if (result.blob.size > SAMPLE_MAX_BYTES || result.durationMs > SAMPLE_MAX_MS) {
      toast.error("Sample too large — keep it under 45 seconds.");
      return;
    }
    setCloneSample({ blob: result.blob, ms: result.durationMs });
    toast.success(`Sample captured (${Math.round(result.durationMs / 1000)}s).`);
  }

  function onSampleFile(file: File | null) {
    if (!file) return;
    if (file.size > SAMPLE_MAX_BYTES) {
      toast.error("That file is over 6 MB — trim it first.");
      return;
    }
    setCloneSample({ blob: file, ms: 0 });
    toast.success(`Using “${file.name}” as the voice sample.`);
  }

  async function runClone() {
    if (!cloneSample) {
      toast.error("Record or upload a voice sample first.");
      return;
    }
    if (!cloneConsent) {
      toast.error("You must confirm you have the right to clone this voice.");
      return;
    }
    const key = getUserElevenLabsKey();
    if (!key) {
      toast.error("Add your ElevenLabs API key in Settings → Connectors first.");
      return;
    }
    setCloneBusy(true);
    try {
      const b64 = await blobToDataUrl(cloneSample.blob).then((url) =>
        url.slice(url.indexOf(",") + 1),
      );
      const res = await cloneFn({
        data: {
          name: cloneName.trim() || "My voice",
          sampleBase64: b64,
          sampleMime: cloneSample.blob.type || "audio/webm",
          consent: true,
          userElevenLabsKey: key,
        },
      });
      toast.success("Voice cloned — it is now in “My cloned voices”.");
      setCloneOpen(false);
      setCloneSample(null);
      setCloneConsent(false);
      setCloneName("");
      // Refresh the account list and select the new voice.
      const r = await listVoicesFn({ data: { userElevenLabsKey: key } });
      setAccountVoices(r.voices.map((v) => ({ id: v.id, name: v.name, cloned: !!v.cloned })));
      setVoicesLoaded(true);
      if (selected) onUpdateVoice(selected.id, encodeCloneVoice(res.voiceId));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Voice cloning failed.");
    } finally {
      setCloneBusy(false);
    }
  }

  // ------------------------------------------------------------------
  // On-device (free) clone sample
  // ------------------------------------------------------------------
  async function recordDeviceSample() {
    if (deviceBusy) return;
    if (!selected) return;
    if (recording) {
      const rec = recorderRef.current;
      if (rec) {
        const result = await rec.stop();
        recorderRef.current = null;
        setRecording(false);
        if (result && result.blob.size <= SAMPLE_MAX_BYTES) {
          setDeviceBusy(true);
          try {
            await saveCloneSample(selected.id, result.blob);
            setDeviceSampleOk(true);
            toast.success("On-device voice sample saved for this character.");
          } finally {
            setDeviceBusy(false);
          }
        } else if (result) {
          toast.error("Sample too large — keep it under 45 seconds.");
        }
      }
      return;
    }
    try {
      const rec = createMicRecorder({ onElapsed: (ms) => setRecMs(ms) });
      recorderRef.current = rec;
      await rec.start();
      setRecording(true);
      setRecMs(0);
      toast("Recording… speak naturally for 10–20 seconds, then tap Stop.", { duration: 5000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not access the microphone.");
    }
  }

  // ------------------------------------------------------------------
  // Batch generation
  // ------------------------------------------------------------------
  function buildBatch(): Array<{ dialogue: StudioDialogue; character: StudioCharacter }> {
    const out: Array<{ dialogue: StudioDialogue; character: StudioCharacter }> = [];
    for (const d of dialogues) {
      if (!d.characterId) continue;
      const c = characters.find((x) => x.id === d.characterId);
      if (!c) continue;
      const line: BatchLine = {
        dialogueId: d.id,
        characterId: d.characterId,
        aiVoice: c.aiVoice,
        speak: (d.translated || d.text).trim(),
        windowMs: Math.max(200, d.endMs - d.startMs),
        existingAiTake: dialogueIdsWithTake.has(d.id),
      };
      if (skipReason(line)) continue;
      if (dialogueIdsWithTake.has(d.id)) continue; // never overwrite real takes
      out.push({ dialogue: d, character: c });
    }
    return out;
  }

  async function generateAll() {
    if (genBusy) return;
    const batch = buildBatch();
    if (!batch.length) {
      toast.message("Nothing to generate", {
        description:
          "Assign an AI voice to characters and make sure their lines have text (run Translate first for a dub in another language).",
      });
      return;
    }
    genCancelRef.current = false;
    setGenBusy(true);
    setGenDone(0);
    setGenTotal(batch.length);
    let failed = 0;
    for (let i = 0; i < batch.length; i++) {
      if (genCancelRef.current) break;
      const { dialogue, character } = batch[i];
      setGenLabel(`${character.name}: “${(dialogue.translated || dialogue.text).slice(0, 42)}…”`);
      try {
        const res = await synthesizeAiTake({
          text: (dialogue.translated || dialogue.text).trim(),
          windowMs: Math.max(200, dialogue.endMs - dialogue.startMs),
          language: targetLanguage || "en",
          voiceValue: character.aiVoice,
          characterId: character.id,
        });
        await onSaveTake({
          dialogue,
          character,
          blob: res.blob,
          mime: res.mime,
          durationMs: res.durationMs,
          label: `AI · ${character.name} · ${parseAiVoice(character.aiVoice).label}`,
        });
      } catch (err) {
        failed++;
        console.warn("AI take failed", dialogue.id, err);
      }
      setGenDone(i + 1);
    }
    setGenBusy(false);
    setGenLabel("");
    if (genCancelRef.current) {
      toast.message(`Generation stopped — ${genDone} of ${genTotal} lines done.`);
    } else if (failed) {
      toast.error(
        `Generated ${genTotal - failed}/${genTotal} lines — ${failed} failed (see console).`,
      );
    } else {
      toast.success(`Generated ${genTotal} AI take${genTotal === 1 ? "" : "s"} on the timeline.`);
    }
  }

  async function generateOne() {
    if (!selected || genBusy) return;
    const dialogue = dialogues.find(
      (d) => d.characterId === selected.id && (d.translated || d.text).trim(),
    );
    if (!dialogue) {
      toast.error("This character has no lines with text yet.");
      return;
    }
    if (parseAiVoice(selected.aiVoice).kind === "none") {
      toast.error("Assign an AI voice to this character first.");
      return;
    }
    setGenBusy(true);
    setGenTotal(1);
    setGenDone(0);
    setGenLabel(`${selected.name}: “${(dialogue.translated || dialogue.text).slice(0, 42)}…”`);
    try {
      const res = await synthesizeAiTake({
        text: (dialogue.translated || dialogue.text).trim(),
        windowMs: Math.max(200, dialogue.endMs - dialogue.startMs),
        language: targetLanguage || "en",
        voiceValue: selected.aiVoice,
        characterId: selected.id,
      });
      await onSaveTake({
        dialogue,
        character: selected,
        blob: res.blob,
        mime: res.mime,
        durationMs: res.durationMs,
        label: `AI · ${selected.name} · ${parseAiVoice(selected.aiVoice).label}`,
      });
      setGenDone(1);
      toast.success(`AI take created for “${selected.name}”.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Generation failed.");
    } finally {
      setGenBusy(false);
      setGenLabel("");
    }
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  const voiceInfo = selected ? parseAiVoice(selected.aiVoice) : null;
  const missingKey = voiceInfo
    ? missingKeyForVoice(voiceInfo, {
        elevenLabs: getUserElevenLabsKey(),
        openAi: getUserOpenAiKey(),
      })
    : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Character mini-list with voice badges */}
      <div className="border-b border-border p-2">
        <div className="flex items-center justify-between px-1 pb-1.5">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            <Bot className="size-3.5" /> AI voices
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            disabled={voicesLoading || !hasEleven}
            onClick={loadAccountVoices}
            title={
              hasEleven
                ? "Load the voices on your ElevenLabs account (including clones)"
                : "Needs your ElevenLabs key"
            }
          >
            {voicesLoading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            {voicesLoaded ? "Refresh" : "My voices"}
          </Button>
        </div>
        <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
          <p className="text-[10px] leading-tight text-muted-foreground">
            Pick a voice per character, then batch-generate takes.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 text-[11px] text-emerald-600"
            onClick={() => {
              let changed = 0;
              for (const c of characters) {
                if (parseAiVoice(c.aiVoice).kind === "none") {
                  onUpdateVoice(c.id, DEVICE_VOICE_VALUE);
                  changed++;
                }
              }
              if (changed) {
                toast.success(
                  `Assigned the free on-device voice to ${changed} character${changed === 1 ? "" : "s"}.`,
                );
              } else {
                toast.message("Every character already has an AI voice.");
              }
            }}
            title="Give every character without a voice the free on-device engine (no key needed)"
          >
            <Sparkles className="size-3" /> Assign free voices
          </Button>
        </div>
        <ul className="max-h-40 space-y-1 overflow-y-auto">
          {characters.map((c) => {
            const info = parseAiVoice(c.aiVoice);
            const active = selected?.id === c.id;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onSelectCharacter(c.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border-2 px-2 py-1.5 text-left transition-colors",
                    active
                      ? "border-foreground bg-card shadow-[2px_2px_0_var(--ink)]"
                      : "border-transparent hover:border-border hover:bg-muted/50",
                  )}
                >
                  <span
                    className="size-3.5 shrink-0 rounded-full border border-foreground/20"
                    style={{ background: c.color }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold">{c.name}</span>
                  {info.kind !== "none" ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600">
                      <CheckCircle2 className="size-3" />
                      {info.free ? "free" : "AI"}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      manual
                    </span>
                  )}
                  <span className="shrink-0 text-[10px] text-muted-foreground">
                    {linesByCharacter[c.id] ?? 0}
                  </span>
                </button>
              </li>
            );
          })}
          {characters.length === 0 && (
            <li className="px-2 py-3 text-xs text-muted-foreground">
              Add characters first (Characters tab).
            </li>
          )}
        </ul>
      </div>

      {selected && (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <p className="text-sm font-bold">
            Voice for <span style={{ color: selected.color }}>{selected.name}</span>
          </p>

          <div>
            <Label className="text-xs text-muted-foreground">AI voice</Label>
            <select
              value={selected.aiVoice}
              onChange={(e) => onUpdateVoice(selected.id, e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
            >
              <option value="">None — record manually</option>
              {catalog.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {missingKey === "elevenlabs" && (
              <p className="mt-1 text-[11px] text-amber-600">
                This voice needs your ElevenLabs key —{" "}
                <a href="/connectors" className="underline">
                  add it in Connectors
                </a>
                . ElevenLabs has a free tier (10k credits/month).
              </p>
            )}
            {missingKey === "openai" && (
              <p className="mt-1 text-[11px] text-amber-600">
                This voice needs your OpenAI key —{" "}
                <a href="/connectors" className="underline">
                  add it in Connectors
                </a>
                .
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={previewBusy || voiceInfo?.kind === "none"}
              onClick={previewSelected}
            >
              {previewBusy ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Volume2 className="size-3.5" />
              )}
              Preview
            </Button>
            <Button variant="outline" size="sm" className="h-8" onClick={() => setCloneOpen(true)}>
              <Mic className="size-3.5" /> Clone a voice
            </Button>
            <a
              href="https://elevenlabs.io/app/settings/api-keys"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1 rounded-md border border-input px-2.5 text-xs text-muted-foreground hover:text-foreground"
              title="ElevenLabs free tier: 10k credits / month"
            >
              Get free key <ExternalLink className="size-3" />
            </a>
          </div>

          {/* Free on-device engine — per-character sample */}
          <div className="rounded-lg border border-dashed border-emerald-500/50 bg-emerald-500/5 p-2.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-600">
              <Sparkles className="size-3.5" /> Free on-device voice
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              No key, runs in your browser (English). Optional: record a 10–20s sample so the engine
              mimics this character&apos;s timbre.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={deviceBusy}
                onClick={recordDeviceSample}
              >
                {recording ? (
                  <>
                    <Square className="size-3" /> Stop ({Math.round(recMs / 1000)}s)
                  </>
                ) : (
                  <>
                    <Mic className="size-3" />{" "}
                    {deviceSampleOk ? "Re-record sample" : "Record sample"}
                  </>
                )}
              </Button>
              {deviceSampleOk && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600">
                  <CheckCircle2 className="size-3" /> sample saved
                </span>
              )}
            </div>
            {!deviceSampleOk && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-1 h-6 text-[11px] text-muted-foreground"
                onClick={async () => setDeviceSampleOk(await hasCloneSample(selected.id))}
              >
                Check saved sample
              </Button>
            )}
          </div>

          {/* Batch generation */}
          <div className="rounded-lg border border-border bg-card p-2.5">
            <p className="flex items-center gap-1.5 text-xs font-bold">
              <AudioLines className="size-3.5" /> Auto-dub with AI voices
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {pendingLines.length > 0
                ? `${pendingLines.length} line${pendingLines.length === 1 ? "" : "s"} still need a voice.`
                : "Every voiced character line has a take on the timeline."}
            </p>
            {genBusy ? (
              <div className="mt-2 space-y-1.5">
                <p className="flex items-center gap-1.5 text-xs">
                  <Loader2 className="size-3.5 animate-spin" /> {genLabel || "Working…"} ({genDone}/
                  {genTotal})
                </p>
                <Progress value={genTotal ? (genDone / genTotal) * 100 : 0} />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => {
                    genCancelRef.current = true;
                  }}
                >
                  <X className="size-3" /> Stop generating
                </Button>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  className="h-8"
                  onClick={generateAll}
                  disabled={!pendingLines.length}
                >
                  <Sparkles className="size-3.5" />
                  {pendingLines.length
                    ? `Generate ${pendingLines.length} missing take${pendingLines.length === 1 ? "" : "s"}`
                    : "All lines voiced"}
                </Button>
                <Button variant="outline" size="sm" className="h-8" onClick={generateOne}>
                  <Play className="size-3.5" /> Generate next line for {selected.name}
                </Button>
              </div>
            )}
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              Generated takes are real timeline clips — mix, edit and export them like recordings.
              Existing takes are never overwritten.
            </p>
          </div>
        </div>
      )}

      {/* Clone voice dialog */}
      <Dialog open={cloneOpen} onOpenChange={(o) => !cloneBusy && setCloneOpen(o)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mic className="size-4" /> Clone a voice with ElevenLabs
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Record or upload a clean 10–30 second sample of the voice you want to clone. The
              sample goes to your own ElevenLabs account — ElevenLabs offers a free tier with 10k
              credits per month.
            </p>
            <div>
              <Label className="text-xs text-muted-foreground">Voice name</Label>
              <Input
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                placeholder="e.g. Narrator"
                className="mt-1 h-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {recording ? (
                <Button variant="destructive" size="sm" onClick={stopCloneSample}>
                  <Square className="size-3.5" /> Stop ({Math.round(recMs / 1000)}s)
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={startCloneSample}>
                  <Mic className="size-3.5" /> Record sample
                </Button>
              )}
              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-input px-2.5 text-xs hover:bg-accent">
                <Upload className="size-3.5" /> Upload audio
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => onSampleFile(e.target.files?.[0] ?? null)}
                />
              </label>
              {cloneSample && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                  <CheckCircle2 className="size-3.5" />
                  {Math.round(cloneSample.ms / 1000)
                    ? `${Math.round(cloneSample.ms / 1000)}s sample`
                    : "sample ready"}
                </span>
              )}
            </div>
            {cloneSample && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setCloneSample(null)}
              >
                Remove sample
              </Button>
            )}
            <label className="flex cursor-pointer items-start gap-2 text-xs">
              <Checkbox
                checked={cloneConsent}
                onCheckedChange={(v) => setCloneConsent(!!v)}
                className="mt-0.5"
              />
              <span>
                I confirm I have the legal right to clone this voice and consent to the sample being
                processed by ElevenLabs.
              </span>
            </label>
            <div className="flex gap-2">
              <Button
                className="flex-1"
                disabled={cloneBusy || !cloneSample || !cloneConsent}
                onClick={runClone}
              >
                {cloneBusy ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Cloning…
                  </>
                ) : (
                  <>
                    <Sparkles className="size-4" /> Create clone
                  </>
                )}
              </Button>
              {!hasEleven && (
                <a
                  href="https://elevenlabs.io/app/settings/api-keys"
                  target="_blank"
                  rel="noreferrer"
                >
                  <Button variant="outline">
                    <Download className="size-4" /> Get free key
                  </Button>
                </a>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
