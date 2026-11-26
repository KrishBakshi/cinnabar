/* Downloads the three typefaces (all SIL Open Font License) as latin woff2 files into static/fonts/, so the
 * extension never loads fonts from Google at run time. Run once: bun run fonts */
import { mkdir } from "node:fs/promises";

const WANT: [string, string, string][] = [
  // [css2 family spec, weight/style key as it appears in the CSS, file name]
  ["Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400", "normal 400", "newsreader-400.woff2"],
  ["Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400", "normal 500", "newsreader-500.woff2"],
  ["Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;1,6..72,400", "italic 400", "newsreader-400-italic.woff2"],
  ["Instrument+Sans:wght@400;500;600", "normal 400", "instrument-sans-400.woff2"],
  ["Instrument+Sans:wght@400;500;600", "normal 500", "instrument-sans-500.woff2"],
  ["Instrument+Sans:wght@400;500;600", "normal 600", "instrument-sans-600.woff2"],
  ["IBM+Plex+Mono:wght@400;500", "normal 400", "plex-mono-400.woff2"],
  ["IBM+Plex+Mono:wght@400;500", "normal 500", "plex-mono-500.woff2"],
];
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

await mkdir("static/fonts", { recursive: true });
const cssCache = new Map<string, string>();
for (const [spec, key, file] of WANT) {
  if (!cssCache.has(spec)) {
    const res = await fetch(`https://fonts.googleapis.com/css2?family=${spec}&display=swap`, { headers: { "User-Agent": UA } });
    if (!res.ok) throw new Error(`Google Fonts returned ${res.status} for ${spec}`);
    cssCache.set(spec, await res.text());
  }
  const css = cssCache.get(spec)!;
  // Blocks look like: /* latin */ @font-face { font-style: normal; font-weight: 400; src: url(...) format('woff2'); ... }
  const [style, weight] = key.split(" ");
  const block = css.split("/* latin */").slice(1).map((b) => b.split("}")[0]!)
    .find((b) => b.includes(`font-style: ${style};`) && new RegExp(`font-weight: (${weight}|\\d+ \\d+);`).test(b));
  const url = block?.match(/url\((https:[^)]+)\)/)?.[1];
  if (!url) throw new Error(`No latin ${key} file for ${spec}`);
  await Bun.write(`static/fonts/${file}`, await (await fetch(url)).arrayBuffer());
  console.log(`static/fonts/${file}`);
}
