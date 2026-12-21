// Server-local temporary media store for the lip-sync relay.
//
// Replaces cloud storage uploads: dubbed video/audio are written to the
// server's OS temp directory, streamed straight back out (or handed to the
// lip-sync provider by URL), and deleted automatically after a short TTL.
// Nothing is persisted: files never outlive the render job.

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.join(os.tmpdir(), "subtitleos-lipsync");
const TTL_MS = 6 * 60 * 60 * 1000; // keep temp media for at most 6 hours
const MAX_UPLOAD_BYTES = 600 * 1024 * 1024; // hard cap per file

export type TempKind = "video" | "audio";

type Entry = {
  id: string;
  videoToken: string;
  audioToken: string;
  createdAt: number;
};

const entries = new Map<string, Entry>();

function token() {
  return crypto.randomBytes(24).toString("hex");
}

function validId(id: string): boolean {
  return /^[a-f0-9-]{12,64}$/i.test(id);
}

function validToken(t: string): boolean {
  return /^[a-f0-9]{32,64}$/i.test(t);
}

function kindFile(kind: TempKind): string {
  return kind === "video" ? "video.bin" : "audio.bin";
}

/** Lazily sweep expired uploads. Called on every create/resolve. */
function sweep() {
  const now = Date.now();
  for (const [id, entry] of entries) {
    if (now - entry.createdAt > TTL_MS) {
      entries.delete(id);
      void fsp.rm(path.join(ROOT, id), { recursive: true, force: true }).catch(() => {});
    }
  }
}

export function createTempUpload(): {
  video: { path: string; token: string };
  audio: { path: string; token: string };
  id: string;
} {
  sweep();
  const id = crypto.randomUUID();
  const videoToken = token();
  const audioToken = token();
  entries.set(id, { id, videoToken, audioToken, createdAt: Date.now() });
  return {
    id,
    video: { path: `${id}/video`, token: videoToken },
    audio: { path: `${id}/audio`, token: audioToken },
  };
}

export function tokenFor(uploadId: string, kind: TempKind): string | null {
  const entry = entries.get(uploadId);
  if (!entry) return null;
  return kind === "video" ? entry.videoToken : entry.audioToken;
}

export function touch(uploadId: string) {
  const entry = entries.get(uploadId);
  if (entry) entry.createdAt = Date.now();
}

/**
 * Validate a client-supplied path reference ("${id}/video" or "${id}/audio").
 * Returns the concrete temp-file path, or null when the reference is invalid
 * or unknown. Purely in-process: no filesystem path is ever taken from input.
 */
export function resolveTempPath(ref: string, kind: TempKind): string | null {
  const m = ref.match(/^([a-f0-9-]{12,64})\/(video|audio)$/i);
  if (!m || m[2].toLowerCase() !== kind) return null;
  const id = m[1].toLowerCase();
  if (!entries.has(id)) return null;
  sweep();
  touch(id);
  return path.join(ROOT, id, kindFile(kind));
}

/** Persist an uploaded body to the temp file for id/kind. */
export async function writeTempFile(
  uploadId: string,
  kind: TempKind,
  body: ReadableStream<Uint8Array> | Uint8Array,
  contentLength: number | null,
): Promise<void> {
  if (!validId(uploadId) || !entries.has(uploadId)) throw new Error("Unknown upload reference.");
  if (contentLength != null && contentLength > MAX_UPLOAD_BYTES) {
    throw new Error("File too large for lip-sync processing (max ~600 MB).");
  }
  const dir = path.join(ROOT, uploadId);
  await fsp.mkdir(dir, { recursive: true });
  const dest = path.join(dir, kindFile(kind));
  if (body instanceof Uint8Array) {
    if (body.byteLength > MAX_UPLOAD_BYTES)
      throw new Error("File too large for lip-sync processing (max ~600 MB).");
    await fsp.writeFile(dest, body);
  } else {
    // Stream to disk so large videos never buffer fully in memory.
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const handle = await fsp.open(dest, "w");
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_UPLOAD_BYTES)
            throw new Error("File too large for lip-sync processing (max ~600 MB).");
          await handle.write(value);
        }
      }
    } finally {
      await handle.close();
      reader.releaseLock();
    }
  }
  touch(uploadId);
}

/** Read a temp file (or null when missing/expired). */
export async function readTempFile(
  ref: string,
  kind: TempKind,
): Promise<{ bytes: Buffer; mime: string } | null> {
  const resolved = resolveTempPath(ref, kind);
  if (!resolved || !fs.existsSync(resolved)) return null;
  try {
    const bytes = await fsp.readFile(resolved);
    const mime = kind === "video" ? "video/mp4" : "audio/wav";
    return { bytes, mime };
  } catch {
    return null;
  }
}

/** Absolute public URL for the temp file so external services can fetch it. */
export function publicTempUrl(requestOrigin: string, ref: string, kind: TempKind): string | null {
  const m = ref.match(/^([a-f0-9-]{12,64})\/(video|audio)$/i);
  if (!m || m[2].toLowerCase() !== kind) return null;
  const id = m[1].toLowerCase();
  const tok = tokenFor(id, kind);
  if (!tok) return null;
  return `${requestOrigin.replace(/\/$/, "")}/api/lipsync/temp?id=${encodeURIComponent(id)}&kind=${kind}&token=${encodeURIComponent(tok)}`;
}

// Ensure the temp root exists once per process (server-only module).
try {
  fs.mkdirSync(ROOT, { recursive: true });
} catch {
  /* read-only tmp is fatal for lip-sync; startLipSync surfaces the error */
}
