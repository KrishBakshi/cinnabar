/**
 * Clears the readable copy of a key that 0.1.0 left on disk. Chrome's storage is a log: saving the encrypted key leaves
 * the old text in the file. `clear()` deletes the files themselves, so everything is read, cleared and written back,
 * once, after the key is encrypted. A backup in IndexedDB (which holds only the encrypted key) covers Chrome closing
 * halfway: `finishRewrite` puts back whatever is missing when the worker next starts.
 */
import { vaultDelete, vaultGet, vaultPut } from "./vault";

const BACKUP = "rewrite-backup";

export async function rewriteStorage(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  await vaultPut(BACKUP, all); // on disk before anything is cleared
  await chrome.storage.local.clear();
  await chrome.storage.local.set(all);
  await vaultDelete(BACKUP);
}

export async function finishRewrite(): Promise<void> {
  const all = await vaultGet<Record<string, unknown>>(BACKUP);
  if (!all) return;
  await chrome.storage.local.set({ ...all, ...(await chrome.storage.local.get(null)) }); // what is there now is newer
  await vaultDelete(BACKUP);
}
