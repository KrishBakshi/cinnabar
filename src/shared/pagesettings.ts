/** The settings a web page's process may know. Fields are named one by one, so a new secret can't slip through. */
import { connectionReady } from "./connection";
import type { PageSettings, Settings } from "./types";

export const toPageSettings = (s: Settings): PageSettings => ({
  connected: connectionReady(s),
  when: s.when,
  effort: s.effort,
  density: s.density,
  roles: s.roles,
  autoSites: s.autoSites,
  neverSend: s.neverSend,
  blockCommon: s.blockCommon,
});
