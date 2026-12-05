const CORRUPTED_OBJECT_STRING_RE =
  /^(?:\[object [A-Za-z]+\])(?:,\s*\[object [A-Za-z]+\])*$/;

/**
 * Detects legacy `defaultValue` strings corrupted by `String(obj)` /
 * `String(arrayOfObjects)` (e.g. `"[object Object],[object Object]"`).
 */
export function isCorruptedObjectDefault(value: unknown): boolean {
  return typeof value === "string" && CORRUPTED_OBJECT_STRING_RE.test(value.trim());
}

/**
 * Serializes a script parameter value into a `ScriptParamSpec.defaultValue`
 * string without losing structured objects or arrays to `[object Object]`.
 */
export function serializeScriptParamDefault(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}
