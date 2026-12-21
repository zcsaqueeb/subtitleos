// SubtitleOS Movie Dubbing Studio — dialogue script import.
// Accepts SRT / WebVTT (timed) or plain scripts ("SPEAKER: line", one per
// line, or free text split into sentences). Produces dialogues + characters
// ready to merge into the studio project.

import type { StudioCharacter, StudioDialogue, StudioProject } from "./dub-studio-model";
import { characterColor, newId, uniqueCharacterName } from "./dub-studio-model";
import { parseTimedCaptions } from "./media-tools";
import { estimateSpeechMs } from "./dubbing-workflow";

export type ParsedSpeakerLine = {
  speaker: string | null;
  text: string;
};

export type ParsedScript = {
  timed: boolean;
  cues: Array<{ startMs: number; endMs: number; speaker: string | null; text: string }>;
};

const SPEAKER_RE = /^\s*([A-Za-z0-9][A-Za-z0-9 .'’_&/-]{0,40}?)\s*:\s+(.+)$/;

export function splitSpeakerLine(raw: string): ParsedSpeakerLine {
  const line = raw.replace(/\r/g, "").trim();
  if (!line) return { speaker: null, text: "" };
  const match = line.match(SPEAKER_RE);
  if (match && !line.includes("-->")) {
    return { speaker: match[1].trim(), text: match[2].trim() };
  }
  return { speaker: null, text: line };
}

/** Parse imported script text (SRT, VTT, ASS dialogue lines, or plain text). */
export function parseScriptContent(content: string): ParsedScript {
  const cues = parseTimedCaptions(content).map((cue) => {
    const { speaker, text } = splitSpeakerLine(cue.text);
    return {
      startMs: Math.max(0, Math.round(cue.start * 1000)),
      endMs: Math.max(0, Math.round(cue.end * 1000)),
      speaker,
      text,
    };
  });
  if (cues.length) return { timed: true, cues };

  // Plain script: "SPEAKER: text" lines.
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const scriptCues: ParsedScript["cues"] = [];
  // Position cues across a virtual timeline: 1 s gap between lines.
  let cursorMs = 0;
  for (const line of lines) {
    const { speaker, text } = splitSpeakerLine(line);
    if (!text) continue;
    const dur = Math.max(600, estimateSpeechMs(text));
    scriptCues.push({
      startMs: cursorMs,
      endMs: cursorMs + dur,
      speaker,
      text,
    });
    cursorMs += dur + 1000;
  }
  return { timed: false, cues: scriptCues };
}

export type ScriptMergeResult = {
  dialogues: StudioDialogue[];
  charactersAdded: StudioCharacter[];
  charactersMatched: number;
};

/**
 * Merge parsed script cues into a project: creates characters for unknown
 * speakers (auto-colored), matches existing ones case-insensitively, and
 * appends dialogues. Timed scripts keep their timestamps; untimed ones get
 * a virtual timeline that can be re-timed later.
 */
export function mergeScriptIntoProject(
  project: StudioProject,
  parsed: ParsedScript,
): ScriptMergeResult {
  const characters = [...project.characters];
  const byName = new Map(characters.map((c) => [c.name.toLowerCase(), c]));
  const charactersAdded: StudioCharacter[] = [];
  let matched = 0;

  const ensureCharacter = (speaker: string): StudioCharacter => {
    const key = speaker.toLowerCase();
    const existing = byName.get(key);
    if (existing) {
      matched++;
      return existing;
    }
    const character: StudioCharacter = {
      id: newId("chr"),
      name: uniqueCharacterName(characters, speaker),
      color: characterColor(characters.length),
      voiceActor: "",
      aiVoice: "",
      volume: 1,
      pan: 0,
      muted: false,
      fx: "natural",
      notes: "",
    };
    characters.push(character);
    byName.set(key, character);
    charactersAdded.push(character);
    return character;
  };

  const startIdx = project.dialogues.length;
  let cursorMs = project.dialogues.reduce((max, d) => Math.max(max, d.endMs), 0);
  if (!parsed.timed && cursorMs > 0) cursorMs += 1000;
  const dialogues: StudioDialogue[] = [];
  for (const cue of parsed.cues) {
    const text = cue.text.trim();
    if (!text) continue;
    const character = cue.speaker ? ensureCharacter(cue.speaker) : null;
    const startMs = parsed.timed ? cue.startMs : Math.max(0, Math.round(cursorMs));
    const endMs = parsed.timed
      ? Math.max(startMs + 300, cue.endMs)
      : Math.max(startMs + 500, Math.round(cursorMs + estimateSpeechMs(text)));
    if (!parsed.timed) cursorMs = endMs + 800;
    dialogues.push({
      id: newId("dlg"),
      characterId: character?.id ?? null,
      startMs: parsed.timed ? startMs : startMs,
      endMs,
      text,
      translated: "",
      selectedTakeId: null,
      reviewed: false,
    });
  }
  void startIdx;
  return { dialogues, charactersAdded, charactersMatched: matched };
}

/** Number of dialogues per character, for the character manager badges. */
export function dialogueCountsByCharacter(project: StudioProject): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const d of project.dialogues) {
    if (d.characterId) counts[d.characterId] = (counts[d.characterId] ?? 0) + 1;
  }
  return counts;
}
