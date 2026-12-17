/**
 * Pages with a black or near-black background, for testing Cinnabar's dark theme (`pageTokens()` picks DARK
 * from the page's own background), highlight colours and the tab/note on dark pages.
 *
 * `own`: dark whatever the system theme (measured with the browser in light mode, body luminance < 0.25).
 * `bySystemTheme`: dark only when the system or browser is in dark mode, so force dark mode to test them
 * (qwen.ai was given as a dark page; its body background reads transparent, so the colour comes from a wrapper).
 * The first group comes from tests/corpus/urls.tsv.
 */
export const DARK_SITES = {
  own: [
    "https://www.spacex.com/updates",
    "https://edge0.ai/blog/introducing-edge0-145b-frontier-ai-capabilities-on-your-own-computer",
    "https://pwn.ai/blog/firecracker-escape",
    "https://ray.hatchet.run",
    "https://www.cnn.com/collections/intl-trump-040223/",
    "https://www.firefox.com/en-US/blog/",
    "https://studybolt.ai/",
    "https://opsh.dev/",
    "https://vectoral.com/blog/llm-honeypot-network",
  ],
  bySystemTheme: [
    "https://qwen.ai/blog?id=qwen-svg",
    "https://spacexsi.com/news/biosafety-at-the-frontier",
    "https://spacexsi.com/news/grok-4-7",
    "https://spacexsi.com/news/anthropic-compute-partnership",
  ],
} as const;

export const DARK_URLS: string[] = [...DARK_SITES.own, ...DARK_SITES.bySystemTheme];
