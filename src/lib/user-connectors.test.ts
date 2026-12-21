import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

// Connector keys must be ciphertext at rest and readable in memory.
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

async function freshModule() {
  return await import("./user-connectors");
}

function localStorageStub() {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, v: string) => entries.set(k, v),
    removeItem: (k: string) => {
      entries.delete(k);
    },
  };
}

async function stubWindow() {
  const localStorage = localStorageStub();
  vi.stubGlobal("window", { localStorage, dispatchEvent: () => true });
  vi.stubGlobal("localStorage", localStorage);
  return localStorage;
}

describe("user connectors (encrypted BYOK storage)", () => {
  it("stores keys as ciphertext, never plaintext", async () => {
    await stubWindow();
    const connectors = await freshModule();
    connectors.setUserElevenLabsKey("sk-eleven-secret-123");
    // Wait for the async encrypt + persist.
    await vi.waitFor(() => {
      const stored = window.localStorage.getItem("subtitleos.userConnector.elevenlabs.v1");
      expect(stored).toBeTruthy();
      expect(stored!.startsWith("v1:")).toBe(true);
      expect(stored).not.toContain("sk-eleven-secret-123");
    });
    expect(connectors.getUserElevenLabsKey()).toBe("sk-eleven-secret-123");
  });

  it("removing a key clears storage and the cache", async () => {
    await stubWindow();
    const connectors = await freshModule();
    connectors.setUserOpenAiKey("sk-openai-abc");
    connectors.setUserOpenAiKey(null);
    expect(connectors.getUserOpenAiKey()).toBeUndefined();
    expect(window.localStorage.getItem("subtitleos.userConnector.openai.v1")).toBeNull();
  });

  it("hydrates a legacy plaintext key and migrates it to ciphertext", async () => {
    const localStorage = await stubWindow();
    localStorage.setItem("subtitleos.userConnector.syncSo.v1", "sk-syncso-legacy");
    const connectors = await freshModule();
    // Before hydration the sync getter cannot know the value yet.
    expect(connectors.getUserSyncSoKey()).toBeUndefined();
    await connectors.hydrateUserConnectors();
    expect(connectors.getUserSyncSoKey()).toBe("sk-syncso-legacy");
    await vi.waitFor(() => {
      const stored = localStorage.getItem("subtitleos.userConnector.syncSo.v1");
      expect(stored!.startsWith("v1:")).toBe(true);
      expect(stored).not.toContain("sk-syncso-legacy");
    });
    expect(
      await import("./secure-store").then((m) => m.decryptString(storedAfter(localStorage))),
    ).toBe("sk-syncso-legacy");
  });

  it("hydrates previously saved ciphertext keys", async () => {
    const localStorage = await stubWindow();
    // Save through the module, then simulate an app restart with a fresh module.
    const first = await freshModule();
    first.setUserElevenLabsKey("sk-restart-check");
    await vi.waitFor(() => {
      expect(
        localStorage.getItem("subtitleos.userConnector.elevenlabs.v1")?.startsWith("v1:"),
      ).toBe(true);
    });
    vi.resetModules();
    const second = await freshModule();
    expect(second.getUserElevenLabsKey()).toBeUndefined();
    await second.hydrateUserConnectors();
    expect(second.getUserElevenLabsKey()).toBe("sk-restart-check");
  });

  it("notifies subscribers on changes for useSyncExternalStore", async () => {
    await stubWindow();
    const connectors = await freshModule();
    let notified = 0;
    const unsubscribe = connectors.subscribeUserConnectors(() => {
      notified++;
    });
    connectors.setUserElevenLabsKey("sk-notify");
    await vi.waitFor(() => expect(notified).toBeGreaterThan(0));
    unsubscribe();
  });
});

function storedAfter(storage: { getItem: (k: string) => string | null }) {
  const v = storage.getItem("subtitleos.userConnector.syncSo.v1");
  if (!v) throw new Error("expected ciphertext to be stored");
  return v;
}
