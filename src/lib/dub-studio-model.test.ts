import { describe, expect, it } from "vitest";
import {
  clipEnd,
  createHistory,
  createStudioProject,
  dialogueAt,
  nextDialogue,
  pushHistory,
  redoProject,
  snapToDialogue,
  undoProject,
  uniqueCharacterName,
  withProjectDefaults,
} from "./dub-studio-model";

describe("studio project model", () => {
  it("creates a project with default tracks and a narrator", () => {
    const p = createStudioProject("Test");
    expect(p.name).toBe("Test");
    expect(p.tracks.map((t) => t.kind)).toContain("dialogue");
    expect(p.characters).toHaveLength(1);
    expect(p.characters[0].name).toBe("Narrator");
    expect(p.id).toMatch(/^prj_/);
  });

  it("uniquifies character names", () => {
    const p = createStudioProject();
    const first = uniqueCharacterName(p.characters, "John");
    expect(first).toBe("John");
    const second = uniqueCharacterName(
      [...p.characters, { ...p.characters[0], id: "x", name: "John" }],
      "John",
    );
    expect(second).toBe("John 2");
  });

  it("finds the dialogue at a time and navigates next/prev", () => {
    const p = createStudioProject();
    p.dialogues = [
      {
        id: "a",
        characterId: null,
        startMs: 0,
        endMs: 1000,
        text: "A",
        translated: "",
        selectedTakeId: null,
        reviewed: false,
      },
      {
        id: "b",
        characterId: null,
        startMs: 2000,
        endMs: 3000,
        text: "B",
        translated: "",
        selectedTakeId: null,
        reviewed: false,
      },
      {
        id: "c",
        characterId: null,
        startMs: 4000,
        endMs: 5000,
        text: "C",
        translated: "",
        selectedTakeId: null,
        reviewed: false,
      },
    ];
    expect(dialogueAt(p.dialogues, 2500)?.id).toBe("b");
    expect(dialogueAt(p.dialogues, 1500)).toBeNull();
    expect(nextDialogue(p.dialogues, 1000, 1)?.id).toBe("b");
    // Inside a line, "prev" restarts the current one (ADR loop behaviour).
    expect(nextDialogue(p.dialogues, 2500, -1)?.id).toBe("b");
    expect(nextDialogue(p.dialogues, 1000, -1)?.id).toBe("a");
    expect(nextDialogue(p.dialogues, 9000, 1)?.id).toBe("c"); // clamps to last
  });

  it("snaps to the nearest dialogue boundary", () => {
    const dialogues = [
      {
        id: "a",
        characterId: null,
        startMs: 1000,
        endMs: 2000,
        text: "",
        translated: "",
        selectedTakeId: null,
        reviewed: false,
      },
    ];
    expect(snapToDialogue(dialogues, 1050)).toBe(1000);
    expect(snapToDialogue(dialogues, 1980)).toBe(2000);
    expect(snapToDialogue(dialogues, 5000)).toBe(5000); // out of range → identity
  });

  it("computes clip end", () => {
    expect(clipEnd({ startMs: 500, durationMs: 300 } as never)).toBe(800);
  });

  it("supports undo and redo snapshots", () => {
    const p0 = createStudioProject("v0");
    let history = createHistory(5);
    history = pushHistory(history, p0);
    const p1 = { ...p0, name: "v1" };
    const undone = undoProject(history, p1);
    expect(undone?.project.name).toBe("v0");
    const redone = redoProject(undone!.history, undone!.project);
    expect(redone?.project.name).toBe("v1");
  });

  it("restores defaults for partial project records", () => {
    const p = createStudioProject();
    const partial = { ...p, tracks: [], mixer: undefined, clips: undefined } as never;
    const restored = withProjectDefaults(partial);
    expect(restored.tracks.length).toBeGreaterThan(0);
    expect(restored.mixer.masterVolume).toBeGreaterThan(0);
    expect(Array.isArray(restored.clips)).toBe(true);
  });
});
