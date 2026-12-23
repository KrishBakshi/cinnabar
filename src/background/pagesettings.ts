/**
 * Keeps your OpenRouter key out of web pages. Chrome lets content scripts read chrome.storage.local by default, which
 * would put the key in the process of every page you open. This closes storage to them and answers their questions
 * instead, with only the fields a page needs.
 */
import { loadSettings, saveSettings } from "../shared/settings";
import { toPageSettings } from "../shared/pagesettings";
import type { PageRequest } from "../shared/types";

export function lockStorage() {
  const lock = () => chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })
    .catch((e) => console.warn("Cinnabar: could not close storage to pages", e));
  void lock();
  // Wakes the worker when Chrome starts, so the lock is in place before the first page asks for anything.
  chrome.runtime.onStartup.addListener(() => void lock());
}

async function answer(msg: PageRequest) {
  const s = await loadSettings();
  switch (msg.type) {
    case "page_settings": return toPageSettings(s);
    case "set_effort": await saveSettings({ effort: msg.effort }); return true;
    case "never_send_host":
      if (!s.neverSend.includes(msg.host)) await saveSettings({ neverSend: [...s.neverSend, msg.host] });
      return true;
    case "answer_auto_site": await saveSettings({ autoSites: { ...s.autoSites, [msg.host]: msg.allowed } }); return true;
  }
}

const TYPES: readonly string[] = ["page_settings", "set_effort", "never_send_host", "answer_auto_site"] satisfies PageRequest["type"][];

export function answerPages() {
  chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender, reply) => {
    if (!msg?.type || !TYPES.includes(msg.type)) return;
    void answer(msg as PageRequest).then(reply, (e) => { console.warn("Cinnabar: could not answer a page", e); reply(undefined); });
    return true; // answer asynchronously
  });
}
