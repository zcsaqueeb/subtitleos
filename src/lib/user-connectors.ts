// Client-side helpers for a user's own connector API keys (BYOK).
// Keys live ONLY in this browser: at rest they are AES-GCM ciphertext in
// localStorage (see secure-store.ts — non-extractable key in IndexedDB), and
// they are sent per request so the dubbing/lip-sync relays use the visitor's
// own keys. Plain localStorage keys written by older builds are migrated to
// ciphertext automatically.

import { useSyncExternalStore } from "react";
import { decryptString, encryptString, isEncrypted } from "@/lib/secure-store";
import { safeGetItem, safeRemoveItem, safeSetItem } from "@/lib/safe-storage";

const ELEVENLABS_KEY = "subtitleos.userConnector.elevenlabs.v1";
const SYNC_SO_KEY = "subtitleos.userConnector.syncSo.v1";
const OPENAI_TTS_KEY = "subtitleos.userConnector.openai.v1";

export type UserConnectorId = "elevenlabs" | "sync-so" | "openai";

const STORAGE_BY_ID: Record<UserConnectorId, string> = {
  elevenlabs: ELEVENLABS_KEY,
  "sync-so": SYNC_SO_KEY,
  openai: OPENAI_TTS_KEY,
};

// In-memory plaintext cache — the only place a decrypted key exists. Populated
// asynchronously at app start (localStorage ciphertext cannot be decrypted
// synchronously) and kept in sync by the setters.
const cache = new Map<UserConnectorId, string | undefined>();
let hydrated = false;
let version = 0;
const listeners = new Set<() => void>();

function emitChange(id?: UserConnectorId) {
  version++;
  for (const listener of listeners) listener();
  if (typeof window !== "undefined" && id) {
    window.dispatchEvent(new CustomEvent("user-connector-changed", { detail: { id } }));
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Raw change subscription (used by useUserConnectorsVersion). */
export const subscribeUserConnectors = subscribe;

/** Re-render trigger for components that read connector keys during render:
 * `useUserConnectorsVersion()` makes the component subscribe to cache changes
 * (async hydration, key added/removed). */
export function useUserConnectorsVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}

async function readStored(storageKey: string): Promise<string | undefined> {
  const raw = safeGetItem(storageKey);
  if (!raw) return undefined;
  if (isEncrypted(raw)) {
    try {
      const plain = await decryptString(raw);
      const trimmed = plain.trim();
      return trimmed || undefined;
    } catch {
      // Secure key rotated / cleared — the stored ciphertext is unreadable.
      safeRemoveItem(storageKey);
      console.warn(
        `[connectors] saved key for "${storageKey}" could not be decrypted — re-enter it.`,
      );
      return undefined;
    }
  }
  // Legacy plaintext from an older build: use it once, then rewrite as ciphertext.
  const legacy = raw.trim();
  if (legacy) {
    try {
      safeSetItem(storageKey, await encryptString(legacy));
    } catch {
      /* keep plaintext rather than losing the user's key */
    }
  }
  return legacy || undefined;
}

/** Decrypt every saved connector key into the cache. Runs once at app start;
 * safe to call again (no-ops after the first success). */
export async function hydrateUserConnectors(): Promise<void> {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  const ids = Object.keys(STORAGE_BY_ID) as UserConnectorId[];
  await Promise.all(
    ids.map(async (id) => {
      cache.set(id, await readStored(STORAGE_BY_ID[id]));
    }),
  );
  emitChange();
}

function getKey(id: UserConnectorId): string | undefined {
  if (typeof window === "undefined") return undefined;
  return cache.get(id)?.trim() || undefined;
}

function setKey(id: UserConnectorId, key: string | null) {
  if (typeof window === "undefined") return;
  const storageKey = STORAGE_BY_ID[id];
  const trimmed = key?.trim();
  if (!trimmed) {
    cache.set(id, undefined);
    safeRemoveItem(storageKey);
    emitChange(id);
    return;
  }
  // Cache updates synchronously so a read right after set sees the new value.
  cache.set(id, trimmed);
  emitChange(id);
  // Persist ciphertext — plaintext never touches localStorage.
  void encryptString(trimmed)
    .then((enc) => {
      const result = safeSetItem(storageKey, enc);
      if (result === "quota") {
        cache.set(id, undefined);
        emitChange(id);
      }
    })
    .catch(() => {
      // Very old browser without Web Crypto: refuse to store plaintext.
      cache.set(id, undefined);
      emitChange(id);
    });
}

export function getUserElevenLabsKey(): string | undefined {
  return getKey("elevenlabs");
}

export function setUserElevenLabsKey(key: string | null) {
  setKey("elevenlabs", key);
}

export function hasUserElevenLabsKey(): boolean {
  return !!getUserElevenLabsKey();
}

export function getUserSyncSoKey(): string | undefined {
  return getKey("sync-so");
}

export function setUserSyncSoKey(key: string | null) {
  setKey("sync-so", key);
}

export function getUserOpenAiKey(): string | undefined {
  return getKey("openai");
}

export function setUserOpenAiKey(key: string | null) {
  setKey("openai", key);
}

/** Test hook: wipe the in-memory cache so a fresh state can be asserted. */
export function __resetUserConnectorsCacheForTests() {
  cache.clear();
  hydrated = false;
  version = 0;
}
