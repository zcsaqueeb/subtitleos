// Movie Dubbing Studio — live voice recording panel.
// Three ADR modes: continuous dubbing, dialogue-by-dialogue, loop recording.
// Includes device selection, level meter, FX chips, countdown/tail controls
// and the take list (preview / rename / offset / accept / delete).

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Circle,
  Clock,
  Download,
  Import,
  Mic,
  Repeat,
  Square,
  Trash2,
  Check,
  ArrowRightLeft,
  Radio,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { LevelMeter } from "@/components/dubbing/waveform";
import {
  formatClock,
  STUDIO_VOICE_FX,
  FX_LABEL,
  type StudioCharacter,
  type StudioDialogue,
  type StudioTake,
  type StudioVoiceFx,
} from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

export type RecordingMode = "continuous" | "dialogue" | "loop";
export type RecState = "idle" | "preparing" | "countdown" | "recording";

export type TakeRow = {
  take: StudioTake;
  character: StudioCharacter | null;
  dialogue: StudioDialogue | null;
  isActive: boolean;
};

type Props = {
  mode: RecordingMode;
  onModeChange: (mode: RecordingMode) => void;
  recState: RecState;
  micLevel: number;
  elapsedMs: number;
  countdownSec: number | null;
  fx: StudioVoiceFx;
  onFxChange: (fx: StudioVoiceFx) => void;
  monitor: boolean;
  onMonitorChange: (v: boolean) => void;
  cleanMic: boolean;
  onCleanMicChange: (v: boolean) => void;
  countdownMs: number;
  onCountdownMsChange: (v: number) => void;
  tailMs: number;
  onTailMsChange: (v: number) => void;
  autoAdvance: boolean;
  onAutoAdvanceChange: (v: boolean) => void;
  devices: MediaDeviceInfo[];
  deviceId: string | null;
  onDeviceChange: (id: string) => void;
  onRefreshDevices: () => void;
  activeDialogue: StudioDialogue | null;
  activeCharacter: StudioCharacter | null;
  canRecord: boolean;
  micDenied: boolean;
  onRecord: () => void;
  onStop: () => void;
  takes: TakeRow[];
  objectUrls: Map<string, string>;
  onAcceptTake: (id: string) => void;
  onDeleteTake: (id: string) => void;
  onRenameTake: (id: string, label: string) => void;
  onOffsetTake: (id: string, deltaMs: number) => void;
  onPreviewTake: (id: string) => void;
  onImportAudioTake: (file: File) => void;
};

const MODE_INFO: Record<RecordingMode, { label: string; hint: string; icon: typeof Video }> = {
  continuous: {
    label: "Continuous",
    hint: "The movie plays through — read every line as it appears. One take covers the whole session.",
    icon: Video,
  },
  dialogue: {
    label: "Line by line",
    hint: "One line at a time: countdown, record inside the dialogue window, accept or retake.",
    icon: Mic,
  },
  loop: {
    label: "Loop",
    hint: "Replays the dialogue scene in a loop — record a take on every pass, then pick the best.",
    icon: Repeat,
  },
};

export function RecordingPanel(props: Props) {
  const {
    mode,
    onModeChange,
    recState,
    micLevel,
    elapsedMs,
    countdownSec,
    fx,
    onFxChange,
    monitor,
    onMonitorChange,
    cleanMic,
    onCleanMicChange,
    countdownMs,
    onCountdownMsChange,
    tailMs,
    onTailMsChange,
    autoAdvance,
    onAutoAdvanceChange,
    devices,
    deviceId,
    onDeviceChange,
    onRefreshDevices,
    activeDialogue,
    activeCharacter,
    canRecord,
    micDenied,
    onRecord,
    onStop,
    takes,
    objectUrls,
    onAcceptTake,
    onDeleteTake,
    onRenameTake,
    onOffsetTake,
    onPreviewTake,
    onImportAudioTake,
  } = props;
  const audioImportRef = useRef<HTMLInputElement | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const recording = recState === "recording";
  const busy = recState !== "idle";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      {/* Mode selector */}
      <div className="border-b border-border p-3">
        <div className="grid grid-cols-3 gap-1.5">
          {(Object.keys(MODE_INFO) as RecordingMode[]).map((m) => {
            const info = MODE_INFO[m];
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                disabled={busy}
                onClick={() => onModeChange(m)}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-lg border-2 px-1 py-2 text-[10px] font-semibold leading-tight transition-colors disabled:opacity-50",
                  active
                    ? "border-foreground bg-comic-yellow text-foreground shadow-[3px_3px_0_var(--ink)]"
                    : "border-border bg-card text-muted-foreground hover:border-foreground/40",
                )}
                title={info.hint}
              >
                <info.icon className="size-4" />
                {info.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          {MODE_INFO[mode].hint}
        </p>
      </div>

      {/* Mic setup */}
      <div className="space-y-2.5 border-b border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <Label
            htmlFor="studio-mic"
            className="text-xs font-bold uppercase tracking-wide text-muted-foreground"
          >
            Microphone
          </Label>
          <Button variant="ghost" size="sm" onClick={onRefreshDevices} title="Refresh device list">
            <ArrowRightLeft className="size-3.5" /> Refresh
          </Button>
        </div>
        <select
          id="studio-mic"
          value={deviceId ?? ""}
          onChange={(e) => onDeviceChange(e.target.value)}
          disabled={recording}
          className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
        >
          <option value="">Default microphone</option>
          {devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `Microphone ${d.deviceId.slice(0, 6)}`}
            </option>
          ))}
        </select>
        <LevelMeter
          level={micLevel}
          active={recState === "recording" || recState === "countdown"}
        />
        {micDenied && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
            Microphone permission was blocked. Allow mic access in your browser (site settings →
            Microphone) and refresh the device list.
          </p>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5">
            <Checkbox
              checked={monitor}
              onCheckedChange={(v) => onMonitorChange(!!v)}
              disabled={recording}
            />
            <Radio className="size-3.5" /> Monitor (headphones)
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <Checkbox
              checked={cleanMic}
              onCheckedChange={(v) => onCleanMicChange(!!v)}
              disabled={recording}
            />
            Noise reduction
          </label>
        </div>
      </div>

      {/* FX */}
      <div className="border-b border-border p-3">
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
          Voice effect
        </p>
        <div className="flex flex-wrap gap-1.5">
          {STUDIO_VOICE_FX.map((f) => (
            <button
              key={f}
              type="button"
              disabled={recording}
              onClick={() => onFxChange(f)}
              className={cn(
                "rounded-full border-2 px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50",
                fx === f
                  ? "border-foreground bg-comic-cyan text-foreground shadow-[2px_2px_0_var(--ink)]"
                  : "border-border bg-card text-muted-foreground hover:border-foreground/40",
              )}
            >
              {FX_LABEL[f]}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          Applied live to your voice — also baked into the final mix. Original takes are always
          kept.
        </p>
      </div>

      {/* Timing controls */}
      <div className="grid grid-cols-2 gap-3 border-b border-border p-3">
        <div>
          <Label htmlFor="countdown-ms" className="text-xs text-muted-foreground">
            Countdown lead
          </Label>
          <div className="mt-1 flex items-center gap-1">
            <input
              id="countdown-ms"
              type="range"
              min={0}
              max={6000}
              step={250}
              value={countdownMs}
              disabled={recording}
              onChange={(e) => onCountdownMsChange(Number(e.target.value))}
              className="w-full accent-foreground"
            />
            <span className="w-10 text-right font-mono text-xs">
              {(countdownMs / 1000).toFixed(1)}s
            </span>
          </div>
        </div>
        <div>
          <Label htmlFor="tail-ms" className="text-xs text-muted-foreground">
            Record tail
          </Label>
          <div className="mt-1 flex items-center gap-1">
            <input
              id="tail-ms"
              type="range"
              min={0}
              max={2000}
              step={100}
              value={tailMs}
              disabled={recording}
              onChange={(e) => onTailMsChange(Number(e.target.value))}
              className="w-full accent-foreground"
            />
            <span className="w-10 text-right font-mono text-xs">{(tailMs / 1000).toFixed(1)}s</span>
          </div>
        </div>
        <label className="col-span-2 flex cursor-pointer items-center gap-1.5 text-xs">
          <Checkbox
            checked={autoAdvance}
            onCheckedChange={(v) => onAutoAdvanceChange(!!v)}
            disabled={recording}
          />
          Auto-advance to the next dialogue after accepting a take
        </label>
      </div>

      {/* Record controls */}
      <div className="border-b border-border p-3">
        <div className="flex items-center gap-2">
          {recording ? (
            <Button className="flex-1" variant="destructive" onClick={onStop}>
              <Square className="size-4" /> Stop take ({formatClock(elapsedMs)})
            </Button>
          ) : (
            <Button className="flex-1" onClick={onRecord} disabled={!canRecord || busy}>
              <Circle className="size-4 fill-destructive text-destructive" />
              {recState === "countdown" && countdownSec != null
                ? `Starting in ${countdownSec}…`
                : recState === "preparing"
                  ? "Preparing…"
                  : activeDialogue && mode !== "continuous"
                    ? `Record: ${activeDialogue.text.slice(0, 22)}${activeDialogue.text.length > 22 ? "…" : ""}`
                    : "Record"}
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            title="Import an audio file as a take"
            onClick={() => audioImportRef.current?.click()}
            disabled={busy}
          >
            <Import className="size-4" />
          </Button>
          <input
            ref={audioImportRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportAudioTake(f);
              e.target.value = "";
            }}
          />
        </div>
        {mode !== "continuous" && activeDialogue && (
          <p className="mt-2 text-[11px] text-muted-foreground">
            Target window {formatClock(activeDialogue.startMs)} →{" "}
            {formatClock(activeDialogue.endMs)}
            {activeCharacter ? ` · ${activeCharacter.name}` : ""}
          </p>
        )}
        {!canRecord && (
          <p className="mt-2 text-[11px] text-amber-600">
            Import a movie first — recordings follow the movie clock.
          </p>
        )}
      </div>

      {/* Takes */}
      <div className="min-h-0 flex-1 p-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            <AudioLines className="size-3.5" /> Takes ({takes.length})
          </p>
        </div>
        {takes.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No takes yet. Hit record and speak — every pass is saved here with the movie position it
            belongs to.
          </p>
        ) : (
          <ul className="space-y-2">
            {takes.map(({ take, character, dialogue, isActive }) => (
              <li
                key={take.id}
                className={cn(
                  "rounded-lg border-2 bg-card p-2",
                  isActive ? "border-foreground shadow-[2px_2px_0_var(--ink)]" : "border-border",
                )}
              >
                <div className="flex items-center gap-2">
                  {renaming === take.id ? (
                    <Input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          onRenameTake(take.id, renameDraft.trim() || take.label);
                          setRenaming(null);
                        }
                        if (e.key === "Escape") setRenaming(null);
                      }}
                      onBlur={() => {
                        onRenameTake(take.id, renameDraft.trim() || take.label);
                        setRenaming(null);
                      }}
                      className="h-7 text-xs"
                    />
                  ) : (
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-xs font-semibold hover:underline"
                      onClick={() => {
                        setRenaming(take.id);
                        setRenameDraft(take.label);
                      }}
                      title="Rename take"
                    >
                      {take.label}
                    </button>
                  )}
                  {isActive && <Badge className="bg-comic-yellow text-foreground">In use</Badge>}
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {formatClock(take.durationMs)}
                  </span>
                </div>
                <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  {character && (
                    <span className="inline-flex items-center gap-1">
                      <span
                        className="size-2 rounded-full"
                        style={{ background: character.color }}
                      />
                      {character.name}
                    </span>
                  )}
                  <span>· {dialogue ? "dialogue take" : "free take"}</span>
                  <span>· {FX_LABEL[take.fx]}</span>
                  <span className="inline-flex items-center gap-0.5">
                    <Clock className="size-3" /> {formatClock(take.startMs)}
                  </span>
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {objectUrls.get(take.mediaKey) && (
                    <audio
                      src={objectUrls.get(take.mediaKey)}
                      controls
                      preload="none"
                      className="h-8 w-full"
                    />
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onAcceptTake(take.id)}
                  >
                    <Check className="size-3" /> Use
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => onPreviewTake(take.id)}
                  >
                    Preview
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    title="Shift 100 ms earlier"
                    onClick={() => onOffsetTake(take.id, -100)}
                  >
                    −100ms
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    title="Shift 100 ms later"
                    onClick={() => onOffsetTake(take.id, 100)}
                  >
                    +100ms
                  </Button>
                  <a
                    href={objectUrls.get(take.mediaKey) ?? "#"}
                    download={`${take.label.replace(/[^\w-]+/g, "_")}.webm`}
                    className="inline-flex h-7 items-center rounded-md px-2 text-[11px] text-muted-foreground hover:bg-accent"
                    title="Download take"
                  >
                    <Download className="size-3" />
                  </a>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11px] text-destructive hover:text-destructive"
                    onClick={() => onDeleteTake(take.id)}
                    title="Delete take"
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
