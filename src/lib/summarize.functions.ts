import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { langCode } from "@/lib/lang-code";

const SummarizeInput = z.object({
  transcript: z.string().min(10).max(400_000),
  mode: z.enum(["video", "audio"]).default("audio"),
  style: z.enum(["brief", "detailed", "bullets", "chapters"]).default("bullets"),
  language: langCode().default("en"),
  speakerLabels: z.boolean().optional().default(false),
  // The caller's own LLM provider (BYOK) — summaries always use personal keys.
  provider: z.object({
    providerId: z.string(),
    apiKey: z.string().optional(),
    url: z.string().optional(),
    model: z.string().optional(),
    region: z.string().optional(),
    apiVersion: z.string().optional(),
    folderId: z.string().optional(),
  }),
});

// Light per-IP protection for shared relays (in-memory).
async function guardRelay() {
  const { getClientIp, enforceRateLimits, RateLimitError } =
    await import("@/lib/rate-limit.server");
  const ip = getClientIp();
  try {
    await enforceRateLimits([
      { bucket: "summarize:ip", identifier: ip, max: 12, windowSeconds: 300 },
      { bucket: "summarize:ip:hour", identifier: ip, max: 60, windowSeconds: 3600 },
    ]);
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
  }
}

export const summarizeMedia = createServerFn({ method: "POST" })
  .validator((data: unknown) => SummarizeInput.parse(data))
  .handler(async ({ data }) => {
    await guardRelay();

    const styleRules: Record<string, string> = {
      brief: "Write a tight 3-5 sentence executive summary.",
      detailed:
        "Write a thorough multi-paragraph summary capturing all key points, arguments, and conclusions.",
      bullets: "Return 8-15 concise bullet points covering the main ideas in order.",
      chapters:
        "Return a chapter-style outline: a markdown list where each item is `**Title** — one-sentence description`.",
    };

    const provider = data.provider;
    // Summaries always run on the caller's own LLM provider (BYOK). MT-only
    // providers cannot run a free-form summarization prompt.
    const { getProvider } = await import("@/lib/translation/registry");
    const spec = getProvider(provider.providerId);
    const llmCapable = !!spec && spec.implemented && spec.category === "llm" && !!provider.apiKey;
    if (!llmCapable) {
      throw new Error(
        "AI summaries need an LLM provider with your own API key. Open Provider settings and pick one like OpenAI, Claude, Gemini or any OpenAI-compatible provider.",
      );
    }
    // LLM providers summarize directly in the requested language — better
    // quality than the old generate-English-then-MT-translate pass.
    const summaryLang = data.language;

    const system = [
      `You are a professional ${data.mode === "video" ? "video" : "audio"} content summarizer.`,
      `Summarize the provided transcript faithfully — do not invent facts, names, or numbers.`,
      `Preserve tone and intent. Keep names, products, and figures exactly as transcribed.`,
      `Output language: ${summaryLang}.`,
      styleRules[data.style],
      data.speakerLabels
        ? [
            `Speaker labels are ENABLED. Identify distinct speakers from cues in the transcript (turn-taking, names mentioned, "I/you" shifts).`,
            `Label them as **Speaker 1**, **Speaker 2**, etc., or use a real name when explicitly stated.`,
            `Begin the output with a "## Speakers" section listing each speaker and a one-line role/description.`,
            `Speaker attribution highlights — REQUIRED: every sentence or bullet that conveys a point MUST start with a bold speaker tag mapping the content to its speaker, formatted exactly as \`**[Speaker 1]**\` (or the real name in brackets, e.g. \`**[Alice]**\`). Example bullet: "- **[Speaker 2]** explained the rollout timeline and the two-week pilot window."`,
            `If multiple speakers contributed to one point, chain tags: \`**[Speaker 1 → Speaker 2]**\`. Never leave a sentence unattributed when speaker labels are enabled. Keep the bracket tags consistent across the Key Takeaways section too.`,
          ].join(" ")
        : `Do NOT add speaker labels or attributions.`,
      `Also include at the end:`,
      `## Key Takeaways`,
      `- 3 to 5 short takeaways`,
      `## Topics`,
      `- comma-separated topical tags`,
      `Return clean markdown only — no preamble, no code fences.`,
    ].join("\n");

    // Summaries run on the caller's chosen AI provider (BYOK).
    const { chatText, defaultModelFor } = await import("@/lib/translation/dispatcher.server");
    const cfg = {
      providerId: provider.providerId,
      apiKey: provider.apiKey,
      url: provider.url,
      model: provider.model || defaultModelFor(provider.providerId),
      apiVersion: provider.apiVersion,
    };
    let markdown: string;
    try {
      markdown = (await chatText(cfg, system, data.transcript.slice(0, 380_000))).trim();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/no endpoint configured/i.test(msg)) {
        throw new Error(
          "AI summaries need an AI provider. Open Provider settings and pick a provider with your own API key (e.g. OpenAI, Claude, Gemini).",
        );
      }
      throw e;
    }
    if (!markdown) throw new Error("Empty summary from model.");

    return { markdown };
  });
