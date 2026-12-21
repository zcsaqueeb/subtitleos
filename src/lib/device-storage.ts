/** Only app-owned work/settings are cleared; preview authentication is left alone. */
export const DEVICE_DATABASES = [
  "subtitleos-dub-projects",
  "subtitleos-video-editor",
  "subtitleos-batch",
  "subtitleos-browser-clone",
  "subtitleos-secure",
  "subtitleos-history",
  "subtitleos-books",
  "subtitleos-media",
] as const;
export function isDeviceKey(key: string) {
  return /^(subtitleos\.|sos\.|dub:|burn:|subtitle-style:)/.test(key);
}
function clearKeys(storage: Storage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(
    (key): key is string => key !== null && isDeviceKey(key),
  );
  for (const key of keys) storage.removeItem(key);
}
async function clearDatabase(name: string) {
  await new Promise<void>((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error("Close other SubtitleOS tabs and try clearing again."));
    }, 10000);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const fail = (message: string) => {
      clearTimeout(timer);
      reject(new Error(message));
    };
    const request = indexedDB.open(name);
    // Abort creation for absent databases; an empty v1 database would break future tool upgrades.
    request.onupgradeneeded = () => {
      request.transaction?.abort();
      done();
    };
    request.onerror = () => fail("Could not open saved work.");
    request.onblocked = () => {
      expired = true;
      fail("Close other SubtitleOS tabs and try again.");
    };
    request.onsuccess = () => {
      const db = request.result;
      if (expired) {
        db.close();
        return;
      }
      const stores = Array.from(db.objectStoreNames);
      if (!stores.length) {
        db.close();
        done();
        return;
      }
      const tx = db.transaction(stores, "readwrite");
      stores.forEach((store) => tx.objectStore(store).clear());
      tx.oncomplete = () => {
        db.close();
        done();
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        fail("Could not clear saved work. Some data may remain.");
      };
    };
  });
}
export async function clearDeviceData() {
  // All databases settle before returning an error: never reload during a pending wipe.
  const results = await Promise.allSettled(DEVICE_DATABASES.map(clearDatabase));
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
  clearKeys(window.localStorage);
  clearKeys(window.sessionStorage);
}
export function deviceKeyCount() {
  return Array.from({ length: window.localStorage.length }, (_, i) =>
    window.localStorage.key(i),
  ).filter((key) => key !== null && isDeviceKey(key)).length;
}
