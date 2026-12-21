// Temporary lip-sync media transfer endpoint.
//
// PUT  /api/lipsync/temp?id=<uploadId>&kind=video|audio&token=<token>
//      Streams an upload straight to the server's temp directory.
// GET  /api/lipsync/temp?id=<uploadId>&kind=video|audio&token=<token>
//      Serves the stored media (used by the lip-sync provider and for previews).
//
// The upload id and per-file token are unguessable capability credentials
// minted by createLipSyncUpload. Files auto-expire after a few hours and are
// never persisted beyond the current lip-sync job.

import { createFileRoute } from "@tanstack/react-router";
import { readTempFile, tokenFor, writeTempFile, type TempKind } from "@/lib/lipsync-temp.server";

function isKind(value: string | null): value is TempKind {
  return value === "video" || value === "audio";
}

function fail(message: string, status: number) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export const Route = createFileRoute("/api/lipsync/temp")({
  server: {
    handlers: {
      PUT: async ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id") ?? "";
        const kind = url.searchParams.get("kind");
        const token = url.searchParams.get("token") ?? "";
        if (!isKind(kind)) return fail("Invalid media kind", 400);
        if (tokenFor(id, kind) !== token || !token) return fail("Invalid upload credentials", 403);
        const lengthHeader = request.headers.get("content-length");
        const contentLength = lengthHeader ? Number(lengthHeader) : null;
        try {
          await writeTempFile(id, kind, request.body as ReadableStream<Uint8Array>, contentLength);
        } catch (e) {
          return fail(e instanceof Error ? e.message : "Upload failed", 400);
        }
        return new Response(null, { status: 204 });
      },
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id") ?? "";
        const kind = url.searchParams.get("kind");
        const token = url.searchParams.get("token") ?? "";
        if (!isKind(kind)) return fail("Invalid media kind", 400);
        if (tokenFor(id, kind) !== token || !token) return fail("Invalid media credentials", 403);
        const media = await readTempFile(`${id}/${kind}`, kind);
        if (!media) return fail("Media expired or not uploaded yet", 404);
        return new Response(new Uint8Array(media.bytes), {
          status: 200,
          headers: {
            "content-type": media.mime,
            "content-length": String(media.bytes.byteLength),
            "cache-control": "private, max-age=60",
          },
        });
      },
    },
  },
});
