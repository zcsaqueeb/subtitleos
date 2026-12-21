import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Archive,
  BookOpen,
  Clapperboard,
  FileText,
  Film,
  Flame,
  History,
  Languages,
  LayoutDashboard,
  Mic,
  Plug,
  Search,
  Settings,
  Sparkles,
  Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { readDraft } from "@/lib/local-draft";

export const studioSections = [
  {
    label: "Subtitle suite",
    items: [
      { to: "/app", label: "Subtitle Translator", icon: Languages },
      { to: "/batch", label: "Batch ZIP Translator", icon: Archive },
      { to: "/transcribe", label: "Transcribe", icon: Mic },
    ],
  },
  {
    label: "Dubbing Studio",
    items: [
      { to: "/dub/movie", label: "Movie Dubbing (ADR)", icon: Film },
      { to: "/dub", label: "AI Dubbing Studio", icon: Volume2 },
    ],
  },
  {
    label: "Video & audio",
    items: [
      { to: "/editor", label: "Video Editor", icon: Clapperboard },
      { to: "/burn", label: "Burn Subtitles", icon: Flame },
    ],
  },
  {
    label: "AI intelligence",
    items: [
      { to: "/summarize", label: "Video & Audio Summary", icon: Sparkles },
      { to: "/book", label: "Book & Manga Translation", icon: BookOpen },
    ],
  },
  {
    label: "Workspace",
    items: [
      { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { to: "/history", label: "History", icon: History },
      { to: "/connectors", label: "Connectors", icon: Plug },
      { to: "/settings", label: "Settings & Privacy", icon: Settings },
    ],
  },
] as const;

export function StudioSearch() {
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Array<{ to: "/app" | "/transcribe"; label: string }>>([]);
  const navigate = useNavigate();
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, []);
  useEffect(() => {
    if (!open) return;
    const next: typeof drafts = [];
    for (const item of [
      { key: "translator", to: "/app" as const, fallback: "Subtitle draft" },
      { key: "transcribe", to: "/transcribe" as const, fallback: "Transcript draft" },
    ]) {
      const saved = readDraft<{
        v?: {
          content?: string;
          result?: string;
          srt?: string;
          fileName?: string;
          outName?: string;
        };
      }>(item.key);
      if (saved?.v && (saved.v.content || saved.v.result || saved.v.srt))
        next.push({ to: item.to, label: saved.v.fileName || saved.v.outName || item.fallback });
    }
    setDrafts(next);
  }, [open]);
  const go = (to: string) => {
    setOpen(false);
    navigate({ to });
  };
  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        aria-label="Search studio tools"
        className="studio-search h-10 gap-3 text-muted-foreground"
      >
        <Search className="size-4" />
        <span className="hidden lg:inline">Find a tool</span>
        <kbd className="hidden rounded border border-border px-1.5 font-mono text-[10px] lg:inline">
          ⌘ K
        </kbd>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="w-[calc(100%-2rem)] overflow-hidden p-0"
          aria-describedby="studio-search-description"
        >
          <DialogTitle className="sr-only">Find a studio tool</DialogTitle>
          <DialogDescription id="studio-search-description" className="sr-only">
            Search tools and saved subtitle drafts.
          </DialogDescription>
          <Command>
            <CommandInput placeholder="Search tools and drafts…" />
            <CommandList className="max-h-[65dvh] p-2">
              <CommandEmpty>No matching tools or drafts.</CommandEmpty>
              {drafts.length > 0 && (
                <CommandGroup heading="Saved on this device">
                  {drafts.map((draft) => (
                    <CommandItem key={draft.to} onSelect={() => go(draft.to)}>
                      <FileText />
                      {draft.label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {studioSections.map((section) => (
                <CommandGroup key={section.label} heading={section.label}>
                  {section.items.map((item) => (
                    <CommandItem
                      key={item.to}
                      value={`${item.label} ${section.label}`}
                      onSelect={() => go(item.to)}
                    >
                      <item.icon />
                      {item.label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
              <CommandGroup heading="Explore">
                <CommandItem onSelect={() => go("/")}>
                  <Film />
                  SubtitleOS home
                </CommandItem>
              </CommandGroup>
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function LocalStatus() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    setAvailable(typeof window.indexedDB !== "undefined");
  }, []);
  if (!available) return null;
  return (
    <span className="hidden items-center gap-2 text-xs text-muted-foreground xl:flex">
      <span className="size-1.5 rounded-full bg-home-mint" />
      Local editing available
    </span>
  );
}
