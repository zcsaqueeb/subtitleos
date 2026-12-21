import { useEffect } from "react";
import { toast } from "sonner";

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Deters casual inspection: right-click, F12, inspect/source/save shortcuts. */
export function StudioSecurity() {
  useEffect(() => {
    let lastToast = 0;
    const notify = () => {
      const now = Date.now();
      if (now - lastToast < 2500) return;
      lastToast = now;
      toast.warning("This action is disabled on SubtitleOS.");
    };

    const onContextMenu = (e: MouseEvent) => {
      if (isEditable(e.target)) return;
      e.preventDefault();
      notify();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const blocked =
        e.key === "F12" ||
        (mod && e.shiftKey && ["i", "j", "c", "k"].includes(key)) ||
        (e.metaKey && e.altKey && ["i", "j", "c", "u"].includes(key)) ||
        (mod && !e.shiftKey && (key === "u" || key === "s"));
      if (!blocked) return;
      e.preventDefault();
      e.stopPropagation();
      notify();
    };

    const onDragStart = (e: DragEvent) => {
      if (e.target instanceof HTMLImageElement) e.preventDefault();
    };

    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("dragstart", onDragStart, true);

    console.log("%cStop!", "color:#f5b942;font-size:40px;font-weight:800;");
    console.log(
      "%cThis area is for developers. Pasting code here can let others steal your keys and projects.",
      "font-size:14px;",
    );

    return () => {
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("dragstart", onDragStart, true);
    };
  }, []);
  return null;
}
