// Server-only rate limiting helper. Uses an in-process fixed-window counter.
//
// The app has no cloud database, so limits live in this server instance's
// memory. That still blocks burst abuse of the free relays (the primary goal);
// restarting the server simply resets the counters. Safe to call from server
// functions and server routes.

import { getRequestHeader } from "@tanstack/react-start/server";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  resetAt: Date;
};

export class RateLimitError extends Error {
  resetAt: Date;
  constructor(message: string, resetAt: Date) {
    super(message);
    this.name = "RateLimitError";
    this.resetAt = resetAt;
  }
}

export function getClientIp(): string {
  // x-forwarded-for may be a comma-separated list; first entry is the client.
  const xff = getRequestHeader("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = getRequestHeader("x-real-ip");
  if (real) return real.trim();
  const cf = getRequestHeader("cf-connecting-ip");
  if (cf) return cf.trim();
  return "unknown";
}

type Window = { count: number; resetAt: number };
const buckets = new Map<string, Window>();
const MAX_TRACKED = 20_000;

function sweep(now: number) {
  for (const [key, win] of buckets) {
    if (win.resetAt <= now) buckets.delete(key);
  }
}

export async function checkRateLimit(
  bucket: string,
  identifier: string,
  max: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const now = Date.now();
  if (buckets.size > MAX_TRACKED) sweep(now);
  const key = `${bucket}:${identifier.toLowerCase().slice(0, 200)}`;
  let win = buckets.get(key);
  if (!win || win.resetAt <= now) {
    win = { count: 0, resetAt: now + windowSeconds * 1000 };
    buckets.set(key, win);
  }
  const allowed = win.count < max;
  if (allowed) win.count += 1;
  return { allowed, remaining: Math.max(0, max - win.count), resetAt: new Date(win.resetAt) };
}

function formatRetry(resetAt: Date): string {
  const secs = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.ceil(secs / 60);
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hrs = Math.ceil(mins / 60);
  return `${hrs} hour${hrs === 1 ? "" : "s"}`;
}

/**
 * Enforce one or more rate-limit buckets. Throws RateLimitError on first hit.
 * Pass IP-scoped and identity-scoped buckets together for layered defense.
 */
export async function enforceRateLimits(
  checks: Array<{ bucket: string; identifier: string; max: number; windowSeconds: number }>,
): Promise<void> {
  for (const c of checks) {
    const res = await checkRateLimit(c.bucket, c.identifier, c.max, c.windowSeconds);
    if (!res.allowed) {
      // Embed ISO timestamp so clients can render a live countdown + suggest actions.
      throw new RateLimitError(
        `Too many attempts. Please try again in ${formatRetry(res.resetAt)}. [retry:${res.resetAt.toISOString()}]`,
        res.resetAt,
      );
    }
  }
}
