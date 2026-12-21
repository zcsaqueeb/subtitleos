import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetTrigger } from "@/components/ui/sheet";
import { ProviderPanel, type ProviderPanelOption } from "@/components/provider-panel";
import {
  PROVIDERS,
  categorized,
  getProvider,
  CATEGORY_LABEL,
  type ProviderId,
} from "@/lib/translation/registry";
import { encryptString, decryptString, isEncrypted } from "@/lib/secure-store";
import { safeSetItem } from "@/lib/safe-storage";

export type ProviderConfig = {
  providerId: ProviderId;
  apiKey?: string;
  url?: string;
  model?: string;
  region?: string;
  apiVersion?: string;
  folderId?: string;
};

// Stored shape on disk: apiKey is replaced with apiKeyEnc (AES-GCM ciphertext).
// A plaintext apiKey must never be written back to localStorage.
type StoredProviderConfig = Omit<ProviderConfig, "apiKey"> & {
  apiKeyEnc?: string;
  apiKey?: string;
};

const STORAGE_KEY = "subtitleos.provider.v1";
const HAS_USER_OVERRIDE_KEY = "subtitleos.provider.v1.userSet";

/** Load the saved provider config, decrypting the API key. Legacy plaintext
 * keys (older builds) are decrypted-transparently and migrated on next save. */
export async function loadProviderConfig(): Promise<ProviderConfig> {
  if (typeof window === "undefined") return { providerId: "gtxFreeAPI" };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { providerId: "gtxFreeAPI" };
    const parsed = JSON.parse(raw) as StoredProviderConfig;
    if (!getProvider(parsed.providerId)) return { providerId: "gtxFreeAPI" };
    let apiKey: string | undefined;
    if (parsed.apiKeyEnc) {
      try {
        apiKey = await decryptString(parsed.apiKeyEnc);
      } catch {
        apiKey = undefined; // secure key rotated / db cleared — force re-entry
      }
    } else if (parsed.apiKey) {
      apiKey = parsed.apiKey; // legacy plaintext — rewritten encrypted on next save
    }
    return {
      providerId: parsed.providerId,
      url: parsed.url,
      model: parsed.model,
      region: parsed.region,
      apiVersion: parsed.apiVersion,
      folderId: parsed.folderId,
      apiKey,
    };
  } catch {
    return { providerId: "gtxFreeAPI" };
  }
}

async function saveProviderConfig(cfg: ProviderConfig) {
  if (typeof window === "undefined") return;
  // Strip the in-memory apiKey: only the ciphertext goes to localStorage.
  const stored: StoredProviderConfig = {
    providerId: cfg.providerId,
    url: cfg.url,
    model: cfg.model,
    region: cfg.region,
    apiVersion: cfg.apiVersion,
    folderId: cfg.folderId,
  };
  if (cfg.apiKey && cfg.apiKey.trim()) {
    try {
      stored.apiKeyEnc = await encryptString(cfg.apiKey.trim());
    } catch {
      // If encryption fails (very old browser), refuse to persist plaintext.
      stored.apiKeyEnc = undefined;
    }
  }
  safeSetItem(STORAGE_KEY, JSON.stringify(stored));
  safeSetItem(HAS_USER_OVERRIDE_KEY, "1");
}

export function useProviderConfig(): [ProviderConfig, (next: ProviderConfig) => void] {
  const [cfg, setCfg] = useState<ProviderConfig>({ providerId: "gtxFreeAPI" });
  useEffect(() => {
    let cancelled = false;
    loadProviderConfig().then((loaded) => {
      if (!cancelled) setCfg(loaded);
      // Migrate legacy plaintext to encrypted at rest.
      if (typeof window !== "undefined") {
        try {
          const raw = window.localStorage.getItem(STORAGE_KEY);
          const parsed = raw ? (JSON.parse(raw) as StoredProviderConfig) : null;
          if (parsed && !isEncrypted(parsed.apiKeyEnc ?? "") && loaded.apiKey) {
            void saveProviderConfig(loaded);
          }
        } catch {
          /* ignore malformed legacy values */
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  function update(next: ProviderConfig) {
    setCfg(next);
    void saveProviderConfig(next);
  }
  return [cfg, update];
}

export function ProviderSettings({
  config,
  onChange,
}: {
  config: ProviderConfig;
  onChange: (config: ProviderConfig) => void;
}) {
  const [open, setOpen] = useState(false);
  const spec = getProvider(config.providerId);
  const options: ProviderPanelOption[] = categorized().flatMap((group) =>
    group.items.map(({ id, spec }) => ({
      id,
      label: spec.label,
      category: group.category,
      categoryLabel: CATEGORY_LABEL[group.category],
      implemented: spec.implemented,
      requiresApiKey: spec.requiresApiKey,
      acceptsCustomUrl: spec.acceptsCustomUrl,
      description: spec.description,
      apiKeyUrl: spec.apiKeyUrl,
      models: spec.models,
      endpoints: spec.endpoints,
      fields: spec.fields,
      local:
        group.category === "local" ||
        ["translategemma", "litellm", "llm", "libretranslate"].includes(id),
      supportsModelDiscovery: spec.kind === "openai-compat",
      defaults:
        spec.kind === "openai-compat"
          ? { url: spec.endpoint, model: spec.defaultModel }
          : { ...spec.defaults },
    })),
  );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="outline"
          className="h-auto min-h-11 max-w-full justify-start whitespace-normal text-left text-xs"
          title="Translation provider"
        >
          <Settings2 className="text-primary" />
          <span className="text-muted-foreground">Provider:</span>
          <span>{spec?.label ?? config.providerId}</span>
        </Button>
      </SheetTrigger>
      {open && (
        <ProviderPanel
          title="Translation provider"
          options={options}
          config={config}
          onSave={(next) => {
            if (getProvider(next.providerId))
              onChange({ ...next, providerId: next.providerId as ProviderId });
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </Sheet>
  );
}

export { PROVIDERS };
