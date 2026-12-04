import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface QuintMBTDriver<TState> {
  step(action: string, picks: Record<string, unknown>): void | Promise<void>;
  getState(): TState | Promise<TState>;
}

export interface QuintMBTOptions<TState> {
  spec: string;
  nTraces?: number;
  maxSteps?: number;
  seed?: string;
  invariant?: string;
  backend?: string;
  decode?: Record<string, unknown>;
  requiredActions?: string[];
  createDriver: () => QuintMBTDriver<TState>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  extractSpecState: (decoded: any) => TState;
}

export interface QuintMBTReport {
  tracesReplayed: number;
  totalSteps: number;
}

function resolveLsqConnectPath(): string {
  const candidates = [
    process.env.LEMMASCRIPT_QUINT_ROOT,
    path.resolve(REPO_ROOT, ".tooling/lemmascript-quint"),
    path.resolve(REPO_ROOT, "../lemmascript-quint"),
  ].filter((d): d is string => Boolean(d));

  for (const dir of candidates) {
    const built = path.resolve(dir, "dist/connect.js");
    if (existsSync(built)) return built;
    const src = path.resolve(dir, "src/connect.ts");
    if (existsSync(src)) return src;
  }

  throw new Error(
    "lemmascript-quint connect module not found. Checkout ../lemmascript-quint or set LEMMASCRIPT_QUINT_ROOT."
  );
}

export async function runQuintMBT<TState>(
  options: QuintMBTOptions<TState>
): Promise<QuintMBTReport> {
  const modPath = resolveLsqConnectPath();
  const mod = (await import(pathToFileURL(modPath).href)) as {
    runQuintMBT: <S>(opts: QuintMBTOptions<S>) => Promise<QuintMBTReport>;
  };
  return mod.runQuintMBT(options);
}
