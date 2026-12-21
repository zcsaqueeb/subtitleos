// Local-only glossaries. Stored in localStorage so translation glossaries work
// without any account or cloud database. Same shapes as the previous server
// functions so call sites stay unchanged.
export type GlossaryEntry = {
  term: string;
  translation: string;
  caseSensitive?: boolean;
  note?: string;
};
export type Glossary = {
  id: string;
  name: string;
  source_lang: string | null;
  target_lang: string | null;
  entries: GlossaryEntry[];
  is_default: boolean;
  updated_at: string;
};

const KEY = "subtitleos.glossaries.v1";
const MAX = 100;

function safeParse(raw: string | null): Glossary[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((g) => g && typeof g.id === "string") : [];
  } catch {
    return [];
  }
}

function persist(items: Glossary[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items.slice(0, MAX)));
  } catch {
    // Storage may be full or blocked; keep the in-memory result for this session.
  }
}

export function listGlossaries(): { items: Glossary[]; hasStudio: true } {
  if (typeof window === "undefined") return { items: [], hasStudio: true };
  const items = safeParse(window.localStorage.getItem(KEY)).sort((a, b) =>
    String(b.updated_at).localeCompare(String(a.updated_at)),
  );
  return { items, hasStudio: true };
}

export function upsertGlossary(input: {
  id?: string;
  name: string;
  sourceLang?: string | null;
  targetLang?: string | null;
  entries: GlossaryEntry[];
  isDefault?: boolean;
}): { id: string } {
  const items = safeParse(typeof window === "undefined" ? null : window.localStorage.getItem(KEY));
  const now = new Date().toISOString();
  const clean = {
    name: input.name,
    source_lang: input.sourceLang ?? null,
    target_lang: input.targetLang ?? null,
    entries: input.entries,
    is_default: !!input.isDefault,
    updated_at: now,
  };
  let id = input.id;
  if (id) {
    const idx = items.findIndex((g) => g.id === id);
    if (idx < 0) throw new Error("Glossary not found on this device.");
    items[idx] = { ...items[idx], ...clean };
  } else {
    id = crypto.randomUUID();
    items.unshift({ id, ...clean });
  }
  if (clean.is_default) for (const g of items) if (g.id !== id) g.is_default = false;
  persist(items);
  return { id };
}

export function deleteGlossary(input: { id: string }): { ok: true } {
  const items = safeParse(typeof window === "undefined" ? null : window.localStorage.getItem(KEY));
  persist(items.filter((g) => g.id !== input.id));
  return { ok: true };
}

/** Resolve a glossary id to its entries (for passing into translation calls). */
export function glossaryEntriesById(id: string | null | undefined): GlossaryEntry[] | undefined {
  if (!id) return undefined;
  const { items } = listGlossaries();
  const g = items.find((x) => x.id === id);
  return g && Array.isArray(g.entries) && g.entries.length ? g.entries : undefined;
}
