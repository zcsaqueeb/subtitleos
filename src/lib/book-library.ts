// Local-only library of book & manga translation jobs (IndexedDB).
// Each browser keeps its own library; nothing is uploaded for persistence.
export type BookBubble = {
  original: string;
  translation: string;
  /** Normalized (0-1) bubble area from vision models that support it — used for typesetting. */
  bbox?: { x: number; y: number; w: number; h: number };
};

/**
 * One paragraph-sized text region on a page, normalized (0-1) with a
 * top-left origin — the same convention as BookBubble.bbox. Recorded for
 * text PDFs and OCR'd scans while extracting so translations can be
 * typeset back at the ORIGINAL text locations (live review + exports),
 * even when the source file is no longer open.
 */
export type BookTextRegion = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Original font size normalized by page height (px = fontSize * imageHeight). */
  fontSize?: number;
};

export type BookPage = {
  index: number; // 1-based page/chapter number
  label: string; // e.g. "Page 12" or chapter name
  source: string; // original text (text mode) or "" (manga image page)
  image?: string; // data URL of the rendered page image (visual mode / scan previews)
  regions?: BookTextRegion[]; // original text locations, aligned with translated paragraphs
  translated: string; // translated text so far
  bubbles?: BookBubble[];
  status: "pending" | "working" | "done" | "error" | "skipped";
  error?: string;
};

export type BookJob = {
  id: string;
  name: string;
  kind: "text" | "visual";
  sourceLang: string;
  targetLang: string;
  providerId: string;
  /** Original upload's file name (e.g. "novel.pdf") — powers format-preserving download. */
  sourceName?: string;
  /** Original upload's extension without dot (e.g. "pdf"). */
  sourceFormat?: string;
  createdAt: number;
  updatedAt: number;
  pages: BookPage[];
};

const DB_NAME = "subtitleos-books";
const STORE = "books";
const MAX = 20;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("updated_at", "updatedAt");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open the local book library."));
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
      reject(t.error ?? new Error("The local book library is unavailable."));
      db.close();
    };
  });
}

export async function saveBook(job: BookJob): Promise<void> {
  job.updatedAt = Date.now();
  await tx("readwrite", (s) => s.put(job) as IDBRequest<IDBValidKey>);
  const all = await listBooks();
  for (const old of all.slice(MAX).map((b) => b.id)) await deleteBook(old);
}

export async function getBook(id: string): Promise<BookJob | null> {
  const row = await tx<BookJob | undefined>(
    "readonly",
    (s) => s.get(id) as IDBRequest<BookJob | undefined>,
  );
  return row ?? null;
}

export async function listBooks(): Promise<BookJob[]> {
  const all = await tx<BookJob[]>("readonly", (s) => s.getAll() as IDBRequest<BookJob[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteBook(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id) as unknown as IDBRequest<undefined>);
}
