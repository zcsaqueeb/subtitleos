import type { EditProject, MediaAsset } from "./nle-model";
export type SavedEdit = {
  project: EditProject;
  assets: Omit<MediaAsset, "url">[];
  savedAt: number;
};
function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("subtitleos-video-editor", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("edits");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error("Local project storage is unavailable."));
    req.onblocked = () => reject(new Error("Close other editor tabs and try saving again."));
  });
}
export async function saveEdit(project: EditProject, assets: MediaAsset[]) {
  const db = await openStore();
  try {
    const saved: SavedEdit = {
      project,
      assets: assets.map(({ url: _url, ...asset }) => asset),
      savedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("edits", "readwrite");
      tx.objectStore("edits").put(saved, "latest");
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(new Error("Could not save this project. Your device may be low on storage."));
    });
  } finally {
    db.close();
  }
}
export async function loadEdit(): Promise<SavedEdit | null> {
  const db = await openStore();
  try {
    return await new Promise<SavedEdit | null>((resolve, reject) => {
      const tx = db.transaction("edits", "readonly");
      const req = tx.objectStore("edits").get("latest");
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(new Error("Could not read your saved project."));
    });
  } finally {
    db.close();
  }
}
