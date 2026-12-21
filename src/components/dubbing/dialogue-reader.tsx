// Movie Dubbing Studio — live dialogue reader / teleprompter.
// Highlights the line matching the video clock, auto-scrolls, colors text by
// character, supports inline editing, translation display and a fullscreen
// teleprompter mode with adjustable font size and countdown ring.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pencil,
  Check,
  Gauge,
  Languages,
  CircleCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { formatClock, type StudioCharacter, type StudioDialogue } from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

type Props = {
  dialogues: StudioDialogue[];
  characters: StudioCharacter[];
  currentTimeMs: number;
  activeDialogueId: string | null;
  selectedDialogueId: string | null;
  recording: boolean;
  countdownMs: number | null;
  targetLanguage: string;
  teleprompterOpen: boolean;
  onTeleprompterOpenChange: (open: boolean) => void;
  onSelect: (id: string) => void;
  onSeek: (ms: number) => void;
  onEdit: (id: string, patch: Partial<StudioDialogue>) => void;
  onPrev: () => void;
  onNext: () => void;
};

function characterColorOf(characters: StudioCharacter[], id: string | null): string | null {
  if (!id) return null;
  return characters.find((c) => c.id === id)?.color ?? null;
}

function characterNameOf(characters: StudioCharacter[], id: string | null): string {
  if (!id) return "Unassigned";
  return characters.find((c) => c.id === id)?.name ?? "Unknown";
}

export function DialogueReader(props: Props) {
  const {
    dialogues,
    characters,
    currentTimeMs,
    activeDialogueId,
    selectedDialogueId,
    recording,
    countdownMs,
    targetLanguage,
    teleprompterOpen,
    onTeleprompterOpenChange,
    onSelect,
    onSeek,
    onEdit,
    onPrev,
    onNext,
  } = props;

  const [fontSize, setFontSize] = useState(15);
  const [autoScroll, setAutoScroll] = useState(true);
  const [showTranslated, setShowTranslated] = useState(!!targetLanguage);
  const teleprompter = teleprompterOpen;
  const setTeleprompter = onTeleprompterOpenChange;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLDivElement | null>(null);

  const sorted = useMemo(() => [...dialogues].sort((a, b) => a.startMs - b.startMs), [dialogues]);

  // Next dialogue countdown: time from now until its start.
  const nextUp = useMemo(() => {
    if (recording) return null;
    return sorted.find((d) => d.startMs > currentTimeMs) ?? null;
  }, [sorted, currentTimeMs, recording]);

  const countdownToNext = useMemo(() => {
    if (!nextUp || countdownMs == null) return null;
    const lead = 6000; // show ring when closer than 6 s
    const delta = nextUp.startMs - currentTimeMs;
    if (delta > lead || delta < -200) return null;
    return { dialogue: nextUp, remaining: Math.max(0, delta), pct: 1 - Math.max(0, delta) / lead };
  }, [nextUp, currentTimeMs, countdownMs]);

  useEffect(() => {
    setShowTranslated(!!targetLanguage);
  }, [targetLanguage]);

  // Auto-scroll active line into view.
  useEffect(() => {
    if (!autoScroll || teleprompter) return;
    activeRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeDialogueId, autoScroll, teleprompter]);

  const startEdit = (d: StudioDialogue) => {
    setEditingId(d.id);
    setDraft(d.text);
  };
  const commitEdit = (id: string) => {
    onEdit(id, { text: draft });
    setEditingId(null);
  };

  const line = (d: StudioDialogue, active: boolean, selected: boolean) => {
    const color = characterColorOf(characters, d.characterId);
    const isEditing = editingId === d.id;
    return (
      <div
        key={d.id}
        ref={active ? activeRef : undefined}
        role="button"
        tabIndex={0}
        onClick={() => onSelect(d.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onSeek(d.startMs);
        }}
        className={cn(
          "group cursor-pointer rounded-lg border-2 px-3 py-2 transition-colors",
          active
            ? "border-foreground bg-card shadow-[3px_3px_0_var(--ink)]"
            : selected
              ? "border-foreground/50 bg-muted/60"
              : "border-transparent hover:border-border hover:bg-muted/40",
        )}
      >
        <div className="mb-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
          <span
            className="inline-block size-2.5 shrink-0 rounded-full border border-foreground/30"
            style={{ background: color ?? "transparent" }}
          />
          <span className="font-semibold text-foreground/80">
            {characterNameOf(characters, d.characterId)}
          </span>
          <button
            type="button"
            className="font-mono underline-offset-2 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              onSeek(d.startMs);
            }}
          >
            {formatClock(d.startMs)}
          </button>
          <span className="ml-auto flex items-center gap-1">
            {d.reviewed && <CircleCheck className="size-3.5 text-emerald-500" />}
            <button
              type="button"
              aria-label="Mark reviewed"
              title={d.reviewed ? "Reviewed" : "Mark as reviewed"}
              className="opacity-0 transition-opacity group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(d.id, { reviewed: !d.reviewed });
              }}
            >
              <CircleCheck
                className={cn(
                  "size-3.5",
                  d.reviewed ? "text-emerald-500" : "text-muted-foreground",
                )}
              />
            </button>
            <button
              type="button"
              aria-label="Edit line"
              title="Edit line"
              className="opacity-0 transition-opacity group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation();
                startEdit(d);
              }}
            >
              <Pencil className="size-3.5 text-muted-foreground hover:text-foreground" />
            </button>
          </span>
        </div>
        {isEditing ? (
          <div onClick={(e) => e.stopPropagation()}>
            <textarea
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  commitEdit(d.id);
                }
                if (e.key === "Escape") setEditingId(null);
              }}
              rows={2}
              className="w-full rounded-md border border-border bg-background p-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <div className="mt-1 flex gap-1">
              <Button size="sm" variant="secondary" onClick={() => commitEdit(d.id)}>
                <Check className="size-3.5" /> Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p
              className={cn(
                "whitespace-pre-wrap leading-snug",
                active ? "font-bold text-foreground" : "text-foreground/85",
              )}
              style={{ fontSize: `${fontSize}px` }}
            >
              {d.text}
            </p>
            {showTranslated && d.translated.trim() && (
              <p
                className="mt-1 whitespace-pre-wrap border-l-2 border-muted-foreground/40 pl-2 italic leading-snug text-muted-foreground"
                style={{ fontSize: `${Math.max(12, fontSize - 2)}px` }}
              >
                {d.translated}
              </p>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" aria-label="Previous dialogue" onClick={onPrev}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="icon-sm" aria-label="Next dialogue" onClick={onNext}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {sorted.length
            ? `${sorted.findIndex((d) => d.id === activeDialogueId) + 1} / ${sorted.length}`
            : "0 / 0"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              checked={autoScroll}
              onCheckedChange={(v) => setAutoScroll(!!v)}
              aria-label="Auto scroll"
            />
            Auto-scroll
          </label>
          {targetLanguage && (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <Checkbox
                checked={showTranslated}
                onCheckedChange={(v) => setShowTranslated(!!v)}
                aria-label="Show translation"
              />
              <Languages className="size-3.5" /> {targetLanguage}
            </label>
          )}
          <label
            className="flex items-center gap-1 text-xs text-muted-foreground"
            title="Reader font size"
          >
            <Gauge className="size-3.5" />
            <input
              type="range"
              min={12}
              max={34}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-16 accent-foreground"
              aria-label="Font size"
            />
          </label>
          <Button variant="outline" size="sm" onClick={() => setTeleprompter(true)}>
            <Maximize2 className="size-3.5" /> Teleprompter
          </Button>
        </div>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
        {sorted.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <p className="font-semibold text-foreground">No dialogue yet</p>
            <p className="max-w-xs">
              Import an SRT / VTT / script from the toolbar, or auto-transcribe the movie audio —
              then read along and record your voice.
            </p>
          </div>
        ) : (
          sorted.map((d) => {
            const active = d.id === activeDialogueId;
            const selected = d.id === selectedDialogueId;
            const within = currentTimeMs >= d.startMs - 2500 && currentTimeMs < d.endMs + 2500;
            return within || active || selected ? line(d, active, selected) : null;
          })
        )}
        {sorted.length > 0 && (
          <p className="px-3 pb-1 pt-2 text-center text-[11px] text-muted-foreground">
            Nearby lines only — scrub the timeline or use prev/next to move around.
          </p>
        )}
      </div>

      {countdownToNext && (
        <div className="border-t border-border px-3 py-2">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>
              Next up: {characterNameOf(characters, countdownToNext.dialogue.characterId)}
            </span>
            <span className="font-mono">{(countdownToNext.remaining / 1000).toFixed(1)}s</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-comic-yellow transition-[width] duration-100"
              style={{ width: `${countdownToNext.pct * 100}%` }}
            />
          </div>
          <p className="mt-1 truncate text-xs text-foreground/80">
            {countdownToNext.dialogue.text}
          </p>
        </div>
      )}

      {teleprompter && (
        <TeleprompterOverlay
          dialogues={sorted}
          characters={characters}
          activeDialogueId={activeDialogueId}
          currentTimeMs={currentTimeMs}
          recording={recording}
          onClose={() => setTeleprompter(false)}
          onSeek={onSeek}
          fontSize={fontSize}
          setFontSize={setFontSize}
        />
      )}
    </div>
  );
}

function TeleprompterOverlay(props: {
  dialogues: StudioDialogue[];
  characters: StudioCharacter[];
  activeDialogueId: string | null;
  currentTimeMs: number;
  recording: boolean;
  fontSize: number;
  setFontSize: (n: number) => void;
  onSeek: (ms: number) => void;
  onClose: () => void;
}) {
  const {
    dialogues,
    characters,
    activeDialogueId,
    currentTimeMs,
    recording,
    fontSize,
    setFontSize,
    onSeek,
    onClose,
  } = props;
  const activeIdx = dialogues.findIndex((d) => d.id === activeDialogueId);
  const active = activeIdx >= 0 ? dialogues[activeIdx] : null;
  const upcoming = dialogues.slice(Math.max(0, activeIdx + 1), Math.max(0, activeIdx + 4));
  const big = Math.max(28, Math.round(fontSize * 2.1));
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Reference line for manual navigation: the active line, or the closest
  // upcoming line when the movie is paused/seeked outside any line.
  const nearestIdx =
    activeIdx >= 0
      ? activeIdx
      : (() => {
          const i = dialogues.findIndex((d) => d.startMs >= currentTimeMs);
          return i === -1 ? dialogues.length - 1 : i;
        })();

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeDialogueId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-background/98 backdrop-blur">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Badge variant="secondary">Teleprompter</Badge>
          {recording && (
            <Badge className="animate-pulse bg-destructive text-destructive-foreground">REC</Badge>
          )}
          <span className="font-mono text-sm text-muted-foreground">
            {formatClock(currentTimeMs)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={20}
            max={64}
            value={big}
            onChange={(e) => setFontSize(Number(e.target.value) / 2.1)}
            className="w-32 accent-foreground"
            aria-label="Teleprompter font size"
          />
          <Button variant="outline" size="sm" onClick={onClose}>
            <Minimize2 className="size-3.5" /> Exit (Esc)
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-10">
        {active ? (
          <div ref={scrollRef} className="mx-auto max-w-4xl">
            <p className="mb-3 text-sm font-bold uppercase tracking-wide text-muted-foreground">
              {characterNameOf(characters, active.characterId)}
            </p>
            <p
              className="whitespace-pre-wrap font-bold leading-tight"
              style={{
                fontSize: `${big}px`,
                color: characterColorOf(characters, active.characterId) ?? "var(--foreground)",
              }}
            >
              {active.text}
            </p>
            {active.translated.trim() && (
              <p
                className="mt-4 text-muted-foreground"
                style={{ fontSize: `${Math.round(big * 0.6)}px` }}
              >
                {active.translated}
              </p>
            )}
            <div className="mt-12 space-y-6 opacity-45">
              {upcoming.map((d) => (
                <div key={d.id}>
                  <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                    {characterNameOf(characters, d.characterId)} · {formatClock(d.startMs)}
                  </p>
                  <p
                    className="whitespace-pre-wrap leading-snug"
                    style={{ fontSize: `${Math.round(big * 0.55)}px` }}
                  >
                    {d.text}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-24 text-center text-muted-foreground">
            Play the movie or jump to a dialogue to start reading.
          </p>
        )}
      </div>
      <div className="flex justify-center gap-2 border-t border-border px-4 py-3">
        <Button
          variant="outline"
          size="sm"
          disabled={dialogues.length === 0}
          onClick={() =>
            onSeek(dialogues[Math.max(0, Math.min(nearestIdx, dialogues.length - 1) - 1)].startMs)
          }
        >
          <ChevronLeft className="size-3.5" /> Prev line
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={dialogues.length === 0}
          onClick={() =>
            onSeek(
              dialogues[
                Math.min(dialogues.length - 1, Math.max(nearestIdx, 0) + (activeIdx >= 0 ? 1 : 0))
              ].startMs,
            )
          }
        >
          Next line <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
