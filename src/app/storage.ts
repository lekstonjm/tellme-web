/** Sauvegardes et mondes de l'éditeur, dans IndexedDB (repli : localStorage). */

const DB = "tellme";
const STORE = "kv";

/** Dernier repli, quand le navigateur n'offre aucun stockage : la mémoire de la page. */
const memory = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB, 1); } catch { return resolve(null); }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbPromise;
}

export async function getItem(key: string): Promise<string | null> {
  const db = await open();
  if (!db) { try { return localStorage.getItem("tellme." + key); } catch { return memory.get(key) ?? null; } }
  return new Promise((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
    req.onerror = () => resolve(null);
  });
}

export async function setItem(key: string, value: string): Promise<void> {
  const db = await open();
  if (!db) { try { localStorage.setItem("tellme." + key, value); } catch { memory.set(key, value); } return; }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeItem(key: string): Promise<void> {
  const db = await open();
  if (!db) { try { localStorage.removeItem("tellme." + key); } catch { memory.delete(key); } return; }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export const saveKey = (worldId: string) => "partie:" + worldId;
/** Le monde en cours d'édition (format JSON de l'éditeur). */
export const customWorldKey = "monde:custom";
