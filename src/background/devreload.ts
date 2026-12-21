/**
 * Development only: `bun run dev` rebuilds dist/ on every change and serves the build's id. The worker polls it and,
 * when it changes, reloads the extension and then the active tab of each window, so the next test always runs the
 * latest code. `__DEV_RELOAD__` is "" in `bun run build`, and the minifier drops all of this.
 */
declare const __DEV_RELOAD__: string;

const TABS_KEY = "dev:reloadTabs";

export function startDevReload(): void {
  if (!__DEV_RELOAD__) return;
  void (async () => {
    const tabs = (await chrome.storage.local.get(TABS_KEY))[TABS_KEY] as number[] | undefined;
    if (tabs?.length) {
      await chrome.storage.local.remove(TABS_KEY);
      for (const id of tabs) chrome.tabs.reload(id).catch(() => {});
      console.info("Cinnabar dev: reloaded", tabs.length, "tab(s)");
    }
  })();
  // A worker with nothing to do is stopped after 30 s; an extension call every 20 s keeps the poll running.
  setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  let seen: string | null = null;
  setInterval(async () => {
    let id: string;
    try { id = await (await fetch(__DEV_RELOAD__, { cache: "no-store" })).text(); } catch { return; } // server not running
    if (seen === null) { seen = id; return; }
    if (id === seen) return;
    const active = await chrome.tabs.query({ active: true });
    const ids = active.filter((t) => t.id && /^(https?|file):/.test(t.url ?? "")).map((t) => t.id!);
    await chrome.storage.local.set({ [TABS_KEY]: ids });
    console.info("Cinnabar dev: new build, reloading");
    chrome.runtime.reload();
  }, 1000);
}
