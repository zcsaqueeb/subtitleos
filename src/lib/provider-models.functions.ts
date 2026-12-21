// Live model discovery for OpenAI-compatible providers.
//
// Queries the provider's own /models endpoint with the user's key (BYOK) so
// the model picker always lists what the account can actually use, including
// brand-new releases that predate this build. Runs server-side to avoid CORS.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getProvider, isLocalTranslationProvider } from "@/lib/translation/registry";
import { assertSafeExternalUrl, safeFetchExternal } from "@/lib/url-guard.server";

const ModelsInput = z.object({
  providerId: z.string().min(1).max(40),
  apiKey: z.string().max(400).optional(),
  url: z.string().max(400).optional(),
});

/**
 * Derive the /models endpoint from a chat-completions endpoint or custom URL.
 * e.g. https://api.groq.com/openai/v1/chat/completions → https://api.groq.com/openai/v1/models
 */
export function modelsEndpointFor(chatEndpoint: string): string | null {
  const trimmed = chatEndpoint.trim().replace(/\/$/, "");
  if (!/^https?:\/\//i.test(trimmed)) return null;
  // Strip known chat-completion suffixes, then append /models.
  const stripped = trimmed
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/completions$/i, "")
    .replace(/\/openai\/deployments\/[^/]+.*$/i, ""); // Azure-style → resource root
  if (/\/models$/i.test(stripped)) return stripped;
  if (!/\/v\d+/i.test(stripped) && !/api/i.test(stripped)) return null;
  return `${stripped}/models`;
}

// Light per-IP protection (in-memory).
async function guardRelay() {
  const { getClientIp, enforceRateLimits, RateLimitError } =
    await import("@/lib/rate-limit.server");
  const ip = getClientIp();
  try {
    await enforceRateLimits([
      { bucket: "list-models:ip", identifier: ip, max: 30, windowSeconds: 300 },
    ]);
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
  }
}

export const listProviderModels = createServerFn({ method: "POST" })
  .validator((i: unknown) => ModelsInput.parse(i))
  .handler(async ({ data }) => {
    await guardRelay();
    const spec = getProvider(data.providerId);
    if (!spec) throw new Error("Unknown provider.");
    if (spec.kind !== "openai-compat") {
      throw new Error(
        `${spec.label} does not expose an OpenAI-compatible /models list. Pick a model from the presets or type one.`,
      );
    }
    const chatEndpoint = data.url?.trim() || spec.endpoint;
    const modelsUrl = modelsEndpointFor(chatEndpoint);
    if (!modelsUrl) throw new Error("Could not derive a /models endpoint for this provider URL.");
    // Guard only caller-supplied URLs, exactly like the translation dispatcher:
    // registry defaults for self-hosted local providers (e.g. LM Studio on
    // 127.0.0.1) are intentionally reachable when the app runs on the same host.
    const allowPrivate = isLocalTranslationProvider(data.providerId);
    if (data.url?.trim()) assertSafeExternalUrl(data.url, { allowPrivate });

    const headers: Record<string, string> = {};
    if (spec.extraHeaders) Object.assign(headers, spec.extraHeaders);
    if (data.apiKey) headers.Authorization = `Bearer ${data.apiKey}`;

    // User-supplied endpoints go through the redirect-validating fetch;
    // registry defaults (which may be loopback for local providers) use plain fetch.
    const r = data.url?.trim()
      ? await safeFetchExternal(modelsUrl, { headers }, { allowPrivate })
      : await fetch(modelsUrl, { headers });
    if (!r.ok) {
      const body = (await r.text()).slice(0, 200);
      if (r.status === 401 || r.status === 403)
        throw new Error(`${spec.label} rejected the API key (${r.status}).`);
      throw new Error(`Could not list models: ${r.status} ${body}`);
    }
    const j = (await r.json()) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ name?: string }>;
    };
    const ids = (j.data ?? []).map((m) => String(m.id ?? "")).filter(Boolean);
    // Google's OpenAI-compat layer returns { models: [{ name: "models/..." }] } in some modes.
    const alt = (j.models ?? [])
      .map((m) => String(m.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);
    const all = Array.from(new Set([...ids, ...alt])).sort((a, b) => a.localeCompare(b));
    return { models: all };
  });
