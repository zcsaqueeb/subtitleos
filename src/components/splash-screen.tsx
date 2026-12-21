import { useEffect, useState } from "react";
import { Wordmark } from "@/components/wordmark";

/**
 * Branded splash shown while the site hydrates on open. The overlay is part
 * of the SSR HTML, so it hides the white flash while fonts and JS arrive;
 * it fades out as soon as fonts are ready (min ~0.9 s on first visit, a
 * quick beat on repeat visits in the same tab session). CSS auto-hides it
 * even if scripts never run, and reduced-motion users never see it at all.
 */
const SEEN_KEY = "subtitleos.splash.seen";

type DocWithFonts = Document & { fonts?: { ready: Promise<unknown> } };

export function SplashScreen() {
  const [phase, setPhase] = useState<"show" | "hide" | "gone">("show");

  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    let seen = false;
    try {
      seen = sessionStorage.getItem(SEEN_KEY) === "1";
    } catch {
      /* storage blocked — treat as first visit */
    }
    const minDelay = seen ? 260 : 950;
    const started = Date.now();
    const fontsReady = ((document as DocWithFonts).fonts?.ready ??
      Promise.resolve()) as Promise<unknown>;
    Promise.race([
      fontsReady,
      new Promise((resolve) => timers.push(window.setTimeout(resolve, 1600))),
    ]).then(() => {
      if (cancelled) return;
      const wait = Math.max(0, minDelay - (Date.now() - started));
      timers.push(
        window.setTimeout(() => {
          if (cancelled) return;
          setPhase("hide");
          timers.push(
            window.setTimeout(() => {
              if (cancelled) return;
              setPhase("gone");
              try {
                sessionStorage.setItem(SEEN_KEY, "1");
              } catch {
                /* best-effort */
              }
            }, 430),
          );
        }, wait),
      );
    });
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  if (phase === "gone") return null;
  return (
    <div
      className={`splash-screen ${phase === "hide" ? "splash-hide" : ""}`}
      aria-hidden={phase !== "show"}
    >
      <div className="splash-logo">
        <Wordmark className="text-4xl sm:text-5xl" />
      </div>
      <div className="splash-bar" />
    </div>
  );
}
