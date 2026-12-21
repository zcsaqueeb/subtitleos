import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import {
  addDubCharacter,
  addDubLine,
  createDubProject,
  deleteDubCharacter,
  deleteDubLine,
  getDubProject,
  setDubLineAudio,
  updateDubCharacter,
  updateDubLine,
  updateDubProjectMeta,
} from "./dub-projects-local";

vi.mock("@/lib/dub-projects.functions", () => ({
  runLocalDubOp: vi.fn(async () => ({
    project: { id: "cast-project", name: "Cast", updated_at: "2026-11-25T00:00:00Z" },
    characters: [
      { id: "hero", name: "Hero", voice_id: "voice-hero", locked: false },
      { id: "friend", name: "Friend", voice_id: "voice-friend", locked: false },
      { id: "narrator", name: "Narrator", voice_id: "voice-narrator", locked: false },
    ],
    lines: [{ id: "dialogue", character_id: "hero", text: "Hello", audio_url: "saved-audio" }],
  })),
}));

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

const read = () => getDubProject({ data: { projectId: "cast-project" } });
async function lockAll(locked: boolean) {
  const { characters } = await read();
  await Promise.all(
    characters.map((c) => updateDubCharacter({ data: { characterId: c.id, locked } })),
  );
}

describe("saved character voice locks", () => {
  it("persists every voice lock when Lock all updates characters concurrently", async () => {
    await createDubProject({ data: {} });
    await lockAll(true);
    const saved = await read();
    expect(saved.characters.map((c) => [c.id, c.locked])).toEqual([
      ["friend", true],
      ["hero", true],
      ["narrator", true],
    ]);
    expect(saved.characters.map((c) => c.voice_id)).toEqual([
      "voice-friend",
      "voice-hero",
      "voice-narrator",
    ]);
    expect(saved.lines[0]?.audio_url).toBe("saved-audio");
  });

  it("persists every unlocked voice when Unlock all updates characters concurrently", async () => {
    await createDubProject({ data: {} });
    for (const character of (await read()).characters) {
      await updateDubCharacter({ data: { characterId: character.id, locked: true } });
    }
    await lockAll(false);
    expect((await read()).characters.map((c) => [c.id, c.locked])).toEqual([
      ["friend", false],
      ["hero", false],
      ["narrator", false],
    ]);
  });

  it("rejects a missing character without changing the cast", async () => {
    await createDubProject({ data: {} });
    await expect(
      updateDubCharacter({ data: { characterId: "missing", locked: true } }),
    ).rejects.toThrow("Character not found on this device.");
    expect((await read()).characters.map((c) => c.locked)).toEqual([false, false, false]);
  });

  it("keeps voice locks when character, dialogue, audio, and project edits overlap", async () => {
    await createDubProject({ data: {} });
    await Promise.all([
      lockAll(true),
      updateDubLine({ data: { lineId: "dialogue", locked: true } }),
      setDubLineAudio("dialogue", "new-audio"),
      updateDubProjectMeta({ data: { projectId: "cast-project", name: "Updated cast" } }),
      addDubCharacter({ data: { projectId: "cast-project", name: "Guest" } }),
    ]);
    const saved = await read();
    expect(
      saved.characters.filter((c) => c.id !== undefined && c.name !== "Guest").map((c) => c.locked),
    ).toEqual([true, true, true]);
    expect(saved.characters.some((c) => c.name === "Guest")).toBe(true);
    expect(saved.lines[0]).toMatchObject({ locked: true, audio_url: "new-audio" });
    expect(saved.project.name).toBe("Updated cast");
  });

  it("keeps a character deletion and unrelated voice locks when saves overlap", async () => {
    await createDubProject({ data: {} });
    await Promise.all([
      updateDubCharacter({ data: { characterId: "friend", locked: true } }),
      deleteDubCharacter({ data: { characterId: "hero" } }),
      updateDubCharacter({ data: { characterId: "narrator", locked: true } }),
    ]);
    const saved = await read();
    expect(saved.characters.map((c) => [c.id, c.locked])).toEqual([
      ["friend", true],
      ["narrator", true],
    ]);
    expect(saved.lines[0]?.character_id).toBeNull();
  });
});

describe("adding and removing dialogue lines", () => {
  it("appends a timed line after the last cue with an estimated window", async () => {
    await createDubProject({ data: {} });
    const before = await read();
    const { lineId } = await addDubLine({
      data: { projectId: "cast-project", characterId: "friend", text: "A brand new line" },
    });
    const saved = await read();
    expect(saved.lines).toHaveLength(2);
    const added = saved.lines.find((l) => l.id === lineId);
    expect(added).toMatchObject({
      character_id: "friend",
      text: "A brand new line",
      audio_url: null,
      locked: false,
    });
    expect(added?.start_ms).toBeGreaterThan(0);
    expect(added!.end_ms).toBeGreaterThan(added!.start_ms);
    expect(added?.idx).toBeGreaterThan(before.lines[0].idx ?? 0);
  });

  it("rejects empty text and unknown characters without writing", async () => {
    await createDubProject({ data: {} });
    await expect(
      addDubLine({ data: { projectId: "cast-project", characterId: "hero", text: "   " } }),
    ).rejects.toThrow("Line text is required.");
    await expect(
      addDubLine({ data: { projectId: "cast-project", characterId: "ghost", text: "Hi" } }),
    ).rejects.toThrow("Character not found on this device.");
    expect((await read()).lines).toHaveLength(1);
  });

  it("deletes a line and keeps numbering contiguous", async () => {
    await createDubProject({ data: {} });
    const a = await addDubLine({
      data: { projectId: "cast-project", characterId: "hero", text: "First" },
    });
    const b = await addDubLine({
      data: { projectId: "cast-project", characterId: "hero", text: "Second" },
    });
    await deleteDubLine({ data: { lineId: a.lineId } });
    const saved = await read();
    expect(saved.lines.map((l) => l.text)).toEqual(["Hello", "Second"]);
    expect(saved.lines.map((l) => l.idx)).toEqual(saved.lines.map((_, i) => i));
    expect(b.lineId).toBeTruthy();
  });
});
