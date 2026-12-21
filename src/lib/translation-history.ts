// Local-only history of completed subtitle translations.
// Stored in IndexedDB ("subtitleos-history") so large SRT outputs do not blow
// the localStorage quota, and so each browser keeps its own history.
export type TranslationRecord = {
  id: string;
  file_name: string;
  source_lang: string;
  target_lang: string;
  status: "completed" | "failed";
  char_count: number;
  duration_ms: number | null;
  created_at: string;
  completed_at: string | null;
  error_message: string | null;
  source_text?: string;
  translated_text?: string;
};

const DB_NAME = "subtitleos-history";
const STORE = "translations";
const MAX = 100;

function notifyChanged() {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("translation-history-changed"));
  } catch {
    /* ignore */
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("created_at", "created_at");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open saved history."));
  });
}

async function tx<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      resolve(req.result);
      db.close();
    };
    t.onerror = () => {
      reject(t.error ?? new Error("Saved history is unavailable."));
      db.close();
    };
  });
}

/** Save a completed translation. Returns the generated record id. */
export async function saveTranslationRecord(input: {
  fileName: string;
  sourceLang: string;
  targetLang: string;
  sourceText: string;
  translatedText: string;
  durationMs?: number;
}): Promise<{ id: string }> {
  const record: TranslationRecord = {
    id: `local-${crypto.randomUUID()}`,
    file_name: input.fileName,
    source_lang: input.sourceLang,
    target_lang: input.targetLang,
    status: "completed",
    char_count: input.sourceText.length,
    duration_ms: input.durationMs ?? null,
    created_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
    error_message: null,
    source_text: input.sourceText,
    translated_text: input.translatedText,
  };
  await tx("readwrite", (s) => s.put(record) as IDBRequest<IDBValidKey>);
  await trim();
  notifyChanged();
  return { id: record.id };
}

async function trim() {
  const all = await listTranslationRecords();
  for (const r of all.slice(MAX))
    await tx("readwrite", (s) => s.delete(r.id) as unknown as IDBRequest<undefined>);
}

export async function listTranslationRecords(): Promise<TranslationRecord[]> {
  const all = await tx<TranslationRecord[]>(
    "readonly",
    (s) => s.getAll() as IDBRequest<TranslationRecord[]>,
  );
  return all.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export async function getTranslationRecord(id: string): Promise<TranslationRecord | null> {
  const row = await tx<TranslationRecord | undefined>(
    "readonly",
    (s) => s.get(id) as IDBRequest<TranslationRecord | undefined>,
  );
  return row ?? null;
}

export async function deleteTranslationRecord(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id) as unknown as IDBRequest<undefined>);
  notifyChanged();
}
