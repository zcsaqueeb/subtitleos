import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

const DEV = process.env.NODE_ENV !== "production";

// ---------------------------------------------------------------------------
// Benign client-abort noise.
// When the browser cancels an SSR request (router prefetch, fast navigation),
// h3/node surface `Error: aborted` / ECONNRESET as scary 500 stack traces in
// the terminal. They are harmless — the client simply closed the socket — so
// filter them instead of spamming the launcher console.
// ---------------------------------------------------------------------------
const ABORT_MESSAGE = /^aborted$/i;

function isAbortNoise(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === "string") return ABORT_MESSAGE.test(error.trim());
  const e = error as { message?: unknown; code?: unknown; cause?: unknown; unhandled?: unknown };
  if (typeof e.code === "string" && (e.code === "ECONNRESET" || e.code === "EPIPE")) return true;
  if (typeof e.message === "string" && ABORT_MESSAGE.test(e.message.trim())) return true;
  // h3 wraps aborted requests: { status: 500, unhandled: true, cause: ECONNRESET }
  if (e.unhandled === true && isAbortNoise(e.cause)) return true;
  return false;
}

// Wrap console.error once per process so framework-level logging of aborts is
// silenced too. Real errors (any other message/stack) still print untouched.
const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (args.some(isAbortNoise)) return;
  originalConsoleError(...args);
};

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
function isSwallowedJson500(response: Response): boolean {
  if (response.status < 500) return false;
  const contentType = response.headers.get("content-type") ?? "";
  return contentType.includes("application/json");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function normalizeCatastrophicSsrResponse(
  response: Response,
  log: boolean,
): Promise<Response> {
  if (!isSwallowedJson500(response)) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  if (log) {
    const captured = consumeLastCapturedError();
    if (!isAbortNoise(captured)) {
      if (captured) {
        // The real error (recorded by the start.ts middleware before h3
        // serialized it away) — print the actionable stack.
        originalConsoleError(captured);
      } else {
        originalConsoleError(
          new Error(
            "A page failed to render on the server (500, no stack available)." +
              (DEV
                ? " This is usually the dev cold-start race — dependencies were still bundling when the page was requested. The request was retried automatically; reload the page if it failed."
                : " Reload the page; if it keeps happening, restart the server."),
          ),
        );
      }
    }
  }
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function acceptsHtml(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("text/html");
}

// ---------------------------------------------------------------------------
// Security headers (production nitro server).
// Applied to every response; the CSP itself only on HTML documents so it
// cannot interfere with JSON APIs or media streaming.
// - nosniff: never let the browser MIME-sniff uploaded/served content
// - referrer-policy: don't leak full URLs (incl. query tokens) cross-origin
// - CSP: default-src 'self'; scripts only from the app bundle + jsdelivr
//   (ffmpeg.wasm / MediaPipe / tesseract cores) + inline (SSR hydration +
//   theme bootstrap) + wasm-unsafe-eval (ffmpeg.wasm); style/img/media/fonts
//   per app needs; connect-src stays open (BYOK: users call arbitrary
//   provider APIs from the client); object/frame ancestors locked down.
// - frame-ancestors / X-Frame-Options: clickjacking protection
// - permissions-policy: microphone/camera remain available to the app
//   (dubbing studio recordings); everything else is off by default.
// ---------------------------------------------------------------------------
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' blob: data: https: http:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  const contentType = headers.get("content-type") ?? "";
  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }
  if (!headers.has("referrer-policy")) {
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
  }
  if (contentType.includes("text/html")) {
    if (!headers.has("content-security-policy")) headers.set("content-security-policy", CSP);
    if (!headers.has("x-frame-options")) headers.set("x-frame-options", "SAMEORIGIN");
    if (!headers.has("permissions-policy")) {
      headers.set(
        "permissions-policy",
        "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()",
      );
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);

      if (request.method === "GET" && acceptsHtml(request) && isSwallowedJson500(response)) {
        // First render attempt failed while the browser asked for the page.
        // This is almost always the dev cold-start race (Vite is still
        // bundling dependencies when the first request arrives). Retry a
        // couple of times with growing delays — if a retry succeeds, the user
        // just sees the page.
        const attempts = DEV ? 2 : 1;
        for (let i = 0; i < attempts; i++) {
          await delay(DEV ? 700 + i * 900 : 250);
          try {
            const retry = await handler.fetch(request, env, ctx);
            if (isSwallowedJson500(retry) && i < attempts - 1) continue;
            return withSecurityHeaders(await normalizeCatastrophicSsrResponse(retry, true));
          } catch (retryError) {
            if (!isAbortNoise(retryError)) console.error(retryError);
          }
        }
      }
      return withSecurityHeaders(await normalizeCatastrophicSsrResponse(response, true));
    } catch (error) {
      if (!isAbortNoise(error)) console.error(error);
      return withSecurityHeaders(
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
  },
};
