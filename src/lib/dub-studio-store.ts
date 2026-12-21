// SubtitleOS Movie Dubbing Studio — IndexedDB persistence.
// Projects are small JSON records; recordings / imported audio / the source
// movie are stored as blobs in a separate media store (never Base64 in
// localStorage). Autosave-friendly: every write is a single-record put.

import type { StudioProject, StudioProjectMeta } from "./dub-studio-model";
import { withProjectDefaults } from "./dub-studio-model";

const DB_NAME = "subtitleos-dub-studio";
const DB_VERSION = 1;
const PROJECTS = "projects";
const MEDIA = "media";

export type StudioMediaRecord = {
  key: string;
  blob: Blob;
  mime: string;
  name: string;
  savedAt: number;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available in this browser."));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROJECTS)) {
          db.createObjectStore(PROJECTS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(MEDIA)) {
          db.createObjectStore(MEDIA, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Failed to open the studio database."));
    });
  }
  return dbPromise;
}

function tx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = run(transaction.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Studio database error."));
      }),
  );
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export async function saveStudioProject(project: StudioProject): Promise<void> {
  const record = { ...project, updatedAt: Date.now() };
  await tx(PROJECTS, "readwrite", (store) => store.put(record));
}

export async function loadStudioProject(id: string): Promise<StudioProject | null> {
  const record = await tx<StudioProject | undefined>(PROJECTS, "readonly", (store) =>
    store.get(id),
  );
  return record ? withProjectDefaults(record) : null;
}

export async function listStudioProjects(): Promise<StudioProjectMeta[]> {
  const all = await tx<StudioProject[]>(PROJECTS, "readonly", (store) => store.getAll());
  return all
    .map((p) => ({
      id: p.id,
      name: p.name,
      updatedAt: p.updatedAt,
      videoName: p.videoName ?? "",
      dialogueCount: p.dialogues?.length ?? 0,
      takeCount: p.takes?.length ?? 0,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteStudioProject(id: string): Promise<void> {
  await tx(PROJECTS, "readwrite", (store) => store.delete(id));
  await deleteProjectMedia(id);
}

export async function duplicateStudioProject(id: string): Promise<StudioProject | null> {
  const source = await loadStudioProject(id);
  if (!source) return null;
  const copy: StudioProject = {
    ...source,
    id: `prj_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    name: `${source.name} (copy)`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await saveStudioProject(copy);
  return copy;
}

// ---------------------------------------------------------------------------
// Media blobs (takes, music, sfx, source video)
// ---------------------------------------------------------------------------

export async function putStudioMedia(
  key: string,
  blob: Blob,
  mime: string,
  name: string,
): Promise<void> {
  const record: StudioMediaRecord = { key, blob, mime, name, savedAt: Date.now() };
  await tx(MEDIA, "readwrite", (store) => store.put(record));
}

export async function getStudioMedia(key: string): Promise<StudioMediaRecord | null> {
  const record = await tx<StudioMediaRecord | undefined>(MEDIA, "readonly", (store) =>
    store.get(key),
  );
  return record ?? null;
}

export async function deleteStudioMedia(key: string): Promise<void> {
  await tx(MEDIA, "readwrite", (store) => store.delete(key));
}

/** Fetch a media blob as an object URL (for <audio>/<video> playback). */
export async function studioMediaUrl(key: string): Promise<string | null> {
  const record = await getStudioMedia(key);
  if (!record) return null;
  return URL.createObjectURL(record.blob);
}

/** Every media key referenced by a project (takes + assets + the video). */
export async function listProjectMediaKeys(projectId: string): Promise<string[]> {
  const project = await loadStudioProject(projectId);
  if (!project) return [];
  const keys = new Set<string>();
  if (project.videoKey) keys.add(project.videoKey);
  for (const take of project.takes) if (take.mediaKey) keys.add(take.mediaKey);
  for (const asset of project.assets) if (asset.mediaKey) keys.add(asset.mediaKey);
  return [...keys];
}

/** Delete every blob owned by a project. Call after (or instead of) the record. */
export async function deleteProjectMedia(projectId: string): Promise<void> {
  const keys = await listProjectMediaKeys(projectId);
  // Also sweep take/asset blobs with this project prefix if any legacy keys exist.
  const allKeys = await tx<IDBValidKey[]>(MEDIA, "readonly", (store) => store.getAllKeys());
  const legacy = allKeys.filter(
    (key) =>
      typeof key === "string" &&
      (key.startsWith(`video:${projectId}`) || key.startsWith(`take:${projectId}`)),
  );
  for (const key of new Set([...keys, ...legacy])) {
    await tx(MEDIA, "readwrite", (store) => store.delete(key));
  }
}

export async function saveStudioVideo(projectId: string, blob: Blob, name: string): Promise<void> {
  await putStudioMedia(`video:${projectId}`, blob, blob.type || "video/mp4", name);
}

export async function getStudioVideo(projectId: string): Promise<StudioMediaRecord | null> {
  return getStudioMedia(`video:${projectId}`);
}

export async function studioStorageEstimate(): Promise<{ usageMb: number; quotaMb: number }> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { usageMb: 0, quotaMb: 0 };
  }
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usageMb: usage / 1048576, quotaMb: quota / 1048576 };
  } catch {
    return { usageMb: 0, quotaMb: 0 };
  }
}
