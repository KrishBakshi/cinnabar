/**
 * Encrypts secrets (your OpenRouter key) before they are stored: AES-256-GCM with a key Chrome generates here, marks
 * non-extractable and keeps in IndexedDB, apart from chrome.storage. So a dump, sync or export of the settings holds no
 * readable key. It doesn't stop someone who copies the whole browser profile: the wrapping key is in there too, and
 * Cinnabar has to be able to open the key without asking you.
 */
export interface Sealed { v: 1; iv: string; data: string }

const DB = "cinnabar-vault", STORE = "keys", ID = "wrap-1";

const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** Ties a sealed value to its field, so one can't be swapped for another. */
const params = (iv: Uint8Array<ArrayBuffer>, field: string) => ({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`cinnabar:${field}`) });

export const newWrapKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

export async function sealWith(key: CryptoKey, field: string, text: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12)); // new for every write; GCM must never reuse one
  const data = await crypto.subtle.encrypt(params(iv, field), key, new TextEncoder().encode(text));
  return { v: 1, iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}

/** Throws if the value was changed, belongs to another field, or was sealed with another key. */
export async function openWith(key: CryptoKey, field: string, sealed: Sealed): Promise<string> {
  return new TextDecoder().decode(await crypto.subtle.decrypt(params(fromB64(sealed.iv), field), key, fromB64(sealed.data)));
}

const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

async function withDb<T>(job: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const open = indexedDB.open(DB, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await done(open);
  try { return await job(db); } finally { db.close(); }
}

/** One transaction, resolved only when it is on disk. */
async function commit<T>(db: IDBDatabase, job: (s: IDBObjectStore) => Promise<T> | T): Promise<T> {
  const tx = db.transaction(STORE, "readwrite", { durability: "strict" });
  const saved = new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error); });
  const out = await job(tx.objectStore(STORE));
  await saved;
  return out;
}

const read = <T>(db: IDBDatabase, id: string) => done(db.transaction(STORE).objectStore(STORE).get(id)) as Promise<T | undefined>;
export const vaultGet = <T>(id: string) => withDb((db) => read<T>(db, id));
export const vaultPut = (id: string, value: unknown) => withDb((db) => commit(db, (s) => void s.put(value, id)));
export const vaultDelete = (id: string) => withDb((db) => commit(db, (s) => void s.delete(id)));

const wrapKey = () => withDb(async (db) => {
  const found = await read<CryptoKey>(db, ID);
  if (found) return found;
  const fresh = await newWrapKey();
  // The worker and Settings may both get here first. One transaction decides, and both use the stored key.
  return commit(db, async (s) => {
    const other = await done(s.get(ID)) as CryptoKey | undefined;
    if (!other) s.put(fresh, ID);
    return other ?? fresh;
  });
});

let memo: Promise<CryptoKey> | null = null;
const key = () => (memo ??= wrapKey().catch((e) => { memo = null; throw e; }));

export const seal = async (field: string, text: string) => sealWith(await key(), field, text);
export const unseal = async (field: string, sealed: Sealed) => openWith(await key(), field, sealed);
