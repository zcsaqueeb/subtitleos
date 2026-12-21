import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getClientIp } from "@/lib/rate-limit.server";
import {
  CHARACTER_TYPES,
  defaultVoiceForType,
  emotionSettings,
  EMOTIONS,
  type CharacterType,
} from "@/lib/dub-character-types";

// Multi-Character Studio engine.
//
// Projects live in the visitor's browser (IndexedDB, see dub-projects-local.ts).
// This module keeps only the stateless server-side pieces: SRT/script parsing,
// character detection, voice rendering, character-aware translation and the
// validation gate, all run against an in-memory copy of the project that the
// device layer sends with each request. No cloud database, no accounts.

// ---------- SRT / script parsing ----------
type ParsedLine = {
  idx: number;
  start_ms: number | null;
  end_ms: number | null;
  speaker: string | null;
  text: string;
};

function tsToMs(ts: string): number {
  const m = ts.match(/(\d+):(\d+):(\d+)[.,](\d+)/);
  if (!m) return 0;
  return +m[1] * 3600000 + +m[2] * 60000 + +m[3] * 1000 + +m[4];
}

function parseInputScript(raw: string): ParsedLine[] {
  const text = raw.replace(/\r\n/g, "\n").trim();
  const looksSrt = /^\d+\s*\n\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(text);
  const out: ParsedLine[] = [];
  if (looksSrt) {
    const blocks = text.split(/\n\n+/);
    let i = 0;
    for (const b of blocks) {
      const lines = b.split("\n").filter(Boolean);
      if (lines.length < 2) continue;
      const timing = lines[1]?.match(/(\S+)\s*-->\s*(\S+)/);
      const bodyLines = lines.slice(2);
      const body = bodyLines
        .join(" ")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (!body) continue;
      const spMatch = body.match(/^([A-Z][A-Za-z0-9 _-]{0,30}):\s*(.+)$/);
      out.push({
        idx: i++,
        start_ms: timing ? tsToMs(timing[1]) : null,
        end_ms: timing ? tsToMs(timing[2]) : null,
        speaker: spMatch ? spMatch[1].trim() : null,
        text: spMatch ? spMatch[2].trim() : body,
      });
    }
    return out;
  }
  // Plain script: "NAME: text" per line, or free lines.
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  let i = 0;
  for (const l of lines) {
    const m = l.match(/^([A-Z][A-Za-z0-9 _-]{0,30}):\s*(.+)$/);
    out.push({
      idx: i++,
      start_ms: null,
      end_ms: null,
      speaker: m ? m[1].trim() : null,
      text: m ? m[2].trim() : l,
    });
  }
  return out;
}

// ---------- schemas ----------
const CreateInput = z.object({
  name: z.string().min(1).max(120),
  script: z.string().min(1).max(2_000_000),
  sourceLang: z.string().min(2).max(10).optional(),
  targetLang: z.string().min(2).max(10).optional(),
  stylePreset: z.string().max(40).optional(),
  sourceVideoPath: z.string().min(3).max(500).optional(),
  sourceVideoName: z.string().min(1).max(200).optional(),
  // Optional personal LLM provider (BYOK) used for AI character detection.
  providerId: z.string().max(40).optional(),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(400).optional(),
  model: z.string().max(120).optional(),
  apiVersion: z.string().max(40).optional(),
});
const IdInput = z.object({ projectId: z.string().uuid() });
const RenderLine = z.object({
  lineId: z.string().uuid(),
  userElevenLabsKey: z.string().min(10).max(200).optional(),
  userOpenAiKey: z.string().min(10).max(200).optional(),
});
const TranslateInput = z.object({
  projectId: z.string().uuid(),
  lineIds: z.array(z.string().uuid()).optional(),
  targetLang: z.string().min(2).max(10).optional(),
  sourceLang: z.string().min(2).max(10).optional(),
  stylePreset: z.string().max(40).optional(),
  onlyMissing: z.boolean().default(false),
  // Optional personal LLM provider (BYOK) for character-aware translation.
  providerId: z.string().max(40).optional(),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(400).optional(),
  model: z.string().max(120).optional(),
  apiVersion: z.string().max(40).optional(),
});

// TTS/voice key policy (no accounts): every voice engine is bring-your-own-key —
// ElevenLabs for ElevenLabs/cloned voices, OpenAI for the OpenAI voice
// catalogue. The app never spends its own paid accounts.
const NO_TTS_ERROR =
  "No voice key available for this character. Add your OpenAI or ElevenLabs API key in Settings → Connectors, or set the character's engine to On-device.";

// ---------- create ----------
async function createDubProjectImpl({ data, db }: { data: any; db: any }): Promise<any> {
  const parsed = parseInputScript(data.script);
  if (parsed.length === 0) throw new Error("No dialogue found in the provided script.");
  if (parsed.length > 5000) throw new Error("Script too large (max 5,000 lines per project).");

  // Insert project
  const { data: proj, error: pErr } = await db
    .from("dub_projects")
    .insert({
      user_id: "local",
      name: data.name,
      source_lang: data.sourceLang ?? null,
      target_lang: data.targetLang ?? null,
      style_preset: data.stylePreset ?? null,
      source_video_path: data.sourceVideoPath ?? null,
      source_video_name: data.sourceVideoName ?? null,
      status: "draft",
    })
    .select("id")
    .single();
  if (pErr) throw new Error(pErr.message);
  const projectId = proj.id as string;

  // AI character detection via the caller's own LLM provider (BYOK) when one
  // is supplied. Falls back to existing speaker labels — never app-owned keys.
  const knownSpeakers = Array.from(
    new Set(parsed.map((p) => p.speaker).filter(Boolean)),
  ) as string[];
  const charMap: Record<string, { name: string; type: CharacterType }> = {};
  const lineAssignments: Array<{ speaker: string; emotion: string }> = [];

  const providerId = (data.providerId ?? "").toLowerCase();
  const { getProvider } = await import("@/lib/translation/registry");
  const spec = providerId ? getProvider(providerId) : undefined;
  const llmCapable = !!spec && spec.implemented && spec.category === "llm" && !!data.apiKey;
  if (llmCapable) {
    try {
      const sample = parsed
        .slice(0, 500)
        .map((p, i) => `${i}. ${p.speaker ? `[${p.speaker}] ` : ""}${p.text}`)
        .join("\n");
      const prompt = `You are analyzing a dubbing script. Detect all unique characters, classify each into one of these types: ${CHARACTER_TYPES.map((c) => c.id).join(", ")}. Also tag every line with one emotion from: ${EMOTIONS.join(", ")}.

Return STRICT JSON only, no prose:
{"characters":[{"name":"NAME","type":"adult_male"}],"lines":[{"idx":0,"speaker":"NAME","emotion":"neutral"}]}

- If speaker labels are already present in brackets, prefer them.
- Never assign one voice to all — detect every distinct speaker.
- Use "Narrator" for narration/voice-over. Use "Neutral" only if you cannot decide.

SCRIPT:
${sample}`;
      const { chatText } = await import("@/lib/translation/dispatcher.server");
      const content = await chatText(
        {
          providerId,
          apiKey: data.apiKey,
          url: data.url,
          model: data.model,
          apiVersion: data.apiVersion,
        },
        "You are a casting director. Return STRICT JSON only — no prose, no markdown fences.",
        prompt,
      );
      // Tolerate models that wrap JSON in prose or code fences.
      const jsonMatch = typeof content === "string" ? content.match(/\{[\s\S]*\}/) : null;
      const parsedJson = jsonMatch ? JSON.parse(jsonMatch[0]) : content;
      for (const c of parsedJson.characters ?? []) {
        const type = (CHARACTER_TYPES.find((x) => x.id === c.type)?.id ??
          "neutral") as CharacterType;
        charMap[String(c.name)] = { name: String(c.name), type };
      }
      for (const l of parsedJson.lines ?? []) {
        lineAssignments[Number(l.idx)] = {
          speaker: String(l.speaker ?? "Speaker 1"),
          emotion: String(l.emotion ?? "neutral"),
        };
      }
    } catch {
      /* fallback below */
    }
  }

  // Fallback: use speaker labels; if none, put everything on "Speaker 1".
  // Character types are guessed from the speaker's name (Narrator, Villain,
  // King, Girl…) and remaining unknowns get distinct, unused voice types so
  // every character sounds different — never one voice for the whole cast.
  if (Object.keys(charMap).length === 0) {
    const names = knownSpeakers.length ? knownSpeakers : ["Speaker 1"];
    const neutralPool: CharacterType[] = [
      "adult_male",
      "adult_female",
      "narrator",
      "boy",
      "girl",
      "elderly_male",
      "elderly_female",
      "monster",
      "robot",
      "alien",
    ];
    // First pass: name-based guesses.
    const neutralNames: string[] = [];
    for (const n of names) {
      const guessed = heuristicTypeForName(n);
      if (guessed) charMap[n] = { name: n, type: guessed };
      else neutralNames.push(n);
    }
    // Second pass: unknowns take voice types nobody else has yet.
    for (const n of neutralNames) {
      const type =
        neutralPool.find((t) => !Object.values(charMap).some((c) => c.type === t)) ??
        neutralPool[Object.keys(charMap).length % neutralPool.length];
      charMap[n] = { name: n, type };
    }
  }

  // Insert characters
  const charRows = Object.values(charMap).map((c) => ({
    project_id: projectId,
    name: c.name,
    character_type: c.type,
    voice_id: defaultVoiceForType(c.type),
    voice_provider: "elevenlabs",
  }));
  const { data: charsInserted, error: cErr } = await db
    .from("dub_characters")
    .insert(charRows)
    .select("id,name");
  if (cErr) throw new Error(cErr.message);
  const nameToId = new Map((charsInserted ?? []).map((c: any) => [c.name, c.id as string]));

  // Insert lines (batch of 500)
  const lineRows = parsed.map((p) => {
    const assigned = lineAssignments[p.idx];
    const speaker = assigned?.speaker ?? p.speaker ?? Object.values(charMap)[0].name;
    const cid = nameToId.get(speaker) ?? nameToId.get(Object.values(charMap)[0].name) ?? null;
    return {
      project_id: projectId,
      character_id: cid,
      idx: p.idx,
      start_ms: p.start_ms,
      end_ms: p.end_ms,
      text: p.text,
      emotion: assigned?.emotion ?? "neutral",
    };
  });
  for (let i = 0; i < lineRows.length; i += 500) {
    const chunk = lineRows.slice(i, i + 500);
    const { error } = await db.from("dub_lines").insert(chunk);
    if (error) throw new Error(error.message);
  }

  return { projectId };
}

/**
 * Name-based character typing used when no LLM key is available: common
 * speaker labels map straight to a cast type (Narrator, Villain, King…).
 * Returns null when nothing is known — the caller then cycles distinct types.
 */
export function heuristicTypeForName(name: string): CharacterType | null {
  const n = name.toUpperCase().replace(/[_-]/g, " ");
  const has = (...words: string[]) => words.some((w) => n.includes(w));
  if (has("NARRAT", "VOICE OVER", "VOICEOVER", "STORYTELL", " NARRATOR")) return "narrator";
  if (has("VILLAIN", "EVIL", "MONSTER", "DEMON", "ENEMY", "DARK")) return "monster";
  if (has("ROBOT", "ANDROID", "MACHINE", " DROID")) return "robot";
  if (has("ALIEN", "CREATURE")) return "alien";
  if (has("GRANDMA", "GRANDMOTHER", "OLD WOMAN", "ELDERLY FEMALE")) return "elderly_female";
  if (has("GRANDPA", "GRANDFATHER", "OLD MAN", "ELDERLY MALE", "ELDER ")) return "elderly_male";
  if (has("GIRL", "DAUGHTER", "SISTER", "PRINCESS", "NIECE", "HEROINE")) return "girl";
  if (has("WOMAN", "LADY", "MOTHER", "QUEEN", "MRS", "AUNT", " MOM", "WIFE")) return "adult_female";
  if (has("BOY", "SON", "KID", "CHILD", "BROTHER", "PRINCE")) return "boy";
  if (
    has(
      "MAN",
      "FATHER",
      "KING",
      "CAPTAIN",
      "HERO",
      "GUARD",
      "SIR",
      "MR",
      "UNCLE",
      "DAD",
      "HUSBAND",
      "WARRIOR",
    )
  )
    return "adult_male";
  return null;
}

// ---------- rendering ----------
async function writeProgress(
  db: any,
  projectId: string,
  lineId: string | null,
  stage: string,
  pct: number,
  message?: string,
) {
  try {
    await db
      .from("dub_render_progress")
      .insert({ project_id: projectId, line_id: lineId, stage, pct, message: message ?? null });
  } catch {
    /* progress is best-effort */
  }
}

// Word- and char-aware duration estimate. Uses whichever is longer so short punchy
// lines with long words (e.g. "Extraordinary!") aren't underestimated. ~155 wpm
// average speaking rate; ~55ms/char fallback for non-space scripts (CJK etc.).
function estimateSpeechMs(text: string): number {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return 0;
  const chars = clean.length;
  const words = clean.split(/\s+/).length;
  const byWord = Math.round((words / 155) * 60_000);
  const byChar = Math.round(chars * 55);
  return Math.max(500, byWord, byChar);
}

// Returns a speed factor in [0.85, 1.15] — the safe range for natural prosody and
// lip-sync. Uses the "available" window when a gap to the next cue exists so short
// overruns are absorbed instead of forcing an unnaturally fast delivery.
function computeSpeedForWindow(
  text: string,
  targetMs: number | null | undefined,
  availableMs?: number | null,
): number {
  const window = availableMs && availableMs > 0 ? availableMs : (targetMs ?? 0);
  if (!window || window <= 0) return 1;
  const est = estimateSpeechMs(text);
  if (est <= 0) return 1;
  const ratio = est / window;
  // Small dead-zone: within ±3% of the window, keep natural 1.0x.
  if (ratio >= 0.97 && ratio <= 1.03) return 1;
  return Math.max(0.85, Math.min(1.15, Number(ratio.toFixed(3))));
}

// Compute per-line "available_ms" = window + min(gap_to_next, 400ms) headroom.
function annotateAvailableMs(rows: any[]): any[] {
  const sorted = rows.slice().sort((a, b) => (a.start_ms ?? 0) - (b.start_ms ?? 0));
  const nextStart = new Map<any, number | null>();
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[i + 1];
    nextStart.set(sorted[i], next?.start_ms ?? null);
  }
  return rows.map((r) => {
    if (r.start_ms == null || r.end_ms == null) return { ...r, _available_ms: null };
    const win = r.end_ms - r.start_ms;
    const ns = nextStart.get(r);
    const gap = ns != null ? Math.max(0, ns - r.end_ms) : 400;
    return { ...r, _available_ms: win + Math.min(gap, 400) };
  });
}

async function renderOneLine(opts: {
  db: any;
  line: any;
  character: any;
  elevenKey?: string;
  openAiKey?: string;
  projectId?: string;
}): Promise<{ audioUrl: string; mime: string } | null> {
  const { db, line, character, elevenKey, openAiKey, projectId } = opts;
  const speakText = (line.translated_text ?? line.text ?? "").toString().slice(0, 5000);
  if (!speakText) return null;
  const targetMs =
    line.start_ms != null && line.end_ms != null ? line.end_ms - line.start_ms : null;
  const availableMs = (line as any)._available_ms ?? null;
  const speed = computeSpeedForWindow(speakText, targetMs, availableMs);

  if (projectId) await writeProgress(db, projectId, line.id, "tts", 20);

  let audioBase64: string = "";
  const mime = "audio/mpeg";
  // "lovable" is the legacy id of the retired built-in engine — those stored
  // characters used OpenAI voice names, so render them through the caller's
  // own OpenAI key now.
  const provider =
    character?.voice_provider === "lovable" ? "openai" : (character?.voice_provider ?? "openai");
  const useEleven = provider === "elevenlabs" && !!character?.voice_id && !!elevenKey;
  const useOpenAi = provider === "openai" && !!openAiKey;
  let attempt = 0;
  const maxAttempts = 3;
  while (true) {
    attempt++;
    try {
      if (useEleven) {
        const settings = { ...emotionSettings(line.emotion), speed };
        const r = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(character.voice_id)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: { "xi-api-key": elevenKey!, "Content-Type": "application/json" },
            body: JSON.stringify({
              text: speakText,
              model_id: "eleven_multilingual_v2",
              voice_settings: settings,
            }),
          },
        );
        if (!r.ok) {
          const status = r.status;
          if ((status === 429 || status >= 500) && attempt < maxAttempts) {
            await new Promise((res) => setTimeout(res, 1000 * Math.pow(2, attempt - 1)));
            continue;
          }
          throw new Error(`ElevenLabs: ${status} ${(await r.text()).slice(0, 120)}`);
        }
        audioBase64 = bytesToBase64(new Uint8Array(await r.arrayBuffer()));
      } else if (useOpenAi) {
        const r = await fetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${openAiKey}` },
          body: JSON.stringify({
            model: "gpt-4o-mini-tts",
            input: speakText.slice(0, 4000),
            voice: character?.voice_id ?? "alloy",
            response_format: "mp3",
            instructions: `Deliver with ${line.emotion ?? "neutral"} emotion. Keep the character voice consistent. Pace ~${speed.toFixed(2)}x.`,
          }),
        });
        if (!r.ok) {
          if ((r.status === 429 || r.status >= 500) && attempt < maxAttempts) {
            await new Promise((res) => setTimeout(res, 1000 * Math.pow(2, attempt - 1)));
            continue;
          }
          const body = (await r.text()).slice(0, 120);
          throw new Error(`OpenAI TTS: ${r.status} ${body}`);
        }
        audioBase64 = bytesToBase64(new Uint8Array(await r.arrayBuffer()));
      } else {
        throw new Error(NO_TTS_ERROR);
      }
      break;
    } catch (e) {
      if (attempt >= maxAttempts) throw e;
    }
  }
  if (projectId) await writeProgress(db, projectId, line.id, "store", 80);
  const dataUrl = `data:${mime};base64,${audioBase64}`;
  // rendered_ms is a rough estimate only; the client measures the decoded
  // audio and overwrites it via setDubLineAudioMeta so validation uses real
  // durations.
  const renderedMs = targetMs
    ? Math.round(estimateSpeechMs(speakText) / speed)
    : estimateSpeechMs(speakText);
  const { error } = await db
    .from("dub_lines")
    .update({
      audio_url: dataUrl,
      rendered_ms: renderedMs,
      stretch_factor: speed,
      trim_ms: 0,
    })
    .eq("id", line.id);
  if (error) throw new Error(error.message);
  if (projectId) await writeProgress(db, projectId, line.id, "done", 100);
  return { audioUrl: dataUrl, mime };
}

async function renderDubLineImpl({ data, db }: { data: any; db: any }): Promise<any> {
  const { data: line, error } = await db
    .from("dub_lines")
    .select("*")
    .eq("id", data.lineId)
    .single();
  if (error || !line) throw new Error("Line not found");
  const { data: character } = await db
    .from("dub_characters")
    .select("*")
    .eq("id", line.character_id)
    .maybeSingle();
  const audio = await renderOneLine({
    db,
    line,
    character,
    elevenKey: data.userElevenLabsKey,
    openAiKey: data.userOpenAiKey,
  });
  return { ok: true, audioUrl: audio?.audioUrl ?? null, mime: audio?.mime ?? null };
}

// ---------- Validation gate ----------
async function validateDubProjectImpl({ data, db }: { data: any; db: any }): Promise<any> {
  const [{ data: characters }, { data: lines }] = await Promise.all([
    db.from("dub_characters").select("id,name,voice_id").eq("project_id", data.projectId),
    db
      .from("dub_lines")
      .select("id,idx,start_ms,end_ms,text,translated_text,character_id,audio_url,rendered_ms")
      .eq("project_id", data.projectId)
      .order("idx"),
  ]);
  const chars = characters ?? [];
  const rows = lines ?? [];
  const issues: Array<{ code: string; lineId?: string; message: string }> = [];
  const missingLineIds: string[] = [];
  const overflowLineIds: string[] = [];
  let totalSourceMs = 0;
  let totalRenderedMs = 0;

  for (const c of chars) {
    if (!c.voice_id)
      issues.push({
        code: "missing_voice",
        message: `Character "${c.name}" has no voice assigned.`,
      });
  }
  const charCoverage = chars.map((c: any) => {
    const cLines = rows.filter((l: any) => l.character_id === c.id);
    return {
      characterId: c.id,
      name: c.name,
      voice_id: c.voice_id,
      dubbed: cLines.filter((l: any) => !!l.audio_url).length,
      total: cLines.length,
    };
  });

  // Include gap-to-next headroom when judging overflow so a line that spills
  // 100ms into silence isn't flagged. Drift tolerance tightened to 0.5%.
  // Lines whose audio has not been measured yet (rendered_ms is the client
  // decoded duration) fall back to a text-based estimate and are reported
  // as "unverified" so the UI can ask for a re-measure.
  const annotatedRows = annotateAvailableMs(rows);
  let unverified = 0;
  for (const l of annotatedRows) {
    if (!l.audio_url) {
      missingLineIds.push(l.id);
      issues.push({
        code: "missing_audio",
        lineId: l.id,
        message: `Line ${l.idx + 1} has no audio.`,
      });
    }
    if (l.start_ms != null && l.end_ms != null) {
      const win = l.end_ms - l.start_ms;
      const available = l._available_ms ?? win;
      totalSourceMs += win;
      const estMs = estimateSpeechMs((l.translated_text ?? l.text ?? "").toString());
      const rms = l.rendered_ms ?? estMs;
      if (l.rendered_ms == null) unverified++;
      totalRenderedMs += rms;
      if (rms > available * 1.1) {
        overflowLineIds.push(l.id);
        const pct = Math.round((rms / win - 1) * 100);
        issues.push({
          code: "overflow",
          lineId: l.id,
          message: `Line ${l.idx + 1} audio is ${pct}% longer than its window.`,
        });
      }
    }
  }
  const driftMs = totalRenderedMs - totalSourceMs;
  const driftOk =
    totalSourceMs === 0
      ? true
      : Math.abs(driftMs) <= 300 || Math.abs(driftMs) / totalSourceMs <= 0.005;
  if (!driftOk)
    issues.push({
      code: "drift",
      message: `Timeline drift ${driftMs} ms exceeds tolerance (±0.5%).`,
    });

  const ok =
    missingLineIds.length === 0 &&
    overflowLineIds.length === 0 &&
    driftOk &&
    chars.every((c: any) => !!c.voice_id);
  return {
    ok,
    totalLines: rows.length,
    dubbedLines: rows.filter((l: any) => !!l.audio_url).length,
    unverifiedDurations: unverified,
    missingLineIds,
    overflowLineIds,
    totalSourceMs,
    totalRenderedMs,
    driftMs,
    characterCoverage: charCoverage,
    issues: issues.slice(0, 50),
  };
}

// ---------- Phase 3: character-aware translation ----------
async function translateDubProjectImpl({ data, db }: { data: any; db: any }): Promise<any> {
  // Character-aware translation runs on the caller's own LLM provider (BYOK)
  // when one is supplied; otherwise the free keyless MT dispatcher is used.
  const providerId = (data.providerId ?? "").toLowerCase();
  const { getProvider } = await import("@/lib/translation/registry");
  const spec = providerId ? getProvider(providerId) : undefined;
  const llmCapable = !!spec && spec.implemented && spec.category === "llm" && !!data.apiKey;
  const llmCfg = llmCapable
    ? {
        providerId,
        apiKey: data.apiKey,
        url: data.url,
        model: data.model,
        apiVersion: data.apiVersion,
      }
    : null;

  const [{ data: project }, { data: characters }, { data: lines }] = await Promise.all([
    db.from("dub_projects").select("*").eq("id", data.projectId).single(),
    db.from("dub_characters").select("*").eq("project_id", data.projectId),
    db.from("dub_lines").select("*").eq("project_id", data.projectId).order("idx"),
  ]);
  const targetLang = data.targetLang ?? project.target_lang;
  if (!targetLang) throw new Error("Set a target language on the project (or pass targetLang).");
  const sourceLang = data.sourceLang ?? project.source_lang ?? "auto";
  const stylePreset = data.stylePreset ?? project.style_preset ?? "dub";
  const charById = new Map((characters ?? []).map((c: any) => [c.id, c]));

  // Persist project-level target/style/source if changed
  const projPatch: any = {};
  if (data.targetLang && data.targetLang !== project.target_lang)
    projPatch.target_lang = data.targetLang;
  if (data.sourceLang && data.sourceLang !== project.source_lang)
    projPatch.source_lang = data.sourceLang;
  if (data.stylePreset && data.stylePreset !== project.style_preset)
    projPatch.style_preset = data.stylePreset;
  if (Object.keys(projPatch).length)
    await db.from("dub_projects").update(projPatch).eq("id", data.projectId);

  // Select lines to translate
  const idSet = data.lineIds ? new Set(data.lineIds) : null;
  const targets = (lines ?? []).filter((l: any) => {
    if (l.locked) return false;
    if (idSet && !idSet.has(l.id)) return false;
    if (data.onlyMissing && l.translated_text) return false;
    return true;
  });
  if (!targets.length) return { translated: 0, total: 0 };

  // Character-aware batches (10 lines each) with rolling context
  const { stylePresetPrompt } = await import("@/lib/translation/style-presets");
  const styleBlock = stylePresetPrompt(stylePreset as any);
  const charCard = (characters ?? [])
    .map((c: any) => {
      const persona = (c.sample_line ?? "").toString().trim();
      return `- ${c.name} (${c.character_type})${persona ? ` — persona: ${persona.slice(0, 200)}` : ""}`;
    })
    .join("\n");

  let translated = 0;
  let failed = 0;
  const BATCH = 10;
  const freeDispatch = !llmCfg
    ? (await import("@/lib/translation/dispatcher.server")).dispatch
    : null;
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH);

    const persistChunk = async (map: Map<string, string>) => {
      // Persist per line, and invalidate audio so re-render picks up new translation
      await Promise.all(
        chunk.map(async (l: any) => {
          const t = map.get(l.id);
          if (!t) {
            failed++;
            return;
          }
          const { error } = await db
            .from("dub_lines")
            .update({ translated_text: t, audio_url: null })
            .eq("id", l.id);
          if (error) {
            failed++;
          } else {
            translated++;
          }
        }),
      );
    };

    if (freeDispatch) {
      // No personal LLM provider supplied: fall back to the free keyless
      // machine-translation dispatcher so translation always works.
      try {
        const out = await freeDispatch({
          providerId: "gtxFreeAPI",
          sourceLang: sourceLang === "auto" ? "auto" : sourceLang,
          targetLang,
          cues: chunk.map((l: any) => String(l.text ?? "").slice(0, 4000)),
        });
        const map = new Map<string, string>();
        chunk.forEach((l: any, k: number) => {
          const t = out[k];
          if (typeof t === "string" && t.trim()) map.set(l.id, t);
        });
        await persistChunk(map);
      } catch {
        failed += chunk.length;
      }
      continue;
    }

    // Prior context: 3 lines before first in chunk (project-wide, any translated)
    const firstIdx = chunk[0].idx;
    const prior = (lines ?? [])
      .filter((l: any) => l.idx < firstIdx)
      .slice(-3)
      .map(
        (l: any) =>
          `${(charById.get(l.character_id) as any)?.name ?? "?"}: ${l.translated_text ?? l.text}`,
      )
      .join("\n");

    const items = chunk.map((l: any) => ({
      id: l.id,
      character: (charById.get(l.character_id) as any)?.name ?? "Unknown",
      emotion: l.emotion ?? "neutral",
      source: l.text,
    }));
    const prompt = `You are a professional dubbing translator. Translate each line from ${sourceLang} to ${targetLang}, keeping each character's voice consistent across the whole project.

CHARACTERS:
${charCard || "(none listed)"}

RECENT CONTEXT (for continuity, do NOT translate):
${prior || "(start of scene)"}

RULES:
- Preserve character register/personality per line based on the character name.
- Match the source syllable count within ±15% (lip-sync).
- Do NOT add commentary. Return STRICT JSON only.
${styleBlock}

INPUT LINES (translate the "source" field into ${targetLang}):
${JSON.stringify(items)}

OUTPUT SCHEMA:
{"translations":[{"id":"<id>","text":"<translated>"}]}`;

    try {
      const { chatText } = await import("@/lib/translation/dispatcher.server");
      const content = await chatText(
        llmCfg!,
        "You are a professional dubbing translator. Return STRICT JSON only.",
        prompt,
      );
      // Tolerate models that wrap JSON in prose or code fences.
      const jsonMatch = typeof content === "string" ? content.match(/\{[\s\S]*\}/) : null;
      const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : content;
      const map = new Map<string, string>(
        (parsed.translations ?? []).map(
          (t: any) => [String(t.id), String(t.text ?? "")] as [string, string],
        ),
      );
      await persistChunk(map);
    } catch {
      failed += chunk.length;
    }
  }
  return { translated, failed, total: targets.length };
}

// ---------- Device-local project ops ----------
// Projects live in the visitor's browser; this stateless function runs the same
// detection / voice / translation / validation logic against an in-memory copy.
function memoryDb(tables: Record<string, any[]>) {
  function from(t: string) {
    if (!tables[t]) tables[t] = [];
    const filters: Array<[string, unknown]> = [];
    let op: "select" | "insert" | "update" | "delete" = "select";
    let payload: any = null;
    let single = false;
    const match = (r: any) => filters.every(([k, v]) => r[k] === v);
    const run = () => {
      const rows = tables[t]!;
      let data: any = null;
      if (op === "insert") {
        const now = new Date().toISOString();
        data = (Array.isArray(payload) ? payload : [payload]).map((p: any) => ({
          id: crypto.randomUUID(),
          created_at: now,
          updated_at: now,
          ...p,
        }));
        rows.push(...data);
      } else if (op === "update") {
        rows.filter(match).forEach((r) => Object.assign(r, payload));
      } else if (op === "delete") {
        tables[t] = rows.filter((r) => !match(r));
      } else {
        data = rows
          .filter(match)
          .slice()
          .sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0));
      }
      if (single) data = Array.isArray(data) ? (data[0] ?? null) : data;
      return { data, error: null };
    };
    const b: any = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (k: string, v: unknown) => {
        filters.push([k, v]);
        return b;
      },
      insert: (p: any) => {
        op = "insert";
        payload = p;
        return b;
      },
      update: (p: any) => {
        op = "update";
        payload = p;
        return b;
      },
      delete: () => {
        op = "delete";
        return b;
      },
      single: () => {
        single = true;
        return b;
      },
      maybeSingle: () => {
        single = true;
        return b;
      },
      then: (res: any, rej: any) => {
        try {
          res(run());
        } catch (e) {
          rej(e);
        }
      },
    };
    return b;
  }
  return { from, tables };
}

const LocalOpInput = z.object({
  op: z.enum(["create", "renderLine", "translate", "validate"]),
  payload: z.record(z.string(), z.any()),
  project: z.record(z.string(), z.any()).nullable().default(null),
  characters: z.array(z.record(z.string(), z.any())).max(500).default([]),
  lines: z.array(z.record(z.string(), z.any())).max(5000).default([]),
});

// Light per-IP protection: render/translate ops relay personal keys to paid
// APIs, so keep a generous but real ceiling per visitor.
async function guardDubRelay() {
  const { enforceRateLimits, RateLimitError } = await import("@/lib/rate-limit.server");
  try {
    await enforceRateLimits([
      { bucket: "dub-local-op", identifier: getClientIp(), max: 1200, windowSeconds: 600 },
    ]);
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
  }
}

export const runLocalDubOp = createServerFn({ method: "POST" })
  .validator((d: unknown) => LocalOpInput.parse(d))
  .handler(async ({ data }) => {
    await guardDubRelay();
    const db = memoryDb({
      dub_projects: data.project ? [{ ...data.project, user_id: "local" }] : [],
      dub_characters: data.characters,
      dub_lines: data.lines,
      dub_render_progress: [],
    });
    let result: any;
    if (data.op === "create")
      result = await createDubProjectImpl({ data: CreateInput.parse(data.payload), db });
    else if (data.op === "renderLine")
      result = await renderDubLineImpl({ data: RenderLine.parse(data.payload), db });
    else if (data.op === "translate")
      result = await translateDubProjectImpl({ data: TranslateInput.parse(data.payload), db });
    else result = await validateDubProjectImpl({ data: IdInput.parse(data.payload), db });
    return {
      result,
      project: (db.tables.dub_projects ?? [])[0] ?? null,
      characters: db.tables.dub_characters ?? [],
      lines: db.tables.dub_lines ?? [],
    };
  });

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk)
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  return btoa(s);
}

// ---------- Speaker labeling ----------

const LabelSrtInput = z.object({
  srt: z.string().min(1).max(2_000_000),
  hint: z.string().max(400).optional(),
  // Optional personal LLM provider (BYOK) used for AI diarization.
  providerId: z.string().max(40).optional(),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(400).optional(),
  model: z.string().max(120).optional(),
  apiVersion: z.string().max(40).optional(),
});

/**
 * Convert a plain SRT (from any STT provider) into a speaker-labeled script
 * ("NAME: line") that createDubProject can ingest. AI diarization runs on the
 * caller's own LLM provider (BYOK); without one, existing SPEAKER: labels are
 * kept for manual assignment in the editor.
 */
export const labelSpeakersInSrt = createServerFn({ method: "POST" })
  .validator((d: unknown) => LabelSrtInput.parse(d))
  .handler(async ({ data }) => {
    const providerId = (data.providerId ?? "").toLowerCase();
    const { getProvider } = await import("@/lib/translation/registry");
    const spec = providerId ? getProvider(providerId) : undefined;
    const llmCapable = !!spec && spec.implemented && spec.category === "llm" && !!data.apiKey;
    // Parse SRT cues.
    const cues: Array<{ i: number; start: string; end: string; text: string }> = [];
    const blocks = data.srt.replace(/\r\n/g, "\n").trim().split(/\n\n+/);
    for (const b of blocks) {
      const lines = b.split("\n").filter(Boolean);
      if (lines.length < 2) continue;
      const timing = lines[1]?.match(/(\S+)\s*-->\s*(\S+)/);
      if (!timing) continue;
      const body = lines
        .slice(2)
        .join(" ")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (!body) continue;
      cues.push({ i: cues.length, start: timing[1], end: timing[2], text: body });
    }
    if (!cues.length) throw new Error("No dialogue cues found in the SRT.");

    const writeScript = (labelFor: (c: { text: string; i: number }) => string) => {
      let out = "";
      for (const c of cues)
        out += `${c.i + 1}\n${c.start} --> ${c.end}\n${labelFor(c)}: ${c.text}\n\n`;
      return out;
    };
    const existingLabels = new Set(
      cues
        .map((c) => (c.text.match(/^([A-Z][A-Za-z0-9 _-]{0,30}):\s/)?.[1] ?? "").trim())
        .filter(Boolean),
    );

    if (!llmCapable) {
      if (existingLabels.size > 0) {
        return {
          script: data.srt.replace(/\r\n/g, "\n").trim() + "\n",
          speakerCount: existingLabels.size,
          labeled: false,
        };
      }
      throw new Error(
        "AI speaker detection needs an LLM provider with your own API key — pick one like OpenAI, Claude or Gemini in Provider settings, or paste a script with SPEAKER: line labels.",
      );
    }

    const { enforceRateLimits, RateLimitError } = await import("./rate-limit.server");
    try {
      await enforceRateLimits([
        { bucket: "dub-label-speakers-ip", identifier: getClientIp(), max: 60, windowSeconds: 300 },
      ]);
    } catch (e) {
      if (e instanceof RateLimitError) throw e;
    }

    const prompt = `You are a dialogue attribution assistant. Assign each cue to a distinct SPEAKER using short stable names (e.g. NARRATOR, ALICE, BOB). Infer speakers from context, tone, and turn-taking. Use "NARRATOR" for narration/voice-over.

${data.hint ? `HINT: ${data.hint}\n` : ""}
Return STRICT JSON: {"labels":[{"i":<index>,"speaker":"NAME"}]}. Do not translate the text.

CUES:
${cues.map((c) => `${c.i}. ${c.text}`).join("\n")}`;

    try {
      const { chatText } = await import("@/lib/translation/dispatcher.server");
      const content = await chatText(
        {
          providerId,
          apiKey: data.apiKey,
          url: data.url,
          model: data.model,
          apiVersion: data.apiVersion,
        },
        "You are a dialogue attribution assistant. Return STRICT JSON only — no prose, no markdown fences.",
        prompt,
      );
      // Tolerate models that wrap JSON in prose or code fences.
      const jsonMatch = typeof content === "string" ? content.match(/\{[\s\S]*\}/) : null;
      const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : content;
      const map = new Map<number, string>();
      for (const l of parsed.labels ?? []) {
        const n = Number(l.i);
        if (!Number.isNaN(n))
          map.set(
            n,
            String(l.speaker ?? "SPEAKER")
              .toUpperCase()
              .replace(/[^A-Z0-9_ -]/g, "")
              .slice(0, 30) || "SPEAKER",
          );
      }
      const script = writeScript((c) => map.get(c.i) ?? "SPEAKER");
      return { script, speakerCount: new Set(map.values()).size, labeled: true };
    } catch (e) {
      // Keep existing labels when detection fails so the editor still gets a script.
      if (existingLabels.size > 0) {
        return {
          script: data.srt.replace(/\r\n/g, "\n").trim() + "\n",
          speakerCount: existingLabels.size,
          labeled: false,
        };
      }
      throw e instanceof Error ? e : new Error("Speaker labeling failed");
    }
  });
