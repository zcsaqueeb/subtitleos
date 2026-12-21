import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";

// Each test gets a fresh module (the AES key is cached per module) and a
// fresh fake IndexedDB so generated keys never leak between tests.
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

async function freshStore() {
  return await import("./secure-store");
}

describe("secure-store", () => {
  it("round-trips a secret string as AES-GCM ciphertext", async () => {
    const store = await freshStore();
    const secret = "sk-live-abc123-我的密钥";
    const payload = await store.encryptString(secret);
    expect(payload.startsWith("v1:")).toBe(true);
    expect(payload).not.toContain(secret);
    expect(await store.decryptString(payload)).toBe(secret);
    expect(store.isEncrypted(payload)).toBe(true);
  });

  it("produces different ciphertexts for the same plaintext (random IV)", async () => {
    const store = await freshStore();
    const a = await store.encryptString("same");
    const b = await store.encryptString("same");
    expect(a).not.toBe(b);
    expect(await store.decryptString(a)).toBe("same");
  });

  it("treats non-prefixed values as legacy plaintext", async () => {
    const store = await freshStore();
    expect(await store.decryptString("plain-key-value")).toBe("plain-key-value");
    expect(store.isEncrypted("plain-key-value")).toBe(false);
    expect(store.isEncrypted(undefined)).toBe(false);
    expect(store.isEncrypted("")).toBe(false);
  });

  it("round-trips JSON values", async () => {
    const store = await freshStore();
    const value = { providerId: "openai", apiKey: "sk-123", nested: { ok: true } };
    const payload = await store.encryptJSON(value);
    expect(payload.startsWith("v1:")).toBe(true);
    expect(payload).not.toContain("sk-123");
    expect(await store.decryptJSON<typeof value | null>(payload, null)).toEqual(value);
  });

  it("returns the fallback for legacy plaintext or corrupt payloads", async () => {
    const store = await freshStore();
    expect(await store.decryptJSON("plaintext", { legacy: true })).toEqual({ legacy: true });
    expect(await store.decryptJSON("v1:not!base64!junk", { broken: true })).toEqual({
      broken: true,
    });
  });
});
