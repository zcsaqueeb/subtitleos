import { describe, expect, it } from "vitest";
import { mergeScriptIntoProject, parseScriptContent, splitSpeakerLine } from "./dub-studio-script";
import { createStudioProject } from "./dub-studio-model";

describe("splitSpeakerLine", () => {
  it("extracts SPEAKER: text pairs", () => {
    expect(splitSpeakerLine("JOHN: Hello there")).toEqual({ speaker: "JOHN", text: "Hello there" });
    expect(splitSpeakerLine("Mary-Anne O'Neil: Sure.")).toEqual({
      speaker: "Mary-Anne O'Neil",
      text: "Sure.",
    });
  });

  it("leaves plain lines alone", () => {
    expect(splitSpeakerLine("Just a normal line")).toEqual({
      speaker: null,
      text: "Just a normal line",
    });
    expect(splitSpeakerLine("00:00:01,000 --> 00:00:02,000 not a speaker")).toEqual({
      speaker: null,
      text: "00:00:01,000 --> 00:00:02,000 not a speaker",
    });
  });
});

describe("parseScriptContent", () => {
  it("parses SRT with speakers", () => {
    const srt =
      "1\n00:00:01,000 --> 00:00:02,500\nJOHN: Hello there\n\n2\n00:00:03,000 --> 00:00:04,000\nSARAH: Hi John";
    const parsed = parseScriptContent(srt);
    expect(parsed.timed).toBe(true);
    expect(parsed.cues).toHaveLength(2);
    expect(parsed.cues[0]).toMatchObject({ startMs: 1000, endMs: 2500, speaker: "JOHN" });
    expect(parsed.cues[0].text).toBe("Hello there");
  });

  it("parses WebVTT", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Speaker>Narrator line";
    const parsed = parseScriptContent(vtt);
    expect(parsed.timed).toBe(true);
    expect(parsed.cues[0].text).toBe("Narrator line");
  });

  it("assigns a virtual timeline to plain scripts", () => {
    const parsed = parseScriptContent("JOHN: One two three.\nSARAH: Four five.");
    expect(parsed.timed).toBe(false);
    expect(parsed.cues).toHaveLength(2);
    expect(parsed.cues[0].startMs).toBe(0);
    expect(parsed.cues[1].startMs).toBeGreaterThan(parsed.cues[0].endMs);
  });
});

describe("mergeScriptIntoProject", () => {
  it("creates characters for new speakers and matches existing ones", () => {
    const project = createStudioProject();
    const john = { ...project.characters[0], id: "chr_john", name: "John" };
    project.characters = [john];
    const parsed = parseScriptContent("JOHN: Hi again\nZOE: New face");
    const result = mergeScriptIntoProject(project, parsed);
    expect(result.dialogues).toHaveLength(2);
    // Speaker names keep their script casing.
    expect(result.charactersAdded.map((c) => c.name)).toEqual(["ZOE"]);
    expect(result.charactersMatched).toBe(1);
    expect(result.dialogues[0].characterId).toBe("chr_john");
    expect(result.dialogues[1].characterId).not.toBe("chr_john");
  });

  it("appends untimed lines after the latest existing dialogue", () => {
    const project = createStudioProject();
    project.dialogues = [
      {
        id: "d0",
        characterId: null,
        startMs: 0,
        endMs: 2000,
        text: "first",
        translated: "",
        selectedTakeId: null,
        reviewed: false,
      },
    ];
    const parsed = parseScriptContent("JOHN: second line");
    const result = mergeScriptIntoProject(project, parsed);
    expect(result.dialogues[0].startMs).toBeGreaterThanOrEqual(2000);
  });
});
