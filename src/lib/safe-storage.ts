// Quota-safe localStorage wrappers. Every writer in the app should go through
// these: a full 5 MB quota must never throw an uncaught QuotaExceededError
// (a top source of "the website crashed" reports after heavy use). Instead the
// write fails softly, the user is told once, and the caller keeps working.

let warnedQuota = false;
let lastQuotaToastAt = 0;

function quotaMessage(key: string) {
  if (key.startsWith("dub:") || key.includes(":audio")) {
    return "Browser storage is full — this dub track may not survive a reload. Export your work to keep it.";
  }
  return "Browser storage is full — older saved work may not persist. Export or clear saved projects in Settings.";
}

function warnQuota(key: string) {
  console.warn(`[storage] quota exceeded writing "${key}" — write skipped`);
  // Rate-limit the visible warning: once per session per burst.
  const now = Date.now();
  if (!warnedQuota || now - lastQuotaToastAt > 60_000) {
    warnedQuota = true;
    lastQuotaToastAt = now;
    if (typeof window !== "undefined") {
      try {
        // Dynamic import-free: sonner is already in the bundle.
        void import("sonner").then(({ toast }) =>
          toast.warning("Storage is full", { description: quotaMessage(key) }),
        );
      } catch {
        /* toast is best-effort */
      }
    }
  }
}

export type SafeWriteResult = "ok" | "quota" | "error";

export function safeSetItem(key: string, value: string): SafeWriteResult {
  if (typeof window === "undefined") return "error";
  try {
    window.localStorage.setItem(key, value);
    return "ok";
  } catch (err) {
    const name = (err as { name?: string } | null)?.name ?? "";
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") {
      warnQuota(key);
      return "quota";
    }
    console.warn(`[storage] write failed for "${key}"`, err);
    return "error";
  }
}

export function safeGetItem(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeRemoveItem(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Serialize + persist a JSON value safely; returns false when it did not fit. */
export function safeSetJSON(key: string, value: unknown): boolean {
  try {
    return safeSetItem(key, JSON.stringify(value)) === "ok";
  } catch {
    // JSON.stringify itself can throw on circular structures — never crash.
    return false;
  }
}

export function safeGetJSON<T>(key: string, fallback: T): T {
  const raw = safeGetItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
