import type { AnchorSpec, AnchorWitness } from "../types.js";

export interface ParsedPathSegment {
  kind: "prop" | "index";
  key: string | number;
}

/**
 * Parse a strict JSONPath subset: `$`, `$.a.b`, `$.a[0].b`, `$["a-b"][1]`, `$[0]`.
 * Rejects wildcards/filters so every path resolves to at most one concrete value.
 */
export function parseJsonPath(rawPath: string): ParsedPathSegment[] | null {
  const path = rawPath.trim();
  if (!path.startsWith("$")) return null;
  if (path === "$") return [];

  const segments: ParsedPathSegment[] = [];
  let i = 1;
  while (i < path.length) {
    const ch = path[i];
    if (ch === ".") {
      i++;
      const start = i;
      while (i < path.length && /[A-Za-z0-9_$-]/.test(path[i])) {
        i++;
      }
      if (i === start) return null;
      segments.push({ kind: "prop", key: path.slice(start, i) });
    } else if (ch === "[") {
      i++;
      if (i >= path.length) return null;
      if (path[i] === '"' || path[i] === "'") {
        const quote = path[i++];
        let key = "";
        while (i < path.length && path[i] !== quote) {
          if (path[i] === "\\" && i + 1 < path.length) {
            i++;
          }
          key += path[i++];
        }
        if (i >= path.length || path[i] !== quote) return null;
        i++; // closing quote
        if (path[i] !== "]") return null;
        i++; // closing ]
        segments.push({ kind: "prop", key });
      } else {
        const start = i;
        while (i < path.length && /[0-9]/.test(path[i])) i++;
        if (i === start || path[i] !== "]") return null;
        const idx = Number.parseInt(path.slice(start, i), 10);
        i++; // closing ]
        segments.push({ kind: "index", key: idx });
      }
    } else {
      return null;
    }
  }
  return segments;
}

export function resolveJsonPath(
  root: unknown,
  segments: ParsedPathSegment[]
): { found: boolean; value: unknown } {
  let cur: unknown = root;
  for (const seg of segments) {
    if (cur === null || cur === undefined || typeof cur !== "object") {
      return { found: false, value: undefined };
    }
    if (seg.kind === "index") {
      const idx = seg.key as number;
      if (!Array.isArray(cur) || idx < 0 || idx >= cur.length) {
        return { found: false, value: undefined };
      }
      cur = cur[idx];
    } else {
      if (Array.isArray(cur)) {
        return { found: false, value: undefined };
      }
      const obj = cur as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(obj, seg.key as string)) {
        return { found: false, value: undefined };
      }
      cur = obj[seg.key as string];
    }
  }
  return { found: true, value: cur };
}

/**
 * Find exact character offsets for a JSONPath target inside pretty-printed JSON.
 * Uses a tiny recursive formatter that tracks offsets deterministically so UI
 * highlighting matches `prettyText` byte-for-byte.
 */
export function formatJsonWithTargetSpan(
  root: unknown,
  targetSegments?: ParsedPathSegment[]
): { prettyText: string; span?: { startOffset: number; endOffset: number } } {
  let out = "";
  let span: { startOffset: number; endOffset: number } | undefined;

  const isTarget = (curPath: ParsedPathSegment[]): boolean => {
    if (!targetSegments || curPath.length !== targetSegments.length) return false;
    for (let i = 0; i < curPath.length; i++) {
      if (
        curPath[i].kind !== targetSegments[i].kind ||
        curPath[i].key !== targetSegments[i].key
      ) {
        return false;
      }
    }
    return true;
  };

  const emit = (val: unknown, depth: number, curPath: ParsedPathSegment[]): void => {
    const start = out.length;
    const indent = "  ".repeat(depth);
    const childIndent = "  ".repeat(depth + 1);

    if (val === null || typeof val !== "object") {
      out += JSON.stringify(val);
    } else if (Array.isArray(val)) {
      if (val.length === 0) {
        out += "[]";
      } else {
        out += "[\n";
        for (let i = 0; i < val.length; i++) {
          out += childIndent;
          emit(val[i], depth + 1, [...curPath, { kind: "index", key: i }]);
          if (i + 1 < val.length) out += ",";
          out += "\n";
        }
        out += `${indent}]`;
      }
    } else {
      const entries = Object.entries(val as Record<string, unknown>);
      if (entries.length === 0) {
        out += "{}";
      } else {
        out += "{\n";
        for (let i = 0; i < entries.length; i++) {
          const [k, v] = entries[i];
          out += `${childIndent}${JSON.stringify(k)}: `;
          emit(v, depth + 1, [...curPath, { kind: "prop", key: k }]);
          if (i + 1 < entries.length) out += ",";
          out += "\n";
        }
        out += `${indent}}`;
      }
    }

    if (isTarget(curPath)) {
      span = { startOffset: start, endOffset: out.length };
    }
  };

  emit(root, 0, []);
  return { prettyText: out, span };
}

/**
 * Prepare canonical `prettyText` + JSON flag when recording evidence so exact
 * anchor offsets align with what the Evidence Inspector displays.
 */
export function prepareEvidenceDisplay(contentText: string): {
  isJson: boolean;
  prettyText: string;
  parsed?: unknown;
} {
  const trimmed = contentText.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      const { prettyText } = formatJsonWithTargetSpan(parsed);
      return { isJson: true, prettyText, parsed };
    } catch {
      // fall through as plain text
    }
  }
  return { isJson: false, prettyText: contentText };
}

/**
 * Exact substring search (verbatim first, then case-insensitive whitespace-collapsed
 * mapped back to exact offsets in `haystack`).
 */
function findExactSpan(
  haystack: string,
  needle: string
): { startOffset: number; endOffset: number; matchedText: string } | null {
  const cleaned = needle.trim();
  if (cleaned.length === 0) return null;
  if (cleaned.length < 3 && haystack.trim() !== cleaned) return null;

  // 1. Exact verbatim match
  const exactIdx = haystack.indexOf(cleaned);
  if (exactIdx !== -1) {
    return {
      startOffset: exactIdx,
      endOffset: exactIdx + cleaned.length,
      matchedText: haystack.slice(exactIdx, exactIdx + cleaned.length),
    };
  }

  // 2. Case-insensitive exact match
  const lowerHay = haystack.toLowerCase();
  const lowerNeedle = cleaned.toLowerCase();
  const ciIdx = lowerHay.indexOf(lowerNeedle);
  if (ciIdx !== -1) {
    return {
      startOffset: ciIdx,
      endOffset: ciIdx + cleaned.length,
      matchedText: haystack.slice(ciIdx, ciIdx + cleaned.length),
    };
  }

  // 3. Whitespace-collapsed exact match (preserving exact original offsets)
  let normHay = "";
  const indexMap: number[] = [];
  let inWs = false;
  for (let i = 0; i < haystack.length; i++) {
    const ch = haystack[i];
    if (/\s/.test(ch)) {
      if (!inWs && normHay.length > 0) {
        normHay += " ";
        indexMap.push(i);
        inWs = true;
      }
    } else {
      normHay += ch.toLowerCase();
      indexMap.push(i);
      inWs = false;
    }
  }
  const normNeedle = cleaned.replace(/\s+/g, " ").toLowerCase();
  const normIdx = normHay.indexOf(normNeedle);
  if (normIdx !== -1 && normNeedle.length > 0) {
    const startOffset = indexMap[normIdx];
    const lastCharOrigIdx = indexMap[normIdx + normNeedle.length - 1];
    const endOffset = lastCharOrigIdx + 1;
    return {
      startOffset,
      endOffset,
      matchedText: haystack.slice(startOffset, endOffset),
    };
  }

  return null;
}

/**
 * Deterministic exact anchor verifier producing an AnchorWitness whose
 * `verified` boolean feeds directly into the LemmaScript-verified core.
 */
export function verifyAnchor(
  contentText: string,
  prettyText: string,
  anchor: AnchorSpec
): AnchorWitness {
  if (!contentText || contentText.trim().length === 0) {
    return { verified: false, reason: "Evidence content is empty" };
  }

  if (anchor.type === "whole") {
    return {
      verified: true,
      startOffset: 0,
      endOffset: prettyText.length,
      matchedText: prettyText.slice(0, 200),
    };
  }

  if (anchor.type === "span") {
    const hit =
      findExactSpan(prettyText, anchor.quote) ||
      findExactSpan(contentText, anchor.quote);
    if (!hit) {
      return {
        verified: false,
        reason: "Exact quote span not found in evidence content",
      };
    }
    return {
      verified: true,
      startOffset: hit.startOffset,
      endOffset: hit.endOffset,
      matchedText: hit.matchedText,
    };
  }

  // anchor.type === "jsonpath"
  const segments = parseJsonPath(anchor.path);
  if (!segments) {
    return {
      verified: false,
      reason: `Invalid JSONPath syntax: "${anchor.path}"`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(contentText.trim());
  } catch {
    return {
      verified: false,
      reason: "Evidence content is not valid JSON for jsonpath anchor",
    };
  }

  const resolved = resolveJsonPath(parsed, segments);
  if (!resolved.found) {
    return {
      verified: false,
      reason: `JSONPath "${anchor.path}" not found in evidence payload`,
    };
  }

  const serializedVal =
    typeof resolved.value === "string"
      ? resolved.value
      : JSON.stringify(resolved.value);

  if (anchor.expected !== undefined) {
    const normActual = serializedVal.trim();
    const normExpected = anchor.expected.trim();
    if (normActual !== normExpected) {
      return {
        verified: false,
        reason: `JSONPath "${anchor.path}" value mismatch: expected "${normExpected}", got "${normActual}"`,
        resolvedPath: anchor.path,
      };
    }
  }

  const { span } = formatJsonWithTargetSpan(parsed, segments);
  return {
    verified: true,
    resolvedPath: anchor.path,
    startOffset: span?.startOffset,
    endOffset: span?.endOffset,
    matchedText: serializedVal,
  };
}

export function hasSourceLocator(
  sourceIds?: string[],
  matchedText?: string,
  statement?: string
): boolean {
  if (sourceIds && sourceIds.some(id => id.trim().length > 0)) return true;
  const combined = `${matchedText || ""} ${statement || ""}`;
  return /(?:PMID|DOI|NCT\d{5,}|https?:\/\/|et al\.)/i.test(combined);
}
