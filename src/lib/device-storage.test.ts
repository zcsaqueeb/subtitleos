import { afterEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { clearDeviceData, DEVICE_DATABASES, isDeviceKey } from "./device-storage";
function storage() {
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
afterEach(() => vi.unstubAllGlobals());
describe("clear saved data", () => {
  it("removes local work and personal settings but preserves non-app storage", async () => {
    const localStorage = storage();
    const sessionStorage = storage();
    vi.stubGlobal("window", { localStorage, sessionStorage });
    vi.stubGlobal("indexedDB", new IDBFactory());
    for (const key of [
      "sos.draft.translator",
      "sos.transcript.history.v1",
      "subtitleos.provider.v1",
      "dub:movie:25",
      "burn:state:v2",
      "subtitle-style:v1",
    ])
      localStorage.setItem(key, "private work");
    localStorage.setItem("sb-preview-auth-token", "session");
    sessionStorage.setItem("sos.draft.transcribe", "transcript");
    await clearDeviceData();
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem("sb-preview-auth-token")).toBe("session");
    expect(sessionStorage.length).toBe(0);
  });
  it("clears every media database, including saved project blobs", async () => {
    vi.stubGlobal("window", { localStorage: storage(), sessionStorage: storage() });
    vi.stubGlobal("indexedDB", new IDBFactory());
    for (const name of DEVICE_DATABASES)
      await new Promise<void>((resolve, reject) => {
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => r.result.createObjectStore("work");
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const t = db.transaction("work", "readwrite");
          t.objectStore("work").put(new Blob(["private audio"]), "saved");
          t.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      });
    await clearDeviceData();
    for (const name of DEVICE_DATABASES) {
      const count = await new Promise<number>((resolve, reject) => {
        const r = indexedDB.open(name);
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const q = db.transaction("work").objectStore("work").count();
          q.onsuccess = () => {
            db.close();
            resolve(q.result);
          };
        };
      });
      expect(count).toBe(0);
    }
  });
  it("leaves absent databases absent so tools can initialize their stores later", async () => {
    vi.stubGlobal("window", { localStorage: storage(), sessionStorage: storage() });
    vi.stubGlobal("indexedDB", new IDBFactory());
    await clearDeviceData();
    expect(await indexedDB.databases()).toEqual([]);
  });
  it("reports failures without claiming all data was cleared", async () => {
    const localStorage = storage();
    localStorage.setItem("sos.draft.translator", "keep until clearing succeeds");
    vi.stubGlobal("window", { localStorage, sessionStorage: storage() });
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("Storage denied");
      },
    });
    await expect(clearDeviceData()).rejects.toThrow("Storage denied");
    expect(localStorage.getItem("sos.draft.translator")).toBe("keep until clearing succeeds");
  });
  it("does not classify authentication or unrelated keys as user work", () => {
    expect(isDeviceKey("sb-access-token")).toBe(false);
    expect(isDeviceKey("unrelated")).toBe(false);
    expect(isDeviceKey("subtitleos.transcription.v1")).toBe(true);
  });
});
