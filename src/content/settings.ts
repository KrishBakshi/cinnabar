/**
 * Settings as a web page's process may see them. Page scripts never touch chrome.storage: it holds your OpenRouter
 * key, and the worker closes it to them (`src/background/pagesettings.ts`). They ask the worker, which answers without
 * the key, and they can change only the three things the note offers.
 */
import type { PageRequest, PageSettings } from "../shared/types";

const ask = <T>(msg: PageRequest) => chrome.runtime.sendMessage(msg) as Promise<T>;

export const pageSettings = () => ask<PageSettings>({ type: "page_settings" });
export const setEffort = (effort: PageSettings["effort"]) => ask<true>({ type: "set_effort", effort });
export const neverSendHost = (host: string) => ask<true>({ type: "never_send_host", host });
export const answerAutoSite = (host: string, allowed: boolean) => ask<true>({ type: "answer_auto_site", host, allowed });
