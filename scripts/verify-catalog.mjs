// Provider catalog verification: compares the ORIGINAL catalog (git HEAD)
// against the MODIFIED catalog, and checks every provider the user requires
// is present, implemented, and reachable. Run: node scripts/verify-catalog.mjs
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const REG = "src/lib/translation/registry.ts";

function parseRegistry(source) {
  // Only parse the actual PROVIDERS object (skip type declarations that also
  // contain `defaults: {` at similar indentation).
  const start = source.indexOf("export const PROVIDERS = {");
  const end = source.indexOf("} as const satisfies", start);
  const scoped = source.slice(start, end) + "\n}\n";
  const providers = {};
  const re = /(^|\n)  ([A-Za-z0-9]+): \{\n((?:.|\n)*?)(?=\n  [A-Za-z0-9]+: \{|\n\})/g;
  let m;
  while ((m = re.exec(scoped))) {
    const id = m[2];
    const body = m[3];
    const label = (body.match(/label: "([^"]+)"/) || [])[1];
    const implemented = /implemented: true/.test(body);
    providers[id] = {
      label,
      category: (body.match(/category: "([a-z-]+)"/) || [])[1],
      implemented,
    };
  }
  return providers;
}

const originalSource = execSync(`git show HEAD:subtitleos_extract/${JSON.stringify(REG)}`, {
  encoding: "utf8",
});
const modifiedSource = readFileSync(REG, "utf8");
const original = parseRegistry(originalSource);
const modified = parseRegistry(modifiedSource);

const originalIds = Object.keys(original);
const modifiedIds = Object.keys(modified);
const removed = originalIds.filter((id) => !(id in modified));
const added = modifiedIds.filter((id) => !(id in original));

console.log(`Original catalog: ${originalIds.length} providers`);
console.log(`Modified catalog: ${modifiedIds.length} providers`);
console.log(`Removed: ${removed.length ? removed.join(", ") : "NONE"}`);
console.log(`Added:   ${added.length ? added.join(", ") : "none"}`);

const REQUIRED = {
  "Machine Translation": [
    ["gtxFreeAPI", "GTX API (Free)"],
    ["edgeFreeAPI", "Edge API (Free)"],
    ["mymemory", "MyMemory (Free)"],
    ["libretranslate", "LibreTranslate (Self-hosted)"],
    ["google", "Google Translate"],
    ["deepl", "DeepL"],
    ["deeplx", "DeepLX (Free)"],
    ["azure", "Azure Translate"],
    ["qwenMt", "Qwen-MT"],
    ["translategemma", "TranslateGemma (Self-hosted)"],
  ],
  "Local Providers": [
    ["lmstudio", "LM Studio"],
    ["ollama", "Ollama"],
    ["llamacpp", "llama.cpp"],
  ],
  "LLM Providers": [
    ["openai", "OpenAI"],
    ["claude", "Claude"],
    ["gemini", "Gemini"],
    ["deepseek", "DeepSeek"],
    ["qwen", "Qwen"],
    ["moonshot", "Moonshot (Kimi)"],
    ["doubao", "Doubao"],
    ["mimo", "Xiaomi MiMo"],
    ["zhipu", "Zhipu GLM"],
    ["minimax", "MiniMax"],
    ["qianfan", "Baidu ERNIE"],
    ["hunyuan", "Tencent Hunyuan"],
    ["mistral", "Mistral"],
    ["grok", "xAI (Grok)"],
    ["perplexity", "Perplexity"],
    ["cohere", "Cohere"],
    ["yandex", "YandexGPT"],
    ["alice", "Alice AI"],
    ["openrouter", "OpenRouter"],
    ["groq", "Groq"],
    ["siliconflow", "SiliconFlow"],
    ["github", "GitHub Models"],
    ["nvidia", "Nvidia NIM"],
    ["azureopenai", "Azure OpenAI"],
    ["litellm", "LiteLLM"],
    ["llm", "Custom OpenAI-Compatible"],
  ],
};

let failures = 0;
console.log("\nRequired provider check:");
for (const [group, items] of Object.entries(REQUIRED)) {
  console.log(`\n  ${group} (${items.length}):`);
  for (const [id, name] of items) {
    const p = modified[id];
    const ok = p && p.implemented;
    if (!ok) failures++;
    console.log(`   ${ok ? "OK" : "MISSING"}  ${name} (${id})${p ? ` — "${p.label}"` : ""}`);
  }
}

// Dispatcher reachability: every provider id must be routed (custom case, LLM
// set, or openai-compat generic path).
const dispatcher = readFileSync("src/lib/translation/dispatcher.server.ts", "utf8");
const routedCases = new Set([...dispatcher.matchAll(/case "([A-Za-z0-9]+)"/g)].map((m) => m[1]));
const llmSet = /const LLM_PROVIDER_IDS = new Set\(\[([\s\S]*?)\]\)/.exec(dispatcher)?.[1] ?? "";
const inLlmSet = (id) => new RegExp(`\\b${id}\\b`).test(llmSet);
console.log("\nDispatcher routing check:");
for (const id of modifiedIds) {
  const start = modifiedSource.indexOf(`  ${id}: {`);
  const body = modifiedSource.slice(start, start + 700);
  const openaiCompat = /kind: "openai-compat"/.test(body);
  const routed = routedCases.has(id) || inLlmSet(id) || openaiCompat;
  if (!routed) {
    failures++;
    console.log(`   MISSING ROUTE: ${id}`);
  }
}
if (failures === 0) console.log("   every provider has a dispatch route");

const notImplemented = modifiedIds.filter((id) => !modified[id].implemented);
console.log(
  `\nImplemented flags: ${modifiedIds.length - notImplemented.length}/${modifiedIds.length} providers fully implemented${notImplemented.length ? ` (not implemented: ${notImplemented.join(", ")})` : ""}`,
);

const pass = failures === 0 && removed.length === 0;
console.log(
  `\nRESULT: ${pass ? "PASS — catalog preserved, nothing removed, all required providers available" : "FAIL"}`,
);
process.exit(pass ? 0 : 1);
