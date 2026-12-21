import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

const AppearanceContext = createContext<{
  night: boolean;
  toggle: (origin?: { x: number; y: number }) => void;
}>({
  night: false,
  toggle: () => {},
});

// Structural type so this compiles whether or not the installed DOM lib ships
// the View Transitions API types.
type ViewTransitionLike = { finished: Promise<void>; ready: Promise<void> };
type DocWithViewTransition = Document & {
  startViewTransition?: (update?: () => void | Promise<void>) => ViewTransitionLike;
};

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [night, setNight] = useState(false);
  const [ready, setReady] = useState(false);
  const fadeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    try {
      setNight(localStorage.getItem("subtitleos.appearance") === "night");
    } catch {
      /* Session-only appearance when storage is blocked. */
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    document.documentElement.classList.toggle("dark", night);
    // Keep the browser UI (mobile address bar, status bar) in the same theme
    // so switching at night never flashes a white chrome around the app.
    try {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", night ? "#1c1c1e" : "#FFFFFF");
    } catch {
      /* ignore */
    }
    try {
      localStorage.setItem("subtitleos.appearance", night ? "night" : "light");
    } catch {
      /* Appearance still works without persistence. */
    }
  }, [night, ready]);

  // Apply the theme class synchronously. The View Transition snapshot must
  // capture the NEW theme — passive effects would land one paint too late.
  const applyNow = (next: boolean) => {
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("subtitleos.appearance", next ? "night" : "light");
    } catch {
      /* Appearance still works without persistence. */
    }
  };

  const toggle = (origin?: { x: number; y: number }) => {
    if (typeof window === "undefined") return;
    const next = !night;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
    const doc = document as DocWithViewTransition;

    if (reduceMotion || typeof doc.startViewTransition !== "function") {
      // Fallback: a short global color crossfade instead of the circular reveal.
      document.documentElement.classList.add("theme-fade");
      flushSync(() => {
        setNight(next);
        applyNow(next);
      });
      window.clearTimeout(fadeTimer.current);
      fadeTimer.current = window.setTimeout(
        () => document.documentElement.classList.remove("theme-fade"),
        420,
      );
      return;
    }

    const x = origin?.x ?? window.innerWidth / 2;
    const y = origin?.y ?? 40;
    let transition: ViewTransitionLike;
    try {
      transition = doc.startViewTransition(() => {
        flushSync(() => {
          setNight(next);
          applyNow(next);
        });
      });
    } catch {
      setNight(next);
      applyNow(next);
      return;
    }
    void transition.ready
      .then(() => {
        const radius = Math.hypot(
          Math.max(x, window.innerWidth - x),
          Math.max(y, window.innerHeight - y),
        );
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`],
          },
          {
            duration: 560,
            easing: "cubic-bezier(0.3, 0, 0.25, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        /* Transition skipped (rapid toggle, hidden tab) — theme is already applied. */
      });
  };

  return (
    <AppearanceContext.Provider value={{ night, toggle }}>{children}</AppearanceContext.Provider>
  );
}

export function NightToggle() {
  const { night, toggle } = useContext(AppearanceContext);
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    // Reveal the new theme from the toggle button itself.
    const rect = event.currentTarget.getBoundingClientRect();
    toggle({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  };
  return (
    <Button
      variant="outline"
      size="icon"
      className="night-toggle shrink-0"
      onClick={onClick}
      aria-label={night ? "Switch to day mode" : "Switch to night mode"}
      aria-pressed={night}
      title={night ? "Day mode" : "Night mode"}
    >
      {night ? <Sun className="night-icon" /> : <Moon className="night-icon" />}
    </Button>
  );
}
