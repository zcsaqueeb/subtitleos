// Movie Dubbing Studio — top toolbar: project identity, imports, undo/redo,
// save state and the export entry point. Everything a session needs in one row.

import { useRef, useState } from "react";
import {
  CircleHelp,
  Clapperboard,
  Download,
  FilePlus2,
  FolderOpen,
  Import,
  Keyboard,
  Languages,
  Music,
  Redo2,
  Save,
  Scissors,
  Undo2,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { StudioProjectMeta } from "@/lib/dub-studio-model";
import { cn } from "@/lib/utils";

type Props = {
  projectName: string;
  projects: StudioProjectMeta[];
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasVideo: boolean;
  hasDialogue: boolean;
  onRename: (name: string) => void;
  onNewProject: () => void;
  onOpenProject: (id: string) => void;
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onImportVideo: (file: File) => void;
  onImportSubtitles: (file: File) => void;
  onPasteScript: () => void;
  onImportAudio: (files: FileList, kind: "music" | "sfx") => void;
  onAutoTranscribe: () => void;
  onTranslate: () => void;
  onExportSrt: () => void;
  onExport: () => void;
  onShortcuts: () => void;
  onGuide: () => void;
  transcribing: boolean;
  translating: boolean;
};

function ToolButton(
  props: React.PropsWithChildren<{
    label: string;
    onClick?: () => void;
    disabled?: boolean;
    active?: boolean;
  }>,
) {
  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            onClick={props.onClick}
            disabled={props.disabled}
            className={cn(props.active && "border-foreground bg-comic-cyan text-foreground")}
          >
            {props.children}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{props.label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function StudioToolbar(props: Props) {
  const videoRef = useRef<HTMLInputElement | null>(null);
  const subsRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLInputElement | null>(null);
  const audioKind = useRef<"music" | "sfx">("music");
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(props.projectName);

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-card/60 px-2.5 py-2">
      {/* Project identity */}
      <div className="flex min-w-0 items-center gap-1.5">
        <Clapperboard className="size-4 shrink-0 text-muted-foreground" />
        {renaming ? (
          <input
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={() => {
              setRenaming(false);
              if (nameDraft.trim() && nameDraft.trim() !== props.projectName)
                props.onRename(nameDraft.trim());
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setRenaming(false);
            }}
            className="h-7 w-44 rounded-md border border-border bg-background px-2 text-sm font-bold"
            aria-label="Project name"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setNameDraft(props.projectName);
              setRenaming(true);
            }}
            className="max-w-44 truncate rounded-md px-1.5 py-0.5 text-sm font-bold hover:bg-accent"
            title="Click to rename the project"
          >
            {props.projectName}
            {props.dirty && (
              <span className="ml-1 text-amber-500" title="Unsaved changes">
                ●
              </span>
            )}
          </button>
        )}
        <span
          className={cn(
            "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
            props.saving
              ? "bg-muted text-muted-foreground"
              : props.dirty
                ? "bg-amber-500/15 text-amber-600"
                : "bg-emerald-500/15 text-emerald-600",
          )}
        >
          {props.saving ? "Saving…" : props.dirty ? "Unsaved" : "Saved"}
        </span>
      </div>

      {/* Project list + new */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <FolderOpen className="size-3.5" /> Projects
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
          <DropdownMenuItem onClick={props.onNewProject}>
            <FilePlus2 className="size-4" /> New project
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Saved on this device</DropdownMenuLabel>
          {props.projects.length === 0 && (
            <DropdownMenuItem disabled>No saved projects yet</DropdownMenuItem>
          )}
          {props.projects.map((p) => (
            <DropdownMenuItem key={p.id} onClick={() => props.onOpenProject(p.id)}>
              <span className="min-w-0 flex-1 truncate">
                {p.name}
                <span className="ml-1.5 text-[10px] text-muted-foreground">
                  {p.takeCount} takes · {p.dialogueCount} lines
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Imports */}
      <ToolButton
        label={props.hasVideo ? "Replace the movie" : "Import movie (video file)"}
        onClick={() => videoRef.current?.click()}
      >
        <Import className="size-3.5" /> Movie
      </ToolButton>
      <input
        ref={videoRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onImportVideo(f);
          e.target.value = "";
        }}
      />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <Scissors className="size-3.5" /> Script{" "}
            <span className="text-[10px] text-muted-foreground">▾</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onClick={() => subsRef.current?.click()}>
            <Import className="size-4" /> Import SRT / VTT / ASS file
          </DropdownMenuItem>
          <DropdownMenuItem onClick={props.onPasteScript}>
            <Import className="size-4" /> Paste a plain script…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={props.onAutoTranscribe}
            disabled={!props.hasVideo || props.transcribing}
          >
            <Wand2 className="size-4" />{" "}
            {props.transcribing ? "Transcribing…" : "Auto-transcribe movie audio"}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={props.onTranslate}
            disabled={!props.hasDialogue || props.translating}
          >
            <Languages className="size-4" />{" "}
            {props.translating ? "Translating…" : "Translate dialogue"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={props.onExportSrt} disabled={!props.hasDialogue}>
            <Download className="size-4" /> Export dialogue as SRT
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={subsRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.txt,text/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onImportSubtitles(f);
          e.target.value = "";
        }}
      />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <Music className="size-3.5" /> Audio{" "}
            <span className="text-[10px] text-muted-foreground">▾</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onClick={() => {
              audioKind.current = "music";
              audioRef.current?.click();
            }}
          >
            <Music className="size-4" /> Import music bed
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              audioKind.current = "sfx";
              audioRef.current?.click();
            }}
          >
            <Import className="size-4" /> Import sound effect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={audioRef}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files;
          if (files?.length) props.onImportAudio(files, audioKind.current);
          e.target.value = "";
        }}
      />

      <div className="ml-auto flex items-center gap-1.5">
        <ToolButton label="Undo (Ctrl+Z)" onClick={props.onUndo} disabled={!props.canUndo}>
          <Undo2 className="size-3.5" />
        </ToolButton>
        <ToolButton label="Redo (Ctrl+Shift+Z)" onClick={props.onRedo} disabled={!props.canRedo}>
          <Redo2 className="size-3.5" />
        </ToolButton>
        <ToolButton label="Save project (Ctrl+S)" onClick={props.onSave}>
          <Save className="size-3.5" />
        </ToolButton>
        <ToolButton label="How to use the studio" onClick={props.onGuide}>
          <CircleHelp className="size-3.5" />
        </ToolButton>
        <ToolButton label="Keyboard shortcuts (?)" onClick={props.onShortcuts}>
          <Keyboard className="size-3.5" />
        </ToolButton>
        <Button size="sm" onClick={props.onExport} className="font-bold">
          <Download className="size-3.5" /> Export movie
        </Button>
      </div>
    </div>
  );
}
