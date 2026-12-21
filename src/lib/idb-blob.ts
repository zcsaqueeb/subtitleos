// IndexedDB storage for heavy media blobs (dubbed audio tracks,muxed video
// chunks). Unlike localStorage (5 MB, string-only, throws on overflow), IDB
// stores Blobs natively at full size with structured cloning — no base64
// copies, no quota surprises, no re-serialization cost.

const DB_NAME = "subtitleos-media";
const STORE = "blobs";
const DB_VERSION = 1;

export type StoredMedia = {
  blob: Blob;
  mime: string;
  savedAt: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open media storage"));
  });
}

function runReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Media storage request failed"));
  });
}

/** Persist a media blob. Never throws — heavy media is best-effort by design:
 * losing a cached dub track must not lose the transcript or crash the page. */
export async function putStoredBlob(
  key: string,
  blob: Blob,
  meta?: { mime?: string },
): Promise<boolean> {
  try {
    const db = await openDb();
    const record: StoredMedia = {
      blob,
      mime: meta?.mime || blob.type || "application/octet-stream",
      savedAt: Date.now(),
    };
    const tx = db.transaction(STORE, "readwrite");
    await runReq(tx.objectStore(STORE).put(record, key));
    db.close();
    return true;
  } catch (err) {
    console.warn(`[media-store] could not save "${key}"`, err);
    return false;
  }
}

/** Read a persisted blob; undefined when absent or unreadable. */
export async function getStoredBlob(key: string): Promise<StoredMedia | undefined> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const record = (await runReq(tx.objectStore(STORE).get(key))) as StoredMedia | undefined;
    db.close();
    if (record?.blob instanceof Blob) return record;
    return undefined;
  } catch {
    return undefined;
  }
}

export async function deleteStoredBlob(key: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    await runReq(tx.objectStore(STORE).delete(key));
    db.close();
  } catch {
    /* best-effort */
  }
}
