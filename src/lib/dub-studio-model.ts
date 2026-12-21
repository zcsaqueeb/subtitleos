// SubtitleOS Movie Dubbing Studio — project model + pure timeline math.
// Client-safe: no DOM, no IndexedDB access, fully unit-testable.

export type StudioVoiceFx = "natural" | "warm" | "deep" | "bright" | "radio" | "echo" | "studio";

export const STUDIO_VOICE_FX: StudioVoiceFx[] = [
  "natural",
  "warm",
  "deep",
  "bright",
  "radio",
  "echo",
  "studio",
];

export const FX_LABEL: Record<StudioVoiceFx, string> = {
  natural: "Natural",
  warm: "Warm",
  deep: "Deep",
  bright: "Bright",
  radio: "Radio",
  echo: "Hall echo",
  studio: "Studio",
};

export type StudioCharacter = {
  id: string;
  name: string;
  color: string;
  voiceActor: string;
  /** AI voice assigned for auto-dubbing ("" = record manually only).
   * Encoded value, see dub-ai-voice.ts: "openai:<voice>" | "el:<id>" |
   * "clone:<voiceId>" | "device". */
  aiVoice: string;
  volume: number; // 0..2
  pan: number; // -1..1
  muted: boolean;
  fx: StudioVoiceFx;
  notes: string;
};

export type StudioDialogue = {
  id: string;
  characterId: string | null;
  startMs: number;
  endMs: number;
  text: string;
  translated: string;
  selectedTakeId: string | null;
  reviewed: boolean;
};

/** A human-recorded take. Audio bytes live in the studio media store. */
export type StudioTake = {
  id: string;
  dialogueId: string | null;
  characterId: string | null;
  mediaKey: string; // media-store key, e.g. "take:<id>"
  mime: string;
  durationMs: number;
  label: string;
  fx: StudioVoiceFx;
  createdAt: number;
  /** Where the take is placed on the movie timeline (ms). */
  startMs: number;
  /** Fine synchronization offset applied on top of startMs (ms, +later). */
  offsetMs: number;
  gain: number; // 0..2
};

/** Imported music / sound-effect asset. */
export type StudioAsset = {
  id: string;
  name: string;
  kind: "music" | "sfx";
  mediaKey: string;
  mime: string;
  durationMs: number;
};

export type StudioTrackKind = "dialogue" | "music" | "sfx";

export type StudioTrack = {
  id: string;
  kind: StudioTrackKind;
  name: string;
  characterId?: string;
  volume: number; // 0..2
  pan: number; // -1..1
  muted: boolean;
  solo: boolean;
  locked: boolean;
};

export type StudioClip = {
  id: string;
  trackId: string;
  /** "take" clips reference a recorded take; "asset" clips reference an import. */
  sourceKind: "take" | "asset";
  sourceId: string; // StudioTake.id or StudioAsset.id
  name: string;
  startMs: number;
  durationMs: number; // trimmed duration actually played
  trimInMs: number; // offset into the source buffer
  gain: number; // 0..2 (clip gain on top of track volume)
  fadeInMs: number;
  fadeOutMs: number;
  muted: boolean;
};

export type StudioExportSettings = {
  format: "mp4" | "webm";
  height: 480 | 720 | 1080 | 1440 | 2160;
  fpsMode: "source" | 24 | 25 | 30 | 60;
  crf: number;
  audioBitrateK: number;
  includeOriginalAudio: boolean;
  includeDub: boolean;
  burnSubtitles: boolean;
  originalVolume: number; // 0..1.5 applied to the movie's own audio
  duckingEnabled: boolean;
  duckingFactor: number; // original volume multiplier during dialogue
};

export type StudioMixerSettings = {
  masterVolume: number; // 0..2
  eqLowDb: number; // -12..12
  eqMidDb: number;
  eqHighDb: number;
  compressorEnabled: boolean;
  compressorThresholdDb: number; // -60..0
  compressorRatio: number; // 1..12
  noiseGateDb: number; // -90..-20 (0 = off)
};

export type StudioProject = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  videoKey: string | null; // media-store key "video:<projectId>"
  videoName: string;
  videoMime: string;
  videoDurationMs: number;
  videoHeight: number;
  fps: number;
  characters: StudioCharacter[];
  dialogues: StudioDialogue[];
  takes: StudioTake[];
  assets: StudioAsset[];
  tracks: StudioTrack[];
  clips: StudioClip[];
  mixer: StudioMixerSettings;
  exportSettings: StudioExportSettings;
  /** Default lead time before a dialogue when countdown recording is on (ms). */
  countdownMs: number;
  /** Extra tail kept recording after a dialogue window closes (ms). */
  recordTailMs: number;
  targetLanguage: string;
};

export type StudioProjectMeta = {
  id: string;
  name: string;
  updatedAt: number;
  videoName: string;
  dialogueCount: number;
  takeCount: number;
};

export const CHARACTER_PALETTE = [
  "#ef4444",
  "#f59e0b",
  "#84cc16",
  "#10b981",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#f97316",
  "#14b8a6",
  "#a855f7",
  "#64748b",
];

export function characterColor(index: number): string {
  return CHARACTER_PALETTE[index % CHARACTER_PALETTE.length];
}

export function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function defaultMixer(): StudioMixerSettings {
  return {
    masterVolume: 1,
    eqLowDb: 0,
    eqMidDb: 0,
    eqHighDb: 0,
    compressorEnabled: false,
    compressorThresholdDb: -24,
    compressorRatio: 3,
    noiseGateDb: 0,
  };
}

export function defaultExportSettings(): StudioExportSettings {
  return {
    format: "mp4",
    height: 720,
    fpsMode: "source",
    crf: 23,
    audioBitrateK: 192,
    includeOriginalAudio: true,
    includeDub: true,
    burnSubtitles: false,
    originalVolume: 0.15,
    duckingEnabled: false,
    duckingFactor: 0.35,
  };
}

export function defaultTracks(): StudioTrack[] {
  return [
    {
      id: "trk_dialogue",
      kind: "dialogue",
      name: "Dialogue",
      volume: 1,
      pan: 0,
      muted: false,
      solo: false,
      locked: false,
    },
    {
      id: "trk_music",
      kind: "music",
      name: "Music",
      volume: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      locked: false,
    },
    {
      id: "trk_sfx",
      kind: "sfx",
      name: "Sound FX",
      volume: 0.9,
      pan: 0,
      muted: false,
      solo: false,
      locked: false,
    },
  ];
}

export function createStudioProject(name = "Untitled dub"): StudioProject {
  const now = Date.now();
  const narrator: StudioCharacter = {
    id: newId("chr"),
    name: "Narrator",
    color: characterColor(0),
    voiceActor: "",
    aiVoice: "",
    volume: 1,
    pan: 0,
    muted: false,
    fx: "natural",
    notes: "",
  };
  return {
    id: newId("prj"),
    name,
    createdAt: now,
    updatedAt: now,
    videoKey: null,
    videoName: "",
    videoMime: "",
    videoDurationMs: 0,
    videoHeight: 0,
    fps: 25,
    characters: [narrator],
    dialogues: [],
    takes: [],
    assets: [],
    tracks: defaultTracks(),
    clips: [],
    mixer: defaultMixer(),
    exportSettings: defaultExportSettings(),
    countdownMs: 3000,
    recordTailMs: 300,
    targetLanguage: "",
  };
}

// ---------------------------------------------------------------------------
// Pure timeline helpers
// ---------------------------------------------------------------------------

export function clipEnd(clip: StudioClip): number {
  return clip.startMs + clip.durationMs;
}

export function dialogueWindowMs(d: StudioDialogue): number {
  return Math.max(200, d.endMs - d.startMs);
}

export function sortDialogues(dialogues: StudioDialogue[]): StudioDialogue[] {
  return [...dialogues].sort((a, b) => a.startMs - b.startMs);
}

export function dialogueAt(dialogues: StudioDialogue[], timeMs: number): StudioDialogue | null {
  const sorted = sortDialogues(dialogues);
  for (const d of sorted) {
    if (timeMs >= d.startMs && timeMs < d.endMs) return d;
  }
  return null;
}

export function nextDialogue(
  dialogues: StudioDialogue[],
  timeMs: number,
  direction: 1 | -1,
): StudioDialogue | null {
  const sorted = sortDialogues(dialogues);
  if (!sorted.length) return null;
  if (direction === 1) {
    return sorted.find((d) => d.startMs > timeMs) ?? sorted[sorted.length - 1];
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].startMs < timeMs - 40) return sorted[i];
  }
  return sorted[0];
}

export function projectDurationMs(project: StudioProject): number {
  let end = project.videoDurationMs;
  for (const c of project.clips) end = Math.max(end, clipEnd(c));
  for (const d of project.dialogues) end = Math.max(end, d.endMs);
  for (const t of project.takes) end = Math.max(end, t.startMs + t.durationMs);
  return end;
}

export function clipsForTrack(project: StudioProject, trackId: string): StudioClip[] {
  return project.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.startMs - b.startMs);
}

export function anySoloActive(project: StudioProject): boolean {
  return project.tracks.some((t) => t.solo);
}

export function isTrackAudible(project: StudioProject, track: StudioTrack): boolean {
  if (track.locked && track.muted) return false;
  if (anySoloActive(project)) return track.solo;
  return !track.muted;
}

export function takesForDialogue(
  project: StudioProject,
  dialogueId: string,
): { take: StudioTake; clip: StudioClip | null }[] {
  return project.takes
    .filter((t) => t.dialogueId === dialogueId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((take) => ({ take, clip: project.clips.find((c) => c.sourceId === take.id) ?? null }));
}

export function snapMs(ms: number, fps: number): number {
  const frame = 1000 / Math.max(1, fps);
  return Math.round(ms / frame) * frame;
}

/** Snap a time to the nearest dialogue boundary within `rangeMs`, else identity. */
export function snapToDialogue(dialogues: StudioDialogue[], ms: number, rangeMs = 400): number {
  let best = ms;
  let bestDist = rangeMs;
  for (const d of dialogues) {
    for (const boundary of [d.startMs, d.endMs]) {
      const dist = Math.abs(boundary - ms);
      if (dist < bestDist) {
        bestDist = dist;
        best = boundary;
      }
    }
  }
  return Math.max(0, Math.round(best));
}

export function findCharacter(
  project: StudioProject,
  characterId: string | null | undefined,
): StudioCharacter | null {
  if (!characterId) return null;
  return project.characters.find((c) => c.id === characterId) ?? null;
}

export function characterById(
  characters: StudioCharacter[],
  id: string | null | undefined,
): StudioCharacter | null {
  if (!id) return null;
  return characters.find((c) => c.id === id) ?? null;
}

export function characterForDialogue(
  project: StudioProject,
  dialogue: StudioDialogue | null,
): StudioCharacter | null {
  if (!dialogue) return null;
  return findCharacter(project, dialogue.characterId);
}

export function formatTimecode(ms: number, fps = 25): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const frames = Math.floor(((total % 1000) / 1000) * Math.max(1, fps));
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(frames)}`;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const tenth = Math.floor((total % 1000) / 100);
  return `${m}:${String(s).padStart(2, "0")}.${tenth}`;
}

/**
 * Ensure a unique non-colliding character name ("John", "John 2", ...).
 */
export function uniqueCharacterName(characters: StudioCharacter[], base: string): string {
  const taken = new Set(characters.map((c) => c.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

export function createCharacter(
  project: StudioProject,
  name: string,
  colorOverride?: string,
): { project: StudioProject; character: StudioCharacter } {
  const character: StudioCharacter = {
    id: newId("chr"),
    name: uniqueCharacterName(project.characters, name || "Character"),
    color: colorOverride ?? characterColor(project.characters.length),
    voiceActor: "",
    aiVoice: "",
    volume: 1,
    pan: 0,
    muted: false,
    fx: "natural",
    notes: "",
  };
  return { project: { ...project, characters: [...project.characters, character] }, character };
}

/** Build character-per-dialogue tracks for the timeline (one row per speaking character). */
export function characterTracks(project: StudioProject): StudioTrack[] {
  return project.tracks;
}

export function trackForCharacter(
  project: StudioProject,
  characterId: string | null,
): StudioTrack | null {
  if (!characterId) {
    return project.tracks.find((t) => t.kind === "dialogue") ?? null;
  }
  const perChar = project.tracks.find((t) => t.characterId === characterId);
  if (perChar) return perChar;
  return project.tracks.find((t) => t.kind === "dialogue") ?? null;
}

export function ensureDialogueTrack(project: StudioProject): StudioTrack {
  const existing = project.tracks.find((t) => t.kind === "dialogue");
  if (existing) return existing;
  const track: StudioTrack = {
    id: newId("trk"),
    kind: "dialogue",
    name: "Dialogue",
    volume: 1,
    pan: 0,
    muted: false,
    solo: false,
    locked: false,
  };
  project.tracks = [...project.tracks, track];
  return track;
}

// ---------------------------------------------------------------------------
// Undo / redo — lightweight snapshot history over the serialized project.
// ---------------------------------------------------------------------------

export type StudioHistory = {
  past: string[];
  future: string[];
  limit: number;
};

export function createHistory(limit = 60): StudioHistory {
  return { past: [], future: [], limit };
}

export function serializeProject(project: StudioProject): string {
  return JSON.stringify(project);
}

export function deserializeProject(json: string): StudioProject | null {
  try {
    return JSON.parse(json) as StudioProject;
  } catch {
    return null;
  }
}

/** Call BEFORE applying a change. Returns the new history. */
export function pushHistory(history: StudioHistory, project: StudioProject): StudioHistory {
  const past = [...history.past, serializeProject(project)];
  while (past.length > history.limit) past.shift();
  return { past, future: [], limit: history.limit };
}

export function undoProject(
  history: StudioHistory,
  current: StudioProject,
): { history: StudioHistory; project: StudioProject } | null {
  const prev = history.past[history.past.length - 1];
  if (!prev) return null;
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, serializeProject(current)].slice(-history.limit),
      limit: history.limit,
    },
    project: deserializeProject(prev) ?? current,
  };
}

export function redoProject(
  history: StudioHistory,
  current: StudioProject,
): { history: StudioHistory; project: StudioProject } | null {
  const next = history.future[history.future.length - 1];
  if (!next) return null;
  return {
    history: {
      past: [...history.past, serializeProject(current)].slice(-history.limit),
      future: history.future.slice(0, -1),
      limit: history.limit,
    },
    project: deserializeProject(next) ?? current,
  };
}

// ---------------------------------------------------------------------------
// Keyboard shortcut catalogue (shown in the help panel)
// ---------------------------------------------------------------------------

export const STUDIO_SHORTCUTS: { keys: string; action: string }[] = [
  { keys: "Space", action: "Play / pause the movie" },
  { keys: "R", action: "Start / stop recording" },
  { keys: "Enter", action: "Accept the current take and move on" },
  { keys: "Escape", action: "Cancel recording / close dialogs" },
  { keys: "← / →", action: "Previous / next dialogue (Shift: seek 1 s)" },
  { keys: "↑ / ↓", action: "Previous / next dialogue" },
  { keys: ", / .", action: "Step one frame back / forward" },
  { keys: "Ctrl+Z", action: "Undo" },
  { keys: "Ctrl+Shift+Z", action: "Redo" },
  { keys: "Delete", action: "Remove the selected timeline clip" },
  { keys: "M", action: "Mute / unmute the selected track" },
  { keys: "L", action: "Loop the current dialogue scene" },
  { keys: "T", action: "Toggle the fullscreen teleprompter" },
  { keys: "?", action: "Show this shortcut help" },
];

// ---------------------------------------------------------------------------
// Sanitization on load (defensive against older/partial project records)
// ---------------------------------------------------------------------------

export function withProjectDefaults(project: StudioProject): StudioProject {
  const base = createStudioProject(project.name);
  return {
    ...base,
    ...project,
    characters: (project.characters ?? []).map((c) => ({ ...c, aiVoice: c.aiVoice ?? "" })),
    dialogues: project.dialogues ?? [],
    takes: project.takes ?? [],
    assets: project.assets ?? [],
    tracks: project.tracks?.length ? project.tracks : defaultTracks(),
    clips: project.clips ?? [],
    mixer: { ...defaultMixer(), ...(project.mixer ?? {}) },
    exportSettings: { ...defaultExportSettings(), ...(project.exportSettings ?? {}) },
  };
}
