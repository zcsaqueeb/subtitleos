import { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertTriangle, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { reportLovableError } from "@/lib/lovable-error-reporting";
import { clearDeviceData } from "@/lib/device-storage";

// A crash here used to mean a dead tab: heavy jobs throw inside a component,
// no boundary catches it, the user sees a blank screen and reports
// "the website crashed". This boundary turns any render-time failure into a
// recoverable screen that keeps the rest of the app usable.

type Props = { children: ReactNode };
type State = { error: Error | null };

class CrashBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[crash-guard]", error, info.componentStack);
    reportLovableError(error, { boundary: "crash_guard", componentStack: info.componentStack });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
        <div className="max-w-lg space-y-4 rounded-2xl border border-destructive/40 bg-card p-8 text-center shadow-sm">
          <AlertTriangle className="mx-auto h-8 w-8 text-destructive" />
          <h1 className="font-heading text-xl uppercase">This tool hit a snag</h1>
          <p className="text-sm text-muted-foreground">
            Something went wrong while rendering this page. Your saved work is intact — you can
            retry the tool, reload the site, or clear saved data if the problem repeats.
          </p>
          {error.message && (
            <p className="break-words rounded-lg bg-muted/50 p-2 font-mono text-xs text-muted-foreground">
              {error.message}
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => this.setState({ error: null })}>
              <RotateCcw /> Try again
            </Button>
            <Button variant="outline" onClick={() => window.location.reload()}>
              <RefreshCw /> Reload page
            </Button>
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={() => {
                if (
                  !window.confirm("Clear all saved SubtitleOS data in this browser, then reload?")
                )
                  return;
                clearDeviceData()
                  .catch(() => undefined)
                  .finally(() => window.location.reload());
              }}
            >
              <Trash2 /> Clear saved data
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

// Async failures (event handlers, promises) never trigger a React boundary —
// surface them as a toast instead of a silent console error.
let lastToastAt = 0;
function toastRuntimeError(kind: "error" | "unhandledrejection", error: unknown) {
  const now = Date.now();
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown runtime error";
  console.error(`[crash-guard:${kind}]`, error);
  if (now - lastToastAt < 8_000) return; // never toast-spam during a crash loop
  lastToastAt = now;
  toast.error("Unexpected error", {
    description: message.slice(0, 300) + " — the app kept running; retry the last action.",
  });
}

/** Install window-level error handlers once. Hook, called from the root. */
export function useCrashHandlers() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (event.error) toastRuntimeError("error", event.error);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      toastRuntimeError("unhandledrejection", event.reason);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
}

export function CrashGuard({ children }: { children: ReactNode }) {
  return <CrashBoundary>{children}</CrashBoundary>;
}
