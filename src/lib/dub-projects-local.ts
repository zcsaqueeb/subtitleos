// Multi-Character Studio projects saved on this device (IndexedDB) — no cloud database.
// Exposes the same call shapes as the old server functions so pages stay unchanged.
import { runLocalDubOp } from "@/lib/dub-projects.functions";
import { defaultVoiceForType } from "@/lib/dub-character-types";

type Row = Record<string, any>;
export type LocalDubProject = { project: Row; characters: Row[]; lines: Row[] };

const DB_NAME = "subtitleos-dub-projects";
const STORE = "projects";
const KEEP = "__keep__";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "project.id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open device storage."));
  });
}
async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      resolve(req.result);
      db.close();
    };
    t.onerror = () => {
      reject(t.error ?? new Error("Device storage failed — it may be full."));
      db.close();
    };
  });
}
const loadAll = () => tx<LocalDubProject[]>("readonly", (s) => s.getAll());
async function load(projectId: string): Promise<LocalDubProject> {
  const p = await tx<LocalDubProject | undefined>("readonly", (s) => s.get(projectId));
  if (!p) throw new Error("Project not found on this device.");
  return p;
}
async function save(p: LocalDubProject) {
  p.project.updated_at = new Date().toISOString();
  await tx("readwrite", (s) => s.put(p));
}
async function findByLine(lineId: string) {
  const all = await loadAll();
  const p = all.find((x) => x.lines.some((l) => l.id === lineId));
  if (!p) throw new Error("Line not found on this device.");
  return p;
}
// Keep the lookup and write in one transaction: overlapping edits must see
// the previous committed edit, including edits from another browser tab.
async function mutateProject(
  matches: (p: LocalDubProject) => boolean,
  mutate: (p: LocalDubProject) => void,
  missingMessage: string,
) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE, "readwrite");
    let found = false;
    let failure: unknown;
    const request = t.objectStore(STORE).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const p = cursor.value as LocalDubProject;
      if (!matches(p)) {
        cursor.continue();
        return;
      }
      try {
        mutate(p);
        p.project.updated_at = new Date().toISOString();
        cursor.update(p);
        found = true;
      } catch (error) {
        failure = error;
        t.abort();
      }
    };
    t.oncomplete = () => {
      db.close();
      if (found) resolve();
      else reject(new Error(missingMessage));
    };
    t.onabort = () => {
      db.close();
      reject(failure ?? t.error ?? new Error("Device storage failed — it may be full."));
    };
  });
}
const mutateById = (projectId: string, mutate: (p: LocalDubProject) => void) =>
  mutateProject((p) => p.project.id === projectId, mutate, "Project not found on this device.");
const mutateByChar = (characterId: string, mutate: (p: LocalDubProject) => void) =>
  mutateProject(
    (p) => p.characters.some((c) => c.id === characterId),
    mutate,
    "Character not found on this device.",
  );
const mutateByLine = (lineId: string, mutate: (p: LocalDubProject) => void) =>
  mutateProject(
    (p) => p.lines.some((l) => l.id === lineId),
    mutate,
    "Line not found on this device.",
  );
const strip = (lines: Row[]) => lines.map((l) => ({ ...l, audio_url: l.audio_url ? KEEP : null }));
function mergeLines(local: Row[], remote: Row[]) {
  const byId = new Map(local.map((l) => [l.id, l]));
  return remote.map((r) => ({
    ...r,
    audio_url: r.audio_url === KEEP ? (byId.get(r.id)?.audio_url ?? null) : r.audio_url,
  }));
}
const byName = (a: Row, b: Row) => String(a.name).localeCompare(String(b.name));
const progress = new Map<string, Row>();

export async function listDubProjects() {
  const all = await loadAll();
  return {
    projects: all
      .map((p) => p.project)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))),
  };
}
export async function getDubProject({ data }: { data: { projectId: string } }) {
  const p = await load(data.projectId);
  return {
    project: p.project,
    characters: [...p.characters].sort(byName),
    lines: [...p.lines].sort((a, b) => a.idx - b.idx),
  };
}
export async function deleteDubProject({ data }: { data: { projectId: string } }) {
  await tx("readwrite", (s) => s.delete(data.projectId));
  return { ok: true };
}
export async function createDubProject({ data }: { data: Row }) {
  const r = await runLocalDubOp({
    data: { op: "create", payload: data, project: null, characters: [], lines: [] },
  });
  if (!r.project) throw new Error("Could not create the project.");
  const { user_id: _u, ...project } = r.project as Row;
  await save({ project, characters: r.characters as Row[], lines: r.lines as Row[] });
  return { projectId: String(project.id) };
}
export async function updateDubCharacter({ data }: { data: Row }) {
  const { characterId, ...patch } = data;
  await mutateByChar(characterId, (p) => {
    p.characters = p.characters.map((c) => (c.id === characterId ? { ...c, ...patch } : c));
  });
  return { ok: true };
}
export async function addDubCharacter({
  data,
}: {
  data: { projectId: string; name: string; character_type?: string };
}) {
  const type = data.character_type ?? "neutral";
  const id = crypto.randomUUID();
  await mutateById(data.projectId, (p) => {
    p.characters.push({
      id,
      project_id: data.projectId,
      name: data.name,
      character_type: type,
      voice_id: defaultVoiceForType(type as any),
      voice_provider: "elevenlabs",
      locked: false,
    });
  });
  return { characterId: id };
}
export async function deleteDubCharacter({ data }: { data: { characterId: string } }) {
  await mutateByChar(data.characterId, (p) => {
    p.characters = p.characters.filter((c) => c.id !== data.characterId);
    p.lines = p.lines.map((l) =>
      l.character_id === data.characterId ? { ...l, character_id: null } : l,
    );
  });
  return { ok: true };
}
export async function updateDubLine({ data }: { data: Row }) {
  const { lineId, ...rest } = data;
  const patch: Row = {};
  for (const k of ["text", "translated_text", "emotion", "character_id", "locked", "reviewed"])
    if (rest[k] !== undefined) patch[k] = rest[k];
  if (["text", "translated_text", "emotion", "character_id"].some((k) => patch[k] !== undefined))
    patch.audio_url = null;
  await mutateByLine(lineId, (p) => {
    p.lines = p.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l));
  });
  return { ok: true };
}
export async function setDubLineAudio(lineId: string, audioUrl: string) {
  await mutateByLine(lineId, (p) => {
    p.lines = p.lines.map((l) => (l.id === lineId ? { ...l, audio_url: audioUrl } : l));
  });
}

/**
 * Append a new dialogue line. Timing is optional: when omitted the line is
 * placed after the last timed line with a small conversational gap, and its
 * window is estimated from the text length (about the same heuristic the
 * render engine uses to predict clip duration).
 */
export async function addDubLine({
  data,
}: {
  data: {
    projectId: string;
    characterId: string;
    text: string;
    translatedText?: string | null;
    startMs?: number | null;
    endMs?: number | null;
    emotion?: string | null;
  };
}) {
  const text = String(data.text ?? "").trim();
  if (!text) throw new Error("Line text is required.");
  const id = crypto.randomUUID();
  let placed = false;
  await mutateById(data.projectId, (p) => {
    if (data.characterId && !p.characters.some((c) => c.id === data.characterId))
      throw new Error("Character not found on this device.");
    const idx = p.lines.reduce((m, l) => Math.max(m, Number(l.idx ?? 0) + 1), 0);
    let startMs = data.startMs ?? null;
    let endMs = data.endMs ?? null;
    if (startMs == null || endMs == null) {
      const timed = p.lines.filter((l) => l.start_ms != null && l.end_ms != null);
      const lastEnd = timed.length ? Math.max(...timed.map((l) => Number(l.end_ms))) : 0;
      const est = Math.max(
        1200,
        Math.round((text.split(/\s+/).length / 155) * 60000 + text.length * 55),
      );
      startMs = startMs ?? lastEnd + 250;
      endMs = endMs ?? startMs + est;
    }
    if (endMs <= startMs) endMs = startMs + 800;
    p.lines.push({
      id,
      project_id: data.projectId,
      idx,
      character_id: data.characterId || null,
      text,
      translated_text: data.translatedText?.trim() || null,
      emotion: data.emotion ?? "neutral",
      start_ms: startMs,
      end_ms: endMs,
      locked: false,
      audio_url: null,
      rendered_ms: null,
      stretch_factor: null,
      trim_ms: 0,
    });
    placed = true;
  });
  if (!placed) throw new Error("Project not found on this device.");
  return { lineId: id };
}

export async function deleteDubLine({ data }: { data: { lineId: string } }) {
  await mutateByLine(data.lineId, (p) => {
    p.lines = p.lines.filter((l) => l.id !== data.lineId);
    // Keep idx contiguous so numbering and exports stay clean.
    p.lines.sort((a, b) => Number(a.idx ?? 0) - Number(b.idx ?? 0));
    p.lines.forEach((l, i) => (l.idx = i));
  });
  return { ok: true };
}
export async function setDubLineAudioMeta({
  data,
}: {
  data: { lineId: string; renderedMs: number };
}) {
  await mutateByLine(data.lineId, (p) => {
    p.lines = p.lines.map((l) =>
      l.id === data.lineId ? { ...l, rendered_ms: data.renderedMs } : l,
    );
  });
  return { ok: true };
}
export async function renderDubLine({
  data,
}: {
  data: { lineId: string; userElevenLabsKey?: string; userOpenAiKey?: string };
}) {
  const p = await findByLine(data.lineId);
  const line = p.lines.find((l) => l.id === data.lineId);
  if (!line) throw new Error("Line not found on this device.");
  const character = p.characters.find((c) => c.id === line.character_id);
  const payload: Row = { lineId: data.lineId };
  if (data.userElevenLabsKey) payload.userElevenLabsKey = data.userElevenLabsKey;
  if (data.userOpenAiKey) payload.userOpenAiKey = data.userOpenAiKey;
  const r = await runLocalDubOp({
    data: {
      op: "renderLine",
      payload,
      project: p.project,
      characters: character ? [character] : [],
      lines: [{ ...line, audio_url: null }],
    },
  });
  const out = (r.lines as Row[])[0];
  await mutateByLine(data.lineId, (fresh) => {
    fresh.lines = fresh.lines.map((l) =>
      l.id === data.lineId && out
        ? {
            ...l,
            audio_url: out.audio_url,
            rendered_ms: out.rendered_ms,
            stretch_factor: out.stretch_factor,
            trim_ms: 0,
          }
        : l,
    );
  });
  return { ok: true, audioUrl: out?.audio_url ?? null, mime: null };
}
export async function renderDubProject({
  data,
}: {
  data: {
    projectId: string;
    onlyMissing?: boolean;
    userElevenLabsKey?: string;
    userOpenAiKey?: string;
  };
}) {
  const p = await load(data.projectId);
  const todo = p.lines.filter(
    (l) => !(l.locked && l.audio_url) && (data.onlyMissing === false || !l.audio_url),
  );
  let done = 0;
  let failed = 0;
  const failedIds: string[] = [];
  const renderedIds: string[] = [];
  progress.set(data.projectId, { stage: "batch_start", pct: 0, message: `0/${todo.length}` });
  const CONCURRENCY = 3;
  for (let i = 0; i < todo.length; i += CONCURRENCY) {
    const chunk = todo.slice(i, i + CONCURRENCY);
    for (const line of chunk) {
      // Sequential writes avoid two renders overwriting each other's saved audio.
      try {
        await renderDubLine({
          data: {
            lineId: line.id,
            ...(data.userElevenLabsKey ? { userElevenLabsKey: data.userElevenLabsKey } : {}),
            ...(data.userOpenAiKey ? { userOpenAiKey: data.userOpenAiKey } : {}),
          },
        });
        done++;
        renderedIds.push(line.id);
      } catch {
        failed++;
        failedIds.push(line.id);
      }
    }
    const total = todo.length || 1;
    progress.set(data.projectId, {
      stage: "batch",
      pct: Math.round(((done + failed) / total) * 100),
      message: `${done + failed}/${total}`,
    });
  }
  progress.set(data.projectId, {
    stage: "batch_done",
    pct: 100,
    message: `${done} ok · ${failed} failed`,
  });
  return { rendered: done, failed, total: todo.length, failedIds, renderedIds };
}
export async function getDubProgress({ data }: { data: { projectId: string } }) {
  return { progress: progress.get(data.projectId) ?? null };
}
export async function validateDubProject({ data }: { data: { projectId: string } }) {
  const p = await load(data.projectId);
  const r = await runLocalDubOp({
    data: {
      op: "validate",
      payload: data,
      project: p.project,
      characters: p.characters,
      lines: strip(p.lines),
    },
  });
  return r.result;
}
export async function translateDubProject({ data }: { data: Row }) {
  const p = await load(data.projectId);
  const r = await runLocalDubOp({
    data: {
      op: "translate",
      payload: data,
      project: p.project,
      characters: p.characters,
      lines: strip(p.lines),
    },
  });
  await mutateById(data.projectId, (fresh) => {
    if (r.project) {
      const { user_id: _u, ...proj } = r.project as Row;
      fresh.project = { ...fresh.project, ...proj };
    }
    fresh.lines = mergeLines(fresh.lines, r.lines as Row[]);
  });
  return r.result;
}
function msToSrt(ms: number) {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor((ms % 3600000) / 60000))}:${pad(Math.floor((ms % 60000) / 1000))},${pad(ms % 1000, 3)}`;
}
export async function exportDubProject({
  data,
}: {
  data: { projectId: string; useTranslation?: boolean };
}) {
  const p = await load(data.projectId);
  const names = new Map(p.characters.map((c) => [c.id, c.name]));
  const lines = [...p.lines].sort((a, b) => a.idx - b.idx);
  let srt = "";
  lines
    .filter((l) => l.start_ms != null && l.end_ms != null)
    .forEach((l, i) => {
      const body = data.useTranslation !== false ? l.translated_text || l.text : l.text;
      srt += `${i + 1}\n${msToSrt(l.start_ms)} --> ${msToSrt(l.end_ms)}\n${body}\n\n`;
    });
  const manifest = {
    project: p.project.name,
    source_lang: p.project.source_lang,
    target_lang: p.project.target_lang,
    lines: lines.map((l) => ({
      idx: l.idx,
      character: names.get(l.character_id) ?? null,
      start_ms: l.start_ms,
      end_ms: l.end_ms,
      emotion: l.emotion,
      text: l.text,
      translated_text: l.translated_text,
      audio_data_url: l.audio_url ?? null,
    })),
  };
  return { srt, manifest };
}
export async function updateDubProjectMeta({ data }: { data: Row }) {
  const { projectId, ...patch } = data;
  await mutateById(projectId, (p) => {
    p.project = { ...p.project, ...patch };
  });
  return { ok: true };
}
