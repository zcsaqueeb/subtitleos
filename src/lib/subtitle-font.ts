// Default hard-sub typeface (Inter variable) with browser-side caching.
//
// libass inside ffmpeg.wasm needs a real font file for every burn. The first
// burn downloads it once from the CDN; afterwards it is served from the
// browser's Cache Storage, so repeat burns and offline burns are instant.

const FONT_CDN = "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/inter/Inter%5Bopsz,wght%5D.ttf";
const CACHE_NAME = "subtitleos-fonts-v1";
const CACHE_KEY = "/fonts/inter-variable.ttf";

export async function loadDefaultSubtitleFont(signal?: AbortSignal): Promise<Uint8Array> {
  const cachesApi: CacheStorage | undefined = globalThis.caches;
  if (cachesApi) {
    try {
      const cache = await cachesApi.open(CACHE_NAME);
      const hit = await cache.match(CACHE_KEY);
      if (hit) return new Uint8Array(await hit.arrayBuffer());
    } catch {
      /* insecure context or storage error — fall through to network */
    }
  }
  const resp = await fetch(FONT_CDN, { signal });
  if (!resp.ok)
    throw new Error(
      "The subtitle font could not be downloaded. Check your connection and try again.",
    );
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (cachesApi) {
    try {
      const cache = await cachesApi.open(CACHE_NAME);
      await cache.put(
        CACHE_KEY,
        new Response(bytes.slice(0), {
          headers: { "content-type": "font/ttf", "cache-control": "max-age=31536000" },
        }),
      );
    } catch {
      /* cache write failures are non-fatal */
    }
  }
  return bytes;
}
