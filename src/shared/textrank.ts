/**
 * TextRank over TF-IDF word overlap. Runs on the page (no model, no network) and returns the indices of the k most
 * central sentences. Used as the instant first pass while the model reads; the page paints those picks, then clears
 * them when the model answers or fails.
 */

const STOP = new Set([
  "a", "about", "above", "after", "again", "against", "all",
  "am", "an", "and", "any", "are", "aren't", "as",
  "at", "be", "because", "been", "before", "being", "below",
  "between", "both", "but", "by", "can", "can't", "cannot",
  "could", "couldn't", "did", "didn't", "do", "does", "doesn't",
  "doing", "don't", "down", "during", "each", "few", "for",
  "from", "further", "had", "hadn't", "has", "hasn't", "have",
  "haven't", "having", "he", "he'd", "he'll", "he's", "her",
  "here", "here's", "hers", "herself", "him", "himself", "his",
  "how", "how's", "i", "i'd", "i'll", "i'm", "i've",
  "if", "in", "into", "is", "isn't", "it", "it's",
  "its", "itself", "let's", "me", "more", "most", "mustn't",
  "my", "myself", "no", "nor", "not", "of", "off",
  "on", "once", "only", "or", "other", "ought", "our",
  "ours", "ourselves", "out", "over", "own", "same", "shan't",
  "she", "she'd", "she'll", "she's", "should", "shouldn't", "so",
  "some", "such", "than", "that", "that's", "the", "their",
  "theirs", "them", "themselves", "then", "there", "there's", "these",
  "they", "they'd", "they'll", "they're", "they've", "this", "those",
  "through", "to", "too", "under", "until", "up", "very",
  "was", "wasn't", "we", "we'd", "we'll", "we're", "we've",
  "were", "weren't", "what", "what's", "when", "when's", "where",
  "where's", "which", "while", "who", "who's", "whom", "why",
  "why's", "with", "won't", "would", "wouldn't", "you", "you'd",
  "you'll", "you're", "you've", "your", "yours", "yourself", "yourselves",
  "will", "just", "also",
]);

export const tokens = (t: string) =>
  (t.toLowerCase().replace(/’/g, "'").match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? []).filter((w) => !STOP.has(w) && w.length > 1);

/** Returns the indices (into `texts`) of the k most central sentences. */
export function textrank(texts: string[], k: number, damping = 0.85, iterations = 30): number[] {
  const n = texts.length;
  if (!n) return [];
  const toks = texts.map(tokens);
  const df = new Map<string, number>();
  for (const ts of toks) for (const w of new Set(ts)) df.set(w, (df.get(w) ?? 0) + 1);
  const vecs = toks.map((ts) => {
    const v = new Map<string, number>();
    for (const w of ts) v.set(w, (v.get(w) ?? 0) + 1);
    let norm = 0;
    for (const [w, c] of v) { const x = c * (Math.log((n + 1) / ((df.get(w) ?? 0) + 1)) + 1); v.set(w, x); norm += x * x; }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    return v;
  });
  const sim = new Float64Array(n * n);
  for (let p = 0; p < n; p++)
    for (let q = p + 1; q < n; q++) {
      const a = vecs[p]!, b = vecs[q]!;
      const [s, l] = a.size < b.size ? [a, b] : [b, a];
      let d = 0;
      for (const [w, x] of s) { const y = l.get(w); if (y) d += x * y; }
      sim[p * n + q] = d; sim[q * n + p] = d;
    }
  const rows = new Float64Array(n);
  for (let p = 0; p < n; p++) for (let q = 0; q < n; q++) rows[p]! += sim[p * n + q]!;
  let rank = new Float64Array(n).fill(1 / n);
  for (let it = 0; it < iterations; it++) {
    const next = new Float64Array(n).fill((1 - damping) / n);
    for (let p = 0; p < n; p++) {
      const r = rank[p]!, row = rows[p]!;
      if (row > 0) for (let q = 0; q < n; q++) next[q]! += (damping * r * sim[p * n + q]!) / row;
      else for (let q = 0; q < n; q++) next[q]! += (damping * r) / n;
    }
    rank = next;
  }
  return [...rank].map((r, i) => [r, i] as const).sort((a, b) => b[0] - a[0]).slice(0, k).map(([, i]) => i);
}
