import type { PaperHighlightSpec } from "../types.ts";

export interface TextSpanSegment {
  text: string;
  highlight?: PaperHighlightSpec;
}

/**
 * Splits `paragraph` into plain + highlighted segments using non-overlapping
 * case-insensitive exact substring matching (longest quotes prioritized).
 */
export function segmentHighlightedText(
  paragraph: string,
  highlights: PaperHighlightSpec[]
): TextSpanSegment[] {
  if (!paragraph || highlights.length === 0) return [{ text: paragraph }];

  const lower = paragraph.toLowerCase();
  const candidates: Array<{
    start: number;
    end: number;
    highlight: PaperHighlightSpec;
  }> = [];

  // Prioritize longer quotes first so specific phrases win over short fragments
  const ordered = [...highlights]
    .filter(h => h.quote && h.quote.trim().length >= 3)
    .sort((a, b) => b.quote.length - a.quote.length);

  for (const h of ordered) {
    const q = h.quote.trim().toLowerCase();
    let searchFrom = 0;
    while (searchFrom < lower.length) {
      const idx = lower.indexOf(q, searchFrom);
      if (idx === -1) break;
      const start = idx;
      const end = idx + q.length;
      const overlaps = candidates.some(
        c => !(end <= c.start || start >= c.end)
      );
      if (!overlaps) {
        candidates.push({ start, end, highlight: h });
        break; // highlight first non-overlapping occurrence per paragraph
      }
      searchFrom = idx + 1;
    }
  }

  if (candidates.length === 0) return [{ text: paragraph }];

  candidates.sort((a, b) => a.start - b.start);
  const segments: TextSpanSegment[] = [];
  let cursor = 0;
  for (const c of candidates) {
    if (c.start > cursor) {
      segments.push({ text: paragraph.slice(cursor, c.start) });
    }
    segments.push({
      text: paragraph.slice(c.start, c.end),
      highlight: c.highlight,
    });
    cursor = c.end;
  }
  if (cursor < paragraph.length) {
    segments.push({ text: paragraph.slice(cursor) });
  }
  return segments;
}
