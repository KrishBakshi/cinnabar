/**
 * Everything Cinnabar shows on a page: the highlights, the tab on the page edge, and the margin note it grows into.
 * The tab is liquid glass in every state. Only its ¶ and mark turn cinnabar while it works, just finished or needs you;
 * left alone it dissolves to 45% until you point at it. Square corners, like everything else Cinnabar draws.
 * It sits near the top of the right edge. Opening, it stretches out into the note's red header bar, then the note drops
 * down from that bar; closing runs the same way back. A finished run opens the note by itself.
 * Hovering a highlight shows its role (and its source, for references) in a small label by the cursor.
 * While the model reads, TextRank picks show at once in grey with a shimmer across each line. The model's labelled
 * highlights replace them; a failure or attention state clears the grey pass.
 */
import { EFFORT_PLANS, NEXT_EFFORT } from "../shared/config";
import {
  EFFORTS,
  ROLES,
  type Effort,
  type Mode,
  type Pick,
  type Result,
  type Role,
} from "../shared/types";
import type { PageLine } from "./extract";
import { keyLabel, keyText, MARK_KEYS, REMOVE_KEYS } from "../shared/keys";
import { MONO, pageTokens, SANS, SERIF, type Tokens } from "./tokens";

export type Attention =
  "failed" | "connect" | "limit" | "never" | "notArticle" | "tooLong" | "askSite";

/** What the PDF card in Chrome's viewer shows. */
export interface PdfCard {
  kind: string;
  pages: number;
  gist: string;
  line: string;
}

export interface Handlers {
  readAgain(effort: Effort): void;
  tryAgain(): void;
  remove(): void;
  neverOnSite(): void;
  openSettings(section: string): void;
  setDefaultEffort(e: Effort): void;
  /** The tab offered "?" and you clicked it (or pressed ⌘⇧S): read now. */
  accept(): void;
  /** Your answer to "Highlight this site automatically?". */
  answerSite(yes: boolean): void;
  /** PDF card: open this PDF in Cinnabar reader. */
  openReader(): void;
}

const ROLE_NAME: Record<Role, string> = {
  thesis: "Thesis",
  evidence: "Evidence",
  reference: "Reference",
  definition: "Definition",
  takeaway: "Takeaway",
};
const ROLE_ABOUT: Record<Role, string> = {
  thesis: "A key claim about what is true in the argument",
  evidence: "A result or concrete example that backs a claim",
  reference: "A cited study, report or source",
  definition: "A term the author relies on",
  takeaway: "What to do or remember to apply",
};
/**
 * Distance of the tab from the top of the window: below most site headers, beside the headline. 104 px = the first
 * guess (72) plus one cursor's height (32), so it clears toolbars pinned to the top-right, like a zoom control.
 */
const TOP = 104;
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const GLYPH =
  '<path d="M62 20 H42 A17 17 0 0 0 42 54 H50 V80 H62 Z"/><path d="M62 20 H80 V30 H62 Z"/><path d="M68 30 H80 V80 H68 Z"/>';
const pil = (size: number) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true"><g transform="translate(-2 0)" fill="currentColor">${GLYPH}</g></svg>`;
const icon = (d: string, size = 14) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
  redo: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  out: '<path d="M7 17L17 7M9 7h8v8"/>',
};
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/**
 * Moves focus without a focus ring. Used when Cinnabar moves focus itself (Esc back to the tab, ⌘⇧S into the note), so
 * keyboard users keep their place without a border appearing. Tabbing to something yourself still shows the ring.
 */
const quietFocus = (el: HTMLElement | null) => {
  if (!el) return;
  el.dataset.quiet = "";
  el.addEventListener("blur", () => delete el.dataset.quiet, { once: true });
  el.focus({ preventScroll: true });
};
const isTyping = (e: KeyboardEvent) => {
  const el = (e.composedPath()[0] ?? e.target) as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

function css(t: Tokens): string {
  return `
:host{all:initial}
*{box-sizing:border-box;margin:0}
.wrap{position:fixed;right:0;top:${TOP}px;width:0;height:0;z-index:2147483646;font-family:${SANS};color:${t.ink}}
.tab{position:absolute;right:0;top:0;width:40px;height:76px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;
  padding:0;cursor:pointer;color:${t.glassInk};${t.glass};border-right:0;border-radius:0;outline:none;-webkit-tap-highlight-color:transparent;
  transition:background .2s ease,color .2s ease,box-shadow .2s ease,opacity .6s ease}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.tab{background:${t.dark ? "rgba(28,27,25,.9)" : "rgba(255,255,255,.9)"}}}
.tab:hover{${t.glassHover};border-right:0;color:${t.glassInkHover}}
.tab.active,.tab.active:hover{color:${t.acc}}
.tab.dim{opacity:.45}
.tab:hover,.tab:focus-visible:not([data-quiet]){opacity:1;transition:background .2s ease,color .2s ease,box-shadow .2s ease,opacity .16s ease}
.tab.hidden{opacity:0;pointer-events:none}
.tab:focus-visible{box-shadow:0 0 0 3px ${t.dark ? "rgba(237,235,231,.22)" : "rgba(28,25,23,.16)"},inset 0 1px 0 rgba(255,255,255,.6)}
button:not(.tab):focus-visible,a:focus-visible{outline:2px solid ${t.acc};outline-offset:2px}
button[data-quiet]:focus-visible,a[data-quiet]:focus-visible{outline:none}.tab[data-quiet]:focus-visible{${t.glass};border-right:0}
.mark{font:500 11px/1 ${MONO}}.mark.big{font-size:15px}
.note{position:absolute;right:0;top:0;width:320px;max-height:calc(100vh - ${TOP + 24}px);display:flex;flex-direction:column;
  background:${t.acc};border:0;box-shadow:0 12px 32px rgba(0,0,0,${t.dark ? ".4" : ".08"});
  clip-path:inset(0 0 calc(100% - 76px) calc(100% - 40px));pointer-events:none;opacity:0;visibility:hidden}
/* Opening: a solid red tape (the note shell is cinnabar, so the tab-sized clip is never white), stretches to the
   header bar, then the white body drops. Closing hides the body first so the tape stays red as it shrinks back. */
.note.open{clip-path:inset(0 -40px -48px -40px);opacity:1;visibility:visible;pointer-events:auto;animation:unfold .52s cubic-bezier(.2,0,0,1)}
.note.closing{opacity:1;visibility:visible;animation:fold .36s cubic-bezier(.4,0,.2,1) forwards}
@keyframes unfold{0%{clip-path:inset(0 0 calc(100% - 76px) calc(100% - 40px))}
  38%{clip-path:inset(0 0 calc(100% - 48px) 0)}100%{clip-path:inset(0 -40px -48px -40px)}}
@keyframes fold{0%{clip-path:inset(0 -40px -48px -40px)}50%{clip-path:inset(0 0 calc(100% - 48px) 0)}
  90%{clip-path:inset(0 0 calc(100% - 76px) calc(100% - 40px));opacity:1}100%{clip-path:inset(0 0 calc(100% - 76px) calc(100% - 40px));opacity:0}}
.note.open .head>*{animation:fadein .16s ease .16s both}
.note.open .body{animation:drop .3s cubic-bezier(.2,0,0,1) .2s both}
.note.closing .body{animation:fadeout .08s ease .14s forwards}
.note.closing .head>*{opacity:0;transition:opacity .1s ease}
@keyframes fadeout{to{opacity:0}}
@keyframes fadein{from{opacity:0}to{opacity:1}}
@keyframes drop{from{opacity:0;transform:translateY(-10px)}to{opacity:1;transform:none}}
.tip{position:fixed;left:0;top:0;z-index:4;pointer-events:none;display:flex;flex-direction:column;gap:3px;max-width:280px;padding:8px 10px;
  background:${t.ink};color:${t.surface};font:400 12px/1.4 ${SANS};opacity:0;transform:translateY(3px);transition:opacity .12s ease,transform .12s ease}
.tip.on{opacity:1;transform:none}
.tip b{display:inline-flex;align-items:center;gap:7px;font:600 12.5px/1.3 ${SANS}}
.tip i{display:block;width:12px;height:9px;flex:none}
.tip span{opacity:.78}
.head{flex:none;display:flex;align-items:center;gap:10px;height:48px;padding:0 8px 0 14px;background:${t.acc};color:${t.on}}
.label{font:600 11px/1.3 ${SANS};letter-spacing:.09em;text-transform:uppercase}
.x{margin-left:auto;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border:0;background:transparent;color:${t.on};cursor:pointer}
/* The hairline frames the body only: around the cinnabar header it would show as a light edge on dark pages. */
.body{display:flex;flex-direction:column;gap:12px;padding:16px 20px;overflow-y:auto;background:${t.surface};border:1px solid ${t.hair};border-top:0;border-right:0}
.gist{font:italic 400 16px/1.55 ${SERIF}}
.hr{height:1px;background:${t.hair}}
.legend{display:flex;flex-direction:column}
.row{display:flex;align-items:center;gap:10px;width:100%;min-height:32px;padding:0 4px;border:0;background:transparent;cursor:pointer;text-align:left;color:${t.ink}}
.row:hover{background:${t.sunken}}
.sw{width:14px;height:10px;flex:none}
.rname{flex:1;font:400 15px/1.3 ${SERIF}}
.count{font:400 12.5px/1 ${MONO};color:${t.muted}}
.result{font:400 11.5px/1.4 ${MONO};color:${t.muted}}.result b{font-weight:400;color:${t.ink}}
.link{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;padding:0;border:0;background:transparent;cursor:pointer;font:400 12.5px/1.45 ${SANS};color:${t.acc};text-decoration:none}
.link.muted{color:${t.muted}}
.qs{display:flex;align-items:center;justify-content:space-between;width:100%;height:36px;margin:-6px 0;padding:0;border:0;background:transparent;cursor:pointer;color:${t.ink}}
.chev{display:inline-flex;color:${t.muted};transition:transform .24s cubic-bezier(.2,0,0,1)}.chev.up{transform:rotate(180deg)}
.panel{display:flex;flex-direction:column;gap:10px;padding:4px 0 2px}
.prow{display:flex;align-items:center;justify-content:space-between;gap:12px}
.quit{flex-direction:column;align-items:flex-start;gap:8px;padding-top:10px;border-top:1px dashed ${t.hair}}.quit .link{white-space:nowrap}
.small{font:400 12.5px/1.45 ${SANS};color:${t.muted}}
.trigger{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 10px;border:1px solid ${t.hair};background:${t.surface};color:${t.ink};cursor:pointer;font:500 13.5px/1 ${SANS}}
.trigger[aria-expanded=true]{border-color:${t.acc}}
.eff{position:relative;display:flex;align-items:center;gap:8px}
.menu{position:absolute;left:44px;bottom:40px;z-index:2;width:236px;padding:4px 0;background:${t.surface};border:1px solid ${t.hair};box-shadow:0 8px 24px rgba(0,0,0,${t.dark ? ".45" : ".08"})}
.opt{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:0 12px;border:0;background:transparent;cursor:pointer;text-align:left;color:${t.ink}}
.opt:hover{background:${t.sunken}}.opt .ck{display:inline-flex;width:14px;color:${t.acc}}
.bubble{position:absolute;left:0;bottom:40px;z-index:3;display:inline-flex;align-items:center;gap:6px;padding:6px 10px;white-space:nowrap;background:${t.ink};color:${t.surface};font:400 12.5px/1 ${SANS}}
kbd{display:inline-block;padding:2px 6px;border:1px solid ${t.hair};border-bottom-width:2px;background:${t.sunken};font:500 11px/1.3 ${MONO};color:${t.ink}}
.kicker{font:600 11px/1.3 ${SANS};letter-spacing:.09em;text-transform:uppercase;color:${t.acc}}.kicker.muted{color:${t.muted}}
.title{font:500 20px/1.2 ${SERIF}}
.text{font:400 12.5px/1.45 ${SANS};color:${t.ink}}
.actions{display:flex;flex-direction:column;gap:8px;padding-top:4px}
.btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:40px;padding:0 14px;cursor:pointer;font:500 13.5px/1 ${SANS};border:1px solid ${t.hair};background:${t.surface};color:${t.ink}}
.btn.primary{background:${t.acc};border-color:${t.acc};color:${t.on}}
.spinrow{display:flex;align-items:center;gap:10px}.spin{width:16px;text-align:center;font:500 16px/1 ${MONO};color:${t.acc}}
.reading{font:400 17px/1.35 ${SERIF}}
.red{font:500 17px/1.35 ${SERIF};color:${t.acc}}
.row2{display:flex;gap:8px}.row2 .btn{width:auto;flex:1}
@media (prefers-reduced-motion:reduce){.tab,.note,.chev,.tip{transition:none}.note.open,.note.closing,.note.open .body,.note.open .head>*,.note.closing .body{animation:none}}`;
}

type Phase =
  | { kind: "reading"; again: boolean }
  | { kind: "result" }
  | { kind: "attention"; what: Attention; detail?: string }
  | { kind: "offer" }
  | { kind: "pdf"; card: PdfCard };

export class Note {
  private host = document.createElement("div");
  private root: ShadowRoot;
  private t: Tokens;
  private byId = new Map<number, PageLine>();
  private picks: Pick[] = [];
  private result: Result | null = null;
  private mode: Mode = "byok";
  private phase: Phase = { kind: "reading", again: false };
  private open = false;
  private qsOpen = false;
  private menuOpen = false;
  private bubble = "";
  private frame = 0;
  private spinTimer = 0;
  private doneTimer = 0;
  private bubbleTimer = 0;
  private dimTimer = 0;
  private justDone = false;
  private cursor = -1;
  private roleCursor = new Map<Role, number>();
  private highlightStyle = document.createElement("style");
  private paintTimers: number[] = [];
  private onKey = (e: KeyboardEvent) => this.key(e);
  private onMove = (e: MouseEvent) => this.hover(e);
  private onScroll = () => this.tipEl.classList.remove("on");
  private hoverFrame = 0;
  private wasOpen = false;
  /** First-pass grey marks; boxes over their lines carry the shimmer (CSS highlights cannot animate). */
  private pendingIds: number[] = [];
  private shimmerHost: HTMLElement | null = null;
  private shimmerRoot: ShadowRoot | null = null;
  private relayout: ResizeObserver | null = null;
  private onResize = () => this.drawShimmer();
  private tipEl!: HTMLElement;
  private noteEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private tabEl!: HTMLButtonElement;
  private markEl!: HTMLElement;
  /** What is being read, for the spinner line: "the article" or "the PDF". */
  noun = "the article";

  constructor(
    lines: PageLine[],
    private h: Handlers,
    private defaultEffort: Effort,
    private roles: Record<Role, boolean>,
  ) {
    for (const l of lines) if (!l.heading && l.i !== null) this.byId.set(l.i, l);
    this.t = pageTokens();
    this.host.dataset.cinnabar = "";
    this.host.style.cssText = "position:fixed;top:0;right:0;width:0;height:0;z-index:2147483646";
    document.documentElement.appendChild(this.host);
    this.root = this.host.attachShadow({ mode: "open" });
    this.highlightStyle.dataset.cinnabar = "";
    this.highlightStyle.textContent =
      ROLES.map((r) => `::highlight(cin-${r}){background-color:${this.t.fill[r]}}`).join("\n") +
      `\n::highlight(cin-flash){background-color:${this.t.acc}55}` +
      `\n::highlight(cin-pending){background-color:${this.t.quick}}`;
    document.head.appendChild(this.highlightStyle);
    // Built once so the note's unfold (a clip-path transition) can animate; render() only updates what changes.
    this.root.innerHTML = `<style>${css(this.t)}</style><div class="wrap">
      <aside class="note" role="dialog" aria-label="Cinnabar margin note">
        <header class="head">${pil(20)}<span class="label">In the margin</span>
          <button class="x" data-act="close" aria-label="Close the margin note">${icon(I.x, 16)}</button></header>
        <div class="body"></div></aside>
      <button class="tab" data-act="tab">${pil(20)}<span class="mark"></span></button></div>
      <div class="tip" role="tooltip"></div>`;
    this.noteEl = this.root.querySelector(".note")!;
    this.bodyEl = this.root.querySelector(".body")!;
    this.tabEl = this.root.querySelector(".tab")!;
    this.markEl = this.root.querySelector(".mark")!;
    this.tipEl = this.root.querySelector(".tip")!;
    this.root.addEventListener("click", (e) => this.click(e));
    this.noteEl.addEventListener("animationend", (e) => {
      if (e.animationName === "fold") {
        this.noteEl.classList.remove("closing");
        this.render();
      }
    });
    document.addEventListener("keydown", this.onKey, true);
    document.addEventListener("mousemove", this.onMove, { passive: true });
    window.addEventListener("scroll", this.onScroll, { passive: true, capture: true });
    this.render();
  }

  destroy() {
    this.endPending();
    for (const r of ROLES) CSS.highlights.delete(`cin-${r}`);
    CSS.highlights.delete("cin-flash");
    this.paintTimers.forEach(clearTimeout);
    clearInterval(this.spinTimer);
    clearTimeout(this.doneTimer);
    clearTimeout(this.bubbleTimer);
    clearTimeout(this.dimTimer);
    document.removeEventListener("keydown", this.onKey, true);
    document.removeEventListener("mousemove", this.onMove);
    window.removeEventListener("scroll", this.onScroll, { capture: true });
    cancelAnimationFrame(this.hoverFrame);
    this.highlightStyle.remove();
    this.host.remove();
  }

  // ---- state changes -------------------------------------------------------------------------------------------

  reading(again = false) {
    this.phase = { kind: "reading", again };
    this.startSpin();
    this.render();
  }

  showResult(r: Result, mode: Mode) {
    this.stopSpin();
    this.endPending();
    this.result = r;
    this.mode = mode;
    this.phase = { kind: "result" };
    this.picks = r.picks.filter((p) => this.byId.get(p.i)?.range);
    this.cursor = -1;
    this.roleCursor.clear();
    this.paint();
    this.justDone = true;
    clearTimeout(this.doneTimer);
    this.doneTimer = window.setTimeout(() => {
      this.justDone = false;
      this.render();
    }, 1500);
    this.open = true; // a finished run shows its note; × or Esc folds it back into the tab
    this.qsOpen = false;
    this.menuOpen = false;
    this.render();
  }

  /** quiet: automatic runs never pop the note open for a problem; the tab shows "!" instead. */
  attention(what: Attention, detail?: string, quiet = false) {
    this.stopSpin();
    this.endPending();
    this.phase = { kind: "attention", what, detail };
    this.open = !quiet; // anything that needs you floats in by itself
    this.render();
  }

  /** Automatic was fairly sure but not sure enough: a glass tab with "?" waits for a click. */
  offer() {
    this.stopSpin();
    this.endPending();
    this.phase = { kind: "offer" };
    this.open = false;
    this.render();
  }

  /** PDF in Chrome's viewer: type, gist and one red line pointing to Cinnabar reader. Opens by itself once. */
  pdf(card: PdfCard, open = true) {
    this.stopSpin();
    this.phase = { kind: "pdf", card };
    this.justDone = true;
    clearTimeout(this.doneTimer);
    this.doneTimer = window.setTimeout(() => {
      this.justDone = false;
      this.render();
    }, 1500);
    this.open = open;
    this.render();
  }

  /** ⌘⇧S / Ctrl+Shift+S or a click on the tab after the first run: open or fold the note. */
  toggle() {
    if (this.phase.kind === "offer") return this.h.accept();
    this.open = !this.open;
    if (!this.open) {
      this.menuOpen = false;
    } else {
      this.qsOpen = false;
    }
    this.render();
    if (this.open) quietFocus(this.root.querySelector<HTMLElement>(".note button, .note a"));
  }

  // ---- highlights ----------------------------------------------------------------------------------------------

  /** Show TextRank picks (sentence numbers) in grey with a shimmer until the model result or an attention state. */
  pending(ids: number[]) {
    this.endPending();
    this.pendingIds = ids.filter((i) => this.byId.get(i)?.range);
    if (!this.pendingIds.length) return;
    CSS.highlights.set(
      "cin-pending",
      new Highlight(...this.pendingIds.map((i) => this.byId.get(i)!.range!)),
    );
    if (reduceMotion()) return;
    this.shimmerHost = document.createElement("div");
    this.shimmerHost.dataset.cinnabar = "";
    this.shimmerHost.style.cssText =
      "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483645;pointer-events:none";
    document.documentElement.appendChild(this.shimmerHost);
    this.shimmerRoot = this.shimmerHost.attachShadow({ mode: "open" });
    this.drawShimmer();
    addEventListener("resize", this.onResize);
    this.relayout = new ResizeObserver(this.onResize); // late images and fonts move the lines
    this.relayout.observe(document.body);
  }

  private drawShimmer() {
    if (!this.shimmerRoot) return;
    const boxes = this.pendingIds
      .flatMap((i) => [...this.byId.get(i)!.range!.getClientRects()])
      .filter((r) => r.width > 2 && r.height > 2)
      .map((r) => {
        const top = r.top + scrollY;
        // Offset each line by its page position so the sweep runs down the article.
        return `<div class="sk" style="left:${r.left + scrollX}px;top:${top}px;width:${r.width}px;height:${r.height}px;animation-delay:-${((top % 1500) / 1000).toFixed(2)}s"></div>`;
      });
    this.shimmerRoot.innerHTML = `<style>:host{all:initial}
.sk{position:absolute;border-radius:0;pointer-events:none;background:linear-gradient(90deg,transparent 0,${this.t.sweep} 50%,transparent 100%) no-repeat;
  background-size:45% 100%;animation:sweep 1.5s ease-in-out infinite}
@keyframes sweep{from{background-position:-120% 0}to{background-position:220% 0}}</style>${boxes.join("")}`;
  }

  /** Clear the grey first pass and its shimmer overlays. */
  private endPending() {
    removeEventListener("resize", this.onResize);
    this.relayout?.disconnect();
    this.relayout = null;
    this.shimmerHost?.remove();
    this.shimmerHost = null;
    this.shimmerRoot = null;
    CSS.highlights.delete("cin-pending");
    this.pendingIds = [];
  }

  private visiblePicks() {
    return this.picks.filter((p) => this.roles[p.role]);
  }

  private paint() {
    this.paintTimers.forEach(clearTimeout);
    this.paintTimers = [];
    for (const r of ROLES) CSS.highlights.delete(`cin-${r}`);
    const sets = new Map<Role, Highlight>();
    const order = this.visiblePicks().sort((a, b) => a.i - b.i);
    const add = (p: Pick) => {
      const range = this.byId.get(p.i)!.range!;
      let hl = sets.get(p.role);
      if (!hl) {
        hl = new Highlight();
        sets.set(p.role, hl);
        CSS.highlights.set(`cin-${p.role}`, hl);
      }
      hl.add(range);
    };
    // Top of the article first, one after another, like ink being laid down.
    if (reduceMotion()) order.forEach(add);
    else order.forEach((p, n) => this.paintTimers.push(window.setTimeout(() => add(p), n * 60)));
  }

  private jumpTo(p: Pick) {
    const range = this.byId.get(p.i)!.range!;
    range.startContainer.parentElement?.scrollIntoView({
      block: "center",
      behavior: reduceMotion() ? "auto" : "smooth",
    });
    CSS.highlights.set("cin-flash", new Highlight(range));
    window.setTimeout(() => CSS.highlights.delete("cin-flash"), 600);
  }

  private jumpRole(r: Role) {
    const list = this.visiblePicks()
      .filter((p) => p.role === r)
      .sort((a, b) => a.i - b.i);
    if (!list.length) return;
    const n = ((this.roleCursor.get(r) ?? -1) + 1) % list.length;
    this.roleCursor.set(r, n);
    this.jumpTo(list[n]!);
  }

  private step(dir: 1 | -1) {
    const list = this.visiblePicks().sort((a, b) => a.i - b.i);
    if (!list.length) return;
    this.cursor = (this.cursor + dir + list.length) % list.length;
    this.jumpTo(list[this.cursor]!);
  }

  // ---- input ---------------------------------------------------------------------------------------------------

  private key(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (this.menuOpen) {
        this.menuOpen = false;
        this.render();
        e.stopPropagation();
        return;
      }
      if (this.open) {
        this.open = false;
        this.render();
        quietFocus(this.tabEl); // keyboard users keep their place; no ring appears
        e.stopPropagation();
      }
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || isTyping(e) || this.phase.kind !== "result") return;
    if (e.key === "j" || e.key === "J") {
      this.step(1);
      e.preventDefault();
    }
    if (e.key === "k" || e.key === "K") {
      this.step(-1);
      e.preventDefault();
    }
  }

  private click(e: Event) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el) return;
    const act = el.dataset.act!;
    if (act === "tab") return this.toggle();
    if (act === "close") {
      this.open = false;
      this.menuOpen = false;
      return this.render();
    }
    if (act === "jump") return this.jumpRole(el.dataset.role as Role);
    if (act === "qs") {
      this.qsOpen = !this.qsOpen;
      this.menuOpen = false;
      return this.render();
    }
    if (act === "menu") {
      this.menuOpen = !this.menuOpen;
      this.bubble = "";
      return this.render();
    }
    if (act === "effort") {
      const v = el.dataset.v as Effort;
      this.defaultEffort = v;
      this.menuOpen = false;
      this.bubble = `Default effort set to ${EFFORT_PLANS[v].label}`;
      clearTimeout(this.bubbleTimer);
      this.bubbleTimer = window.setTimeout(() => {
        this.bubble = "";
        this.render();
      }, 2200);
      this.h.setDefaultEffort(v);
      return this.render();
    }
    if (act === "again" && this.result) {
      const next = NEXT_EFFORT[this.result.effort];
      if (next) {
        this.h.readAgain(next);
        this.reading(true);
      }
      return;
    }
    if (act === "retry") {
      this.open = false;
      this.h.tryAgain();
      return;
    }
    if (act === "remove") return this.h.remove();
    if (act === "never-site") return this.h.neverOnSite();
    if (act === "settings") return this.h.openSettings(el.dataset.section ?? "general");
    if (act === "site-yes") return this.h.answerSite(true);
    if (act === "site-no") return this.h.answerSite(false);
    if (act === "reader") return this.h.openReader();
    if (act === "notnow") {
      this.open = false;
      return this.render();
    }
  }

  // ---- rendering -----------------------------------------------------------------------------------------------

  private startSpin() {
    clearInterval(this.spinTimer);
    if (reduceMotion()) return;
    this.spinTimer = window.setInterval(() => {
      this.frame = (this.frame + 1) % SPIN.length;
      for (const el of this.root.querySelectorAll<HTMLElement>("[data-spin]"))
        el.textContent = SPIN[this.frame]!;
    }, 80);
  }

  private stopSpin() {
    clearInterval(this.spinTimer);
    this.spinTimer = 0;
  }

  private tabMark(): { text: string; big: boolean; label: string } {
    if (this.phase.kind === "reading")
      return { text: SPIN[this.frame]!, big: true, label: `Cinnabar is reading ${this.noun}` };
    if (this.phase.kind === "offer")
      return { text: "?", big: true, label: "Cinnabar can highlight this page. Press to start" };
    if (this.phase.kind === "pdf")
      return { text: "PDF", big: false, label: `Open the margin note: ${this.phase.card.kind}` };
    if (this.phase.kind === "attention")
      return { text: "!", big: true, label: "Cinnabar needs you. Open the note" };
    return {
      text: String(this.visiblePicks().length),
      big: false,
      label: `Open the margin note, ${this.visiblePicks().length} highlights`,
    };
  }

  /** Hovering a highlight: a small label by the cursor with its role, and its source when it is a reference. */
  private hover(e: MouseEvent) {
    if (this.hoverFrame) return;
    const x = e.clientX,
      y = e.clientY,
      overUs = e.composedPath().includes(this.host);
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = 0;
      const hit =
        overUs || this.phase.kind !== "result"
          ? undefined
          : this.visiblePicks().find((p) => {
              for (const r of this.byId.get(p.i)!.range!.getClientRects())
                if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
              return false;
            });
      if (!hit) {
        this.tipEl.classList.remove("on");
        return;
      }
      const src = hit.source?.trim();
      this.tipEl.innerHTML =
        `<b><i style="background:${this.t.fill[hit.role]};box-shadow:inset 0 0 0 1.5px ${this.t.mark[hit.role]}"></i>${ROLE_NAME[hit.role]}</b>` +
        `<span>${src ? esc(src) + (hit.source_type ? ` · ${hit.source_type} source` : "") : ROLE_ABOUT[hit.role]}</span>`;
      const w = this.tipEl.offsetWidth || 220;
      this.tipEl.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - w - 8))}px`;
      this.tipEl.style.top = `${Math.min(y + 18, innerHeight - 60)}px`;
      this.tipEl.classList.add("on");
    });
  }

  private render() {
    const busy = this.phase.kind === "reading";
    const active = busy || this.phase.kind === "attention" || this.justDone;
    const m = this.tabMark();
    // Closing plays the fold; the note stays visible until it ends (animationend removes .closing).
    if (this.wasOpen && !this.open && !reduceMotion()) this.noteEl.classList.add("closing");
    if (this.open) this.noteEl.classList.remove("closing");
    this.wasOpen = this.open;
    const folding = this.noteEl.classList.contains("closing");
    this.noteEl.classList.toggle("open", this.open);
    this.noteEl.setAttribute("aria-hidden", String(!this.open));
    this.noteEl.inert = !this.open;
    this.bodyEl.innerHTML = this.body();
    this.tabEl.classList.toggle("active", active);
    this.tabEl.classList.toggle("hidden", this.open || folding);
    this.tabEl.setAttribute("aria-label", m.label);
    this.tabEl.setAttribute("aria-expanded", String(this.open));
    this.markEl.textContent = m.text;
    this.markEl.classList.toggle("big", m.big);
    if (busy) this.markEl.setAttribute("data-spin", "");
    else this.markEl.removeAttribute("data-spin");
    // Settled with nothing to say: dissolve into the page after a few seconds. Hover or focus brings it back.
    clearTimeout(this.dimTimer);
    this.tabEl.classList.remove("dim");
    if (!active && !this.open && (this.phase.kind === "result" || this.phase.kind === "pdf")) {
      this.dimTimer = window.setTimeout(() => this.tabEl.classList.add("dim"), 4000);
    }
  }

  private body(): string {
    const p = this.phase;
    if (p.kind === "attention") return this.attentionBody(p.what, p.detail);
    if (p.kind === "offer") return "";
    if (p.kind === "pdf") return this.pdfBody(p.card);
    if (p.kind === "reading" && !this.result) {
      return `<div class="spinrow" role="status"><span class="spin" data-spin>${SPIN[this.frame]}</span><span class="reading">Reading ${this.noun}</span></div>
        <p class="small">Highlights appear on the page in a few seconds. You can keep reading.</p>
        <div class="actions"><button class="btn" data-act="remove">Cancel</button></div>`;
    }
    const r = this.result!;
    const counts = new Map<Role, number>();
    for (const q of this.visiblePicks()) counts.set(q.role, (counts.get(q.role) ?? 0) + 1);
    const legend = ROLES.filter((role) => counts.get(role))
      .map(
        (role) =>
          `<button class="row" data-act="jump" data-role="${role}" aria-label="Next ${role} highlight, ${counts.get(role)} on this page">
        <span class="sw" style="background:${this.t.fill[role]};box-shadow:inset 0 0 0 1.5px ${this.t.mark[role]}"></span>
        <span class="rname">${ROLE_NAME[role]}</span><span class="count">${counts.get(role)}</span></button>`,
      )
      .join("");
    const tail =
      this.mode === "cloud"
        ? "Included"
        : esc(
            r.model
              .split("/")
              .pop()!
              .replace(/:free$/, ""),
          );
    const secs = r.fromCache ? "saved" : `${(r.ms / 1000).toFixed(1)} s`;
    const next = NEXT_EFFORT[r.effort];
    const again =
      p.kind === "reading" && p.again
        ? `<span class="link" role="status"><span data-spin style="width:13px;font-family:${MONO}">${SPIN[this.frame]}</span>Reading again</span>`
        : next
          ? `<button class="link" data-act="again">${icon(I.redo, 13)}Read again more carefully</button>`
          : "";
    return `${r.gist ? `<p class="gist">${esc(r.gist)}</p><div class="hr"></div>` : ""}
      <div class="legend">${legend}</div><div class="hr"></div>
      <div style="display:flex;flex-direction:column;gap:6px"><p class="result">${this.visiblePicks().length} highlights · ${secs} · <b>${tail}</b></p>${again}</div>
      <div class="hr"></div>
      <button class="qs" data-act="qs" aria-expanded="${this.qsOpen}"><span class="label">Quick settings</span><span class="chev${this.qsOpen ? " up" : ""}">${icon(I.chev, 16)}</span></button>
      ${this.qsOpen ? this.panel() : ""}`;
  }

  private panel(): string {
    const opts = EFFORTS.map(
      (
        e,
      ) => `<button class="opt" role="menuitemradio" aria-checked="${e === this.defaultEffort}" data-act="effort" data-v="${e}">
      <span class="ck">${e === this.defaultEffort ? icon(I.check) : ""}</span><span class="rname">${EFFORT_PLANS[e].label}</span><span class="small">${EFFORT_PLANS[e].speed}</span></button>`,
    ).join("");
    return `<div class="panel" id="qs-panel">
      <div class="prow"><div class="eff"><span class="small">Effort</span>
        <button class="trigger" data-act="menu" aria-haspopup="menu" aria-expanded="${this.menuOpen}">${EFFORT_PLANS[this.defaultEffort].label}<span style="display:inline-flex;color:${this.t.muted}">${icon(I.chev)}</span></button>
        ${this.menuOpen ? `<div class="menu" role="menu" aria-label="Default effort"><p class="label" style="padding:6px 12px 4px;color:${this.t.muted}">Default effort</p>${opts}</div>` : ""}
        ${this.bubble ? `<span class="bubble" role="status">${icon(I.check, 13)}${esc(this.bubble)}</span>` : ""}</div>
        <button class="link muted" data-act="settings" data-section="general">Highlight settings${icon(I.out, 13)}</button></div>
      <div class="prow quit"><button class="link" style="color:${this.t.ink}" data-act="remove">Remove from this page <span aria-label="${keyLabel(REMOVE_KEYS())}" style="display:inline-flex;gap:3px">${REMOVE_KEYS()
        .map((k) => `<kbd aria-hidden="true">${k}</kbd>`)
        .join("")}</span></button>
        <button class="link muted" style="text-decoration:underline;text-underline-offset:3px" data-act="never-site">Don’t show on this site</button></div></div>`;
  }

  private pdfBody(c: PdfCard): string {
    return `<p class="kicker muted">${esc(c.kind)} <span class="result">· PDF · ${c.pages} page${c.pages === 1 ? "" : "s"}</span></p>
      ${c.gist ? `<p class="gist">${esc(c.gist)}</p>` : ""}<div class="hr"></div>
      <p class="red">${esc(c.line)}</p>
      <div class="actions"><button class="btn primary" data-act="reader" style="gap:8px">Open in Cinnabar reader ${icon(I.out, 14)}</button>
        <button class="btn" data-act="notnow">Not now</button></div>
      <p class="small">Chrome’s PDF viewer can’t show highlights, so they open in Cinnabar’s reader. The PDF stays where it is.</p>`;
  }

  private attentionBody(what: Attention, detail?: string): string {
    const host = esc(location.hostname.replace(/^www\./, ""));
    const S: Record<
      Attention,
      { kicker: string; title: string; text: string; actions: string; muted?: boolean }
    > = {
      failed: {
        kicker: "Couldn’t finish",
        title: "The model didn’t answer",
        text: "Nothing was charged. It usually works on a second try.",
        actions: `<button class="btn primary" data-act="retry">Try again</button>`,
      },
      tooLong: {
        kicker: "Couldn’t finish",
        title: "This page is too long",
        text: "Cinnabar can’t send a page this size. Nothing was charged.",
        actions: `<button class="btn" data-act="remove">Close</button>`,
      },
      connect: {
        kicker: "Not connected",
        title: "Connect Cinnabar to mark this page",
        text: "Use your own OpenRouter key. Cinnabar Cloud is coming soon.",
        actions: `<button class="btn primary" data-act="settings" data-section="connection">Connect with OpenRouter</button><button class="btn" data-act="settings" data-section="connection">Paste a key</button>`,
      },
      limit: {
        kicker: "Limit reached",
        title: "Today’s limit is used up",
        text: "Cinnabar pauses until midnight. Saved articles still open from the Library.",
        actions: `<button class="btn primary" data-act="settings" data-section="billing">Change the limit</button><button class="btn" data-act="settings" data-section="library">Open the Library</button>`,
      },
      never: {
        kicker: "Never sent",
        title: `${host} is private`,
        text: "It’s on your never-send list, so nothing from this site leaves your browser.",
        muted: true,
        actions: `<button class="btn" data-act="settings" data-section="privacy">Manage the list</button>`,
      },
      askSite: {
        kicker: "New site",
        title: `Highlight ${host} automatically?`,
        text: `Cinnabar will highlight ${this.noun === "the PDF" ? "PDFs" : "articles"} here by itself, starting with this one. Its text is sent to the model, as when you press ${keyText(MARK_KEYS())}.`,
        actions: `<div class="row2"><button class="btn primary" data-act="site-yes">Yes</button><button class="btn" data-act="site-no">Not here</button></div>
          <p class="small">Change it any time in Data &amp; privacy › Automatic.</p>`,
      },
      notArticle: {
        kicker: "Nothing to mark",
        title: "This doesn’t look like an article",
        text: "Cinnabar works on articles, essays and posts with a few paragraphs of text.",
        muted: true,
        actions: `<button class="btn" data-act="remove">Close</button>`,
      },
    };
    const s = S[what];
    return `<p class="kicker${s.muted ? " muted" : ""}">${s.kicker}</p><h2 class="title">${s.title}</h2><p class="text">${s.text}</p>
      ${detail ? `<p class="small">${esc(detail)}</p>` : ""}<div class="actions">${s.actions}</div>`;
  }
}
