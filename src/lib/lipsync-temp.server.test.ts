import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import {
  createTempUpload,
  publicTempUrl,
  readTempFile,
  resolveTempPath,
  tokenFor,
  writeTempFile,
} from "./lipsync-temp.server";

describe("lip-sync temp media store", () => {
  it("mints upload credentials and accepts a matching PUT", async () => {
    const up = createTempUpload();
    const ref = `${up.id}/video`;
    await writeTempFile(up.id, "video", new TextEncoder().encode("video-bytes"), null);
    const media = await readTempFile(ref, "video");
    expect(media?.mime).toBe("video/mp4");
    expect(new TextDecoder().decode(media!.bytes)).toBe("video-bytes");
    expect(resolveTempPath(ref, "video")).toBeTruthy();
    expect(resolveTempPath(ref, "audio")).toBeNull();
  });

  it("rejects forged references and wrong-kind reads", async () => {
    const up = createTempUpload();
    await writeTempFile(up.id, "audio", new TextEncoder().encode("audio"), null);
    expect(await readTempFile(`${up.id}/audio/../video`, "video")).toBeNull();
    expect(await readTempFile("not-an-id/video", "video")).toBeNull();
    expect(await readTempFile("00000000-0000-0000-0000-000000000000/video", "video")).toBeNull();
    expect(await readTempFile(`${up.id}/video`, "video")).toBeNull(); // not uploaded yet
  });

  it("builds capability URLs with the matching token", async () => {
    const up = createTempUpload();
    const url = publicTempUrl("https://example.com", `${up.id}/video`, "video");
    expect(url).toContain(`id=${up.id}`);
    expect(url).toContain(`kind=video`);
    expect(url).toContain(`token=${up.video.token}`);
    expect(tokenFor(up.id, "audio")).toBe(up.audio.token);
    expect(tokenFor(up.id, "video")).toBe(up.video.token);
    expect(publicTempUrl("https://example.com", "garbage/video", "video")).toBeNull();
  });

  it("streams large bodies to disk without buffering the whole payload", async () => {
    const up = createTempUpload();
    const chunk = new Uint8Array(1024).fill(7);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 16; i++) controller.enqueue(chunk);
        controller.close();
      },
    });
    await writeTempFile(up.id, "video", stream, null);
    const media = await readTempFile(`${up.id}/video`, "video");
    expect(media?.bytes.byteLength).toBe(16 * 1024);
  });
});

describe("local glossary store", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      dispatchEvent: () => true,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("upserts, lists and deletes glossaries locally", async () => {
    const g = await import("./glossary-store");
    const { id } = g.upsertGlossary({
      name: "Brand",
      entries: [{ term: "OS", translation: "OS" }],
    });
    expect(g.listGlossaries().items).toHaveLength(1);
    g.upsertGlossary({ id, name: "Brand 2", entries: [], isDefault: true });
    const items = g.listGlossaries().items;
    expect(items[0].name).toBe("Brand 2");
    expect(items[0].is_default).toBe(true);
    expect(g.glossaryEntriesById(id)).toBeUndefined(); // no entries yet
    g.deleteGlossary({ id });
    expect(g.listGlossaries().items).toHaveLength(0);
    expect(g.glossaryEntriesById(id)).toBeUndefined();
  });
});

describe("local translation history", () => {
  beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
  afterEach(() => vi.unstubAllGlobals());

  it("saves, lists and deletes translations locally", async () => {
    const h = await import("./translation-history");
    const { id } = await h.saveTranslationRecord({
      fileName: "movie.srt",
      sourceLang: "en",
      targetLang: "es",
      sourceText: "Hello",
      translatedText: "Hola",
      durationMs: 12,
    });
    const rows = await h.listTranslationRecords();
    expect(rows).toHaveLength(1);
    expect(rows[0].translated_text).toBe("Hola");
    const record = await h.getTranslationRecord(id);
    expect(record?.status).toBe("completed");
    await h.deleteTranslationRecord(id);
    expect(await h.listTranslationRecords()).toHaveLength(0);
    expect(await h.getTranslationRecord(id)).toBeNull();
  });
});
