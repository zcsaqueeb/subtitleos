import { cn } from "@/lib/utils";

export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "comic-wordmark inline-flex shrink-0 items-center gap-2 font-display text-3xl leading-none text-foreground",
        className,
      )}
    >
      <span aria-hidden="true" className="wordmark-badge">
        <span className="wordmark-lines" />
        <span className="wordmark-wave">
          <i />
          <i />
          <i />
        </span>
      </span>
      <span>
        Subtitle<span className="text-studio-cyan">OS</span>
      </span>
    </span>
  );
}
