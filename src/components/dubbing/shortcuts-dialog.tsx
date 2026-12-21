// Movie Dubbing Studio — keyboard shortcut reference.

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { STUDIO_SHORTCUTS } from "@/lib/dub-studio-model";

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Studio keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts never fire while you are typing in a text field.
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-1.5">
          {STUDIO_SHORTCUTS.map((s) => (
            <li
              key={s.keys}
              className="flex items-center justify-between gap-4 rounded-md px-1 py-1 text-sm odd:bg-muted/40"
            >
              <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-bold">
                {s.keys}
              </kbd>
              <span className="text-right text-muted-foreground">{s.action}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
