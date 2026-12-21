/**
 * Live check of the free translation providers through the real dispatcher.
 * Run: npx vite-node scripts/gtx-live-check.mts
 */
import { dispatch } from "@/lib/translation/dispatcher.server";

async function check(label: string, providerId: string, opts: { apiKey?: string } = {}) {
  try {
    const out = await dispatch({
      providerId,
      sourceLang: "auto",
      targetLang: "es",
      cues: ["Hello, world!", "How are you today?", ""],
      ...opts,
    });
    console.log(`[OK]   ${label}:`, JSON.stringify(out));
  } catch (err) {
    console.log(`[FAIL] ${label}: ${(err as Error).message.slice(0, 220)}`);
  }
}

await check("GTX API (Free)", "gtxFreeAPI");
await check("Edge API (Free, no key)", "edgeFreeAPI");
await check("MyMemory (Free)", "mymemory");
