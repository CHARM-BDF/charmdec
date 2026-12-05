import type { ScriptParamSpec, ScriptRunRecord } from "../types.ts";

const CORRUPTED_OBJECT_STRING_RE =
  /^(?:\[object [A-Za-z]+\])(?:,\s*\[object [A-Za-z]+\])*$/;

const OBJECT_LABEL_KEYS = [
  "variant",
  "label",
  "name",
  "hgvsp",
  "hgvs",
  "protein",
  "aaChange",
  "aa_change",
  "protein_change",
  "mutation",
  "drug",
  "compound",
  "gene",
  "symbol",
  "target",
  "rsid",
  "id",
  "title",
  "chemblId",
  "nctId",
  "pmid",
];

export function isCorruptedObjectDefault(value: unknown): boolean {
  return typeof value === "string" && CORRUPTED_OBJECT_STRING_RE.test(value.trim());
}

export function serializeParamDefault(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

export function tryParseStructuredJson(
  raw: string
): { ok: true; value: Record<string, unknown> | unknown[] } | { ok: false } {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return { ok: false };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object") {
      return { ok: true, value: parsed as Record<string, unknown> | unknown[] };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export function resolveParamDefaultValue(
  param: ScriptParamSpec,
  runs: ScriptRunRecord[]
): unknown {
  if (
    param.defaultValue !== undefined &&
    param.defaultValue !== "" &&
    !isCorruptedObjectDefault(param.defaultValue)
  ) {
    const parsed = tryParseStructuredJson(param.defaultValue);
    return parsed.ok ? parsed.value : param.defaultValue;
  }

  for (const r of runs) {
    if (
      r.params &&
      Object.prototype.hasOwnProperty.call(r.params, param.name) &&
      !isCorruptedObjectDefault(r.params[param.name])
    ) {
      return r.params[param.name];
    }
  }

  return isCorruptedObjectDefault(param.defaultValue)
    ? ""
    : (param.defaultValue ?? "");
}

export function formatParamForInput(val: unknown): {
  text: string;
  isStructured: boolean;
} {
  if (val !== null && typeof val === "object") {
    return { text: JSON.stringify(val, null, 2), isStructured: true };
  }
  if (typeof val === "string") {
    const parsed = tryParseStructuredJson(val);
    if (parsed.ok) {
      return { text: JSON.stringify(parsed.value, null, 2), isStructured: true };
    }
    return { text: val, isStructured: false };
  }
  if (val === null || val === undefined) {
    return { text: "", isStructured: false };
  }
  return { text: String(val), isStructured: false };
}

export function parseParamInputValue(
  name: string,
  raw: string,
  expectStructured: boolean
): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (expectStructured) {
    if (!trimmed) {
      return { ok: false, error: `Parameter "${name}" requires valid JSON.` };
    }
    try {
      return { ok: true, value: JSON.parse(trimmed) };
    } catch (err) {
      return {
        ok: false,
        error: `Invalid JSON for "${name}": ${(err as Error).message}`,
      };
    }
  }

  const parsed = tryParseStructuredJson(raw);
  if (parsed.ok) {
    return { ok: true, value: parsed.value };
  }
  return { ok: true, value: raw };
}

export function summarizeObject(obj: Record<string, unknown>): string {
  for (const key of OBJECT_LABEL_KEYS) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (typeof val === "number") return String(val);
  }
  const primitiveEntries = Object.entries(obj).filter(
    ([, val]) =>
      typeof val === "string" ||
      typeof val === "number" ||
      typeof val === "boolean"
  );
  if (primitiveEntries.length > 0) {
    const preview = primitiveEntries
      .slice(0, 2)
      .map(([k, val]) => `${k}=${String(val)}`)
      .join(", ");
    return primitiveEntries.length > 2 ? `{${preview}, …}` : `{${preview}}`;
  }
  const raw = JSON.stringify(obj);
  return raw.length > 48 ? `${raw.slice(0, 45)}…` : raw;
}

export function formatInlineItem(item: unknown): string {
  if (item === null || item === undefined) return "—";
  if (typeof item === "string") return item;
  if (typeof item === "number" || typeof item === "boolean") {
    return String(item);
  }
  if (Array.isArray(item)) return `[${item.length}]`;
  if (typeof item === "object") {
    return summarizeObject(item as Record<string, unknown>);
  }
  return String(item);
}

export function formatCompactValue(v: unknown, maxPreview = 3): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    const shown = v.slice(0, maxPreview).map(formatInlineItem).join(", ");
    return v.length <= maxPreview ? shown : `${shown} +${v.length - maxPreview}`;
  }
  if (typeof v === "object") {
    return summarizeObject(v as Record<string, unknown>);
  }
  return String(v);
}

export function canonicalParamValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v).trim().toLowerCase();
}
