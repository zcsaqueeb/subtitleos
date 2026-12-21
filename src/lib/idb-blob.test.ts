import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

async function freshStore() {
  return await import("./idb-blob");
}

describe("idb-blob media storage", () => {
  it("stores and restores a blob with its mime type", async () => {
    const store = await freshStore();
    const blob = new Blob(["dub-audio-bytes-一二三"], { type: "audio/wav" });
    expect(await store.putStoredBlob("dub-audio:dub:movie:1", blob, { mime: "audio/wav" })).toBe(
      true,
    );
    const restored = await store.getStoredBlob("dub-audio:dub:movie:1");
    expect(restored).toBeDefined();
    expect(restored!.mime).toBe("audio/wav");
    expect(await restored!.blob.text()).toBe("dub-audio-bytes-一二三");
  });

  it("returns undefined for missing keys", async () => {
    const store = await freshStore();
    expect(await store.getStoredBlob("nope")).toBeUndefined();
  });

  it("deletes stored media", async () => {
    const store = await freshStore();
    await store.putStoredBlob("k", new Blob(["x"]));
    await store.deleteStoredBlob("k");
    expect(await store.getStoredBlob("k")).toBeUndefined();
    // Deleting a missing key must not throw.
    await expect(store.deleteStoredBlob("never-existed")).resolves.toBeUndefined();
  });
});
