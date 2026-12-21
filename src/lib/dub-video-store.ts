// Device-local video store for Multi-Character Studio projects.
//
// The source video never leaves this browser: it is kept in IndexedDB under
// the project id so the lip-sync / local-mux export can reload it after a
// page refresh. Videos are staged under a temporary key while the project is
// still being created, then committed to the real project id.

const DB_NAME = "subtitleos-dub-videos";
const STORE = "videos";

type Entry = {
  id: string;
  blob: Blob;
  name: string;
  mime: string;
  size: number;
  savedAt: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open device storage."));
  });
}

async function put(id: string, blob: Blob, name: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({
      id,
      blob,
      name,
      mime: blob.type || "video/mp4",
      size: blob.size,
      savedAt: Date.now(),
    } satisfies Entry);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Could not save the video on this device."));
    };
  });
}

async function get(id: string): Promise<Entry | null> {
  try {
    const db = await openDb();
    return await new Promise<Entry | null>((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as Entry | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

/** Save (or replace) the video for an existing project id. */
export function saveProjectVideo(projectId: string, blob: Blob, name: string): Promise<void> {
  return put(projectId, blob, name);
}

/**
 * Save the video under a staging key (used while the project does not exist
 * yet). Returns the key so the creation flow can commit it afterwards.
 */
export function stageProjectVideo(stagedKey: string, blob: Blob, name: string): Promise<void> {
  return put(stagedKey, blob, name);
}

/** Move a staged video under the real project id (no copy if already there). */
export async function commitStagedVideo(stagedKey: string, projectId: string): Promise<void> {
  if (stagedKey === projectId) return;
  const entry = await get(stagedKey);
  if (!entry) return;
  await put(projectId, entry.blob, entry.name);
  await deleteVideo(stagedKey);
}

export async function getProjectVideo(projectId: string): Promise<Blob | null> {
  const entry = await get(projectId);
  return entry?.blob ?? null;
}

export async function getProjectVideoName(projectId: string): Promise<string | null> {
  const entry = await get(projectId);
  return entry?.name ?? null;
}

export async function hasProjectVideo(projectId: string): Promise<boolean> {
  return !!(await get(projectId));
}

export async function deleteVideo(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    /* nothing to clean up */
  }
}

export async function deleteProjectVideo(projectId: string): Promise<void> {
  await deleteVideo(projectId);
}
