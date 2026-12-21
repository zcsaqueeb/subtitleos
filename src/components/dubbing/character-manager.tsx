// Movie Dubbing Studio — character manager.
// One user can voice many characters; each character has its own color,
// volume, pan, FX preset, voice-actor note and (optionally) its own timeline
// track so takes land on separate rows.

import { useState } from "react";
import { Plus, Trash2, UserRound, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  FX_LABEL,
  STUDIO_VOICE_FX,
  type StudioCharacter,
  type StudioVoiceFx,
} from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

type Props = {
  characters: StudioCharacter[];
  dialogueCounts: Record<string, number>;
  selectedId: string | null;
  canRecord: boolean;
  onSelect: (id: string) => void;
  onAdd: (name: string) => void;
  onUpdate: (id: string, patch: Partial<StudioCharacter>) => void;
  onDelete: (id: string) => void;
  onCreateTrack: (id: string) => void;
  charactersWithTracks: Set<string>;
};

export function CharacterManager(props: Props) {
  const {
    characters,
    dialogueCounts,
    selectedId,
    onSelect,
    onAdd,
    onUpdate,
    onDelete,
    onCreateTrack,
    charactersWithTracks,
  } = props;
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const selected = characters.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-border p-3">
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) {
              onAdd(newName.trim());
              setNewName("");
            }
          }}
        >
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New character name…"
            className="h-9"
          />
          <Button
            type="submit"
            size="icon"
            variant="secondary"
            aria-label="Add character"
            disabled={!newName.trim()}
          >
            <Plus className="size-4" />
          </Button>
        </form>
      </div>

      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {characters.map((c) => {
          const count = dialogueCounts[c.id] ?? 0;
          const active = c.id === selectedId;
          const isEditing = editingId === c.id;
          return (
            <li key={c.id}>
              <div
                role="button"
                tabIndex={0}
                onClick={() => onSelect(c.id)}
                onKeyDown={(e) => e.key === "Enter" && onSelect(c.id)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg border-2 px-2.5 py-2 transition-colors",
                  active
                    ? "border-foreground bg-card shadow-[2px_2px_0_var(--ink)]"
                    : "border-transparent hover:border-border hover:bg-muted/50",
                )}
              >
                <span
                  className="size-4 shrink-0 rounded-full border-2 border-foreground/20"
                  style={{ background: c.color }}
                  aria-hidden
                />
                {isEditing ? (
                  <Input
                    autoFocus
                    value={draft}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        onUpdate(c.id, { name: draft.trim() || c.name });
                        setEditingId(null);
                      }
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    onBlur={() => {
                      onUpdate(c.id, { name: draft.trim() || c.name });
                      setEditingId(null);
                    }}
                    className="h-7 text-xs"
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left text-sm font-semibold"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(c.id);
                      setDraft(c.name);
                    }}
                    title="Rename"
                  >
                    {c.name}
                  </button>
                )}
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {count} {count === 1 ? "line" : "lines"}
                </span>
                {charactersWithTracks.has(c.id) && (
                  <Layers
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-label="Own timeline track"
                  />
                )}
              </div>
            </li>
          );
        })}
        {characters.length === 0 && (
          <li className="p-3 text-xs text-muted-foreground">
            Add a character to start assigning lines.
          </li>
        )}
      </ul>

      {selected && (
        <div className="space-y-3 border-t border-border p-3">
          <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-muted-foreground">
            <UserRound className="size-3.5" /> {selected.name}
          </p>
          <div>
            <Label className="text-xs text-muted-foreground">Voice actor / note</Label>
            <Input
              value={selected.voiceActor}
              onChange={(e) => onUpdate(selected.id, { voiceActor: e.target.value })}
              placeholder="Who voices this character?"
              className="mt-1 h-8 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs text-muted-foreground">Volume</Label>
              <Slider
                value={[selected.volume]}
                min={0}
                max={2}
                step={0.05}
                onValueChange={(v) => onUpdate(selected.id, { volume: v[0] })}
                className="mt-2"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Pan</Label>
              <Slider
                value={[selected.pan]}
                min={-1}
                max={1}
                step={0.1}
                onValueChange={(v) => onUpdate(selected.id, { pan: v[0] })}
                className="mt-2"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Voice effect</Label>
            <select
              value={selected.fx}
              onChange={(e) => onUpdate(selected.id, { fx: e.target.value as StudioVoiceFx })}
              className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-xs"
            >
              {STUDIO_VOICE_FX.map((f) => (
                <option key={f} value={f}>
                  {FX_LABEL[f]}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-muted-foreground">
              Default FX applied to this character's takes while recording.
            </p>
          </div>
          <div className="flex gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="flex-1"
              onClick={() => onCreateTrack(selected.id)}
              disabled={charactersWithTracks.has(selected.id)}
            >
              <Layers className="size-3.5" />
              {charactersWithTracks.has(selected.id) ? "Has own track" : "Give own track"}
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              className="text-destructive"
              aria-label="Delete character"
              onClick={() => onDelete(selected.id)}
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
