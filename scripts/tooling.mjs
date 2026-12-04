import { existsSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function resolveLsRoot() {
  const candidates = [
    process.env.LEMMASCRIPT_ROOT,
    process.env.LEMMASCRIPT,
    resolve(REPO_ROOT, ".tooling/LemmaScript"),
    resolve(REPO_ROOT, "../LemmaScript"),
  ].filter(Boolean);

  for (const dir of candidates) {
    const root = resolve(dir);
    if (existsSync(resolve(root, "tools/dist/lsc.js"))) return root;
  }

  // Fallback to global `lsc` on PATH (e.g. npm global install)
  try {
    const whichCmd = process.platform === "win32" ? "where" : "which";
    const binPath = execFileSync(whichCmd, ["lsc"], { encoding: "utf8" })
      .trim()
      .split(/\r?\n/)[0];
    if (binPath) {
      const real = realpathSync(binPath);
      const pkgRoot = resolve(dirname(real), "../..");
      if (existsSync(resolve(pkgRoot, "tools/dist/lsc.js"))) return pkgRoot;
    }
  } catch {
    // ignore
  }

  throw new Error(
    "LemmaScript not found. Install `lsc`, build ../LemmaScript, or set LEMMASCRIPT_ROOT."
  );
}

export function resolveLscCli() {
  return resolve(resolveLsRoot(), "tools/dist/lsc.js");
}

export function resolveLsqRoot() {
  const candidates = [
    process.env.LEMMASCRIPT_QUINT_ROOT,
    resolve(REPO_ROOT, ".tooling/lemmascript-quint"),
    resolve(REPO_ROOT, "../lemmascript-quint"),
  ].filter(Boolean);

  for (const dir of candidates) {
    const root = resolve(dir);
    if (
      existsSync(resolve(root, "dist/cli.js")) ||
      existsSync(resolve(root, "src/cli.ts"))
    ) {
      return root;
    }
  }

  throw new Error(
    "lemmascript-quint not found. Checkout ../lemmascript-quint or set LEMMASCRIPT_QUINT_ROOT."
  );
}

export function resolveLsqCli() {
  const root = resolveLsqRoot();
  const built = resolve(root, "dist/cli.js");
  if (existsSync(built)) return { runner: process.execPath, args: [built] };
  const src = resolve(root, "src/cli.ts");
  return { runner: "tsx", args: [src] };
}

export async function loadRunQuintMBT() {
  const root = resolveLsqRoot();
  const built = resolve(root, "dist/connect.js");
  const entry = existsSync(built) ? built : resolve(root, "src/connect.ts");
  const mod = await import(pathToFileURL(entry).href);
  return mod.runQuintMBT;
}
