import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ArtifactRecord } from "../types.js";

const DEFAULT_DOCKER_IMAGE = process.env.CHARMDEC_PYTHON_IMAGE || "my-python-mcp";

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

export interface PythonDeriveResult {
  value: unknown;
  text: string;
  artifacts: ArtifactRecord[];
}

/**
 * Hardened, networkless Docker execution for `ctx.derivePython(label, inputs, code)`.
 *
 * Security properties:
 * - `--network=none`, `--read-only`, `--tmpfs /tmp:rw,noexec,size=64m`
 * - `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--pids-limit=64`
 * - `--memory=256m`, `--cpus=1.0`, `--user 65534:65534`
 * - Inputs mounted read-only at `/app/inputs/inputs.json:ro` (no code string interpolation)
 * - Named container killed explicitly via `docker kill` on timeout
 */
export async function runHardenedPythonDerive(
  inputs: Record<string, unknown>,
  pythonCode: string,
  options?: { timeoutMs?: number; image?: string }
): Promise<PythonDeriveResult> {
  const timeoutMs = options?.timeoutMs ?? 30_000;
  const image = options?.image ?? DEFAULT_DOCKER_IMAGE;
  const containerName = `charmdec-py-${crypto.randomBytes(6).toString("hex")}`;

  const inputsDir = fs.mkdtempSync(path.join(os.tmpdir(), "charmdec-py-in-"));
  const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "charmdec-py-src-"));
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "charmdec-py-out-"));
  // Allow nobody (65534) to write outputs inside outputDir
  fs.chmodSync(outputDir, 0o777);

  const inputsPath = path.join(inputsDir, "inputs.json");
  const userCodePath = path.join(scriptDir, "user_code.py");
  const harnessPath = path.join(scriptDir, "harness.py");

  fs.writeFileSync(inputsPath, JSON.stringify(inputs), "utf-8");
  fs.writeFileSync(userCodePath, pythonCode, "utf-8");
  fs.writeFileSync(
    harnessPath,
    `import json, os, sys

with open("/app/inputs/inputs.json", "r", encoding="utf-8") as _f:
    INPUTS = json.load(_f)

_ns = {"INPUTS": INPUTS, "OUTPUT_DIR": os.environ.get("OUTPUT_DIR", "/app/output")}
for _k, _v in INPUTS.items():
    if isinstance(_k, str) and _k.isidentifier():
        _ns[_k] = _v

with open("/app/script/user_code.py", "r", encoding="utf-8") as _sf:
    _src = _sf.read()

exec(compile(_src, "derivePython.py", "exec"), _ns)

if "RESULT" in _ns:
    with open(os.path.join(_ns["OUTPUT_DIR"], "__result__.json"), "w", encoding="utf-8") as _rf:
        json.dump(_ns["RESULT"], _rf, default=str)
`,
    "utf-8"
  );

  try {
    const { stdout, stderr, exitCode } = await new Promise<{
      stdout: string;
      stderr: string;
      exitCode: number | null;
    }>((resolve, reject) => {
      const args = [
        "run",
        "--rm",
        "--name",
        containerName,
        "--network=none",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=64m",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=64",
        "--memory=256m",
        "--cpus=1.0",
        "--user",
        "65534:65534",
        "-v",
        `${inputsDir}:/app/inputs:ro`,
        "-v",
        `${scriptDir}:/app/script:ro`,
        "-v",
        `${outputDir}:/app/output:rw`,
        "-e",
        "OUTPUT_DIR=/app/output",
        "-e",
        "HOME=/tmp",
        "-e",
        "MPLCONFIGDIR=/tmp/mpl",
        "-e",
        "MPLBACKEND=Agg",
        "-e",
        "PYTHONUNBUFFERED=1",
        "-e",
        "PYTHONIOENCODING=utf-8",
        image,
        "python",
        "/app/script/harness.py",
      ];

      const proc = spawn("docker", args);
      let stdout = "";
      let stderr = "";
      let timedOut = false;

      proc.stdout.on("data", (d: Buffer) => {
        stdout += d.toString();
      });
      proc.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });

      const timer = setTimeout(() => {
        timedOut = true;
        spawn("docker", ["kill", containerName]).unref();
        proc.kill("SIGKILL");
        reject(new Error(`derivePython timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      proc.on("error", err => {
        clearTimeout(timer);
        reject(new Error(`Failed to invoke docker for derivePython: ${err.message}`));
      });

      proc.on("close", code => {
        clearTimeout(timer);
        if (!timedOut) {
          resolve({ stdout, stderr, exitCode: code });
        }
      });
    });

    if (exitCode !== 0) {
      throw new Error(
        `derivePython exited with code ${exitCode}: ${stderr.trim() || stdout.trim()}`
      );
    }

    const resultJsonPath = path.join(outputDir, "__result__.json");
    let value: unknown;
    let text: string;
    if (fs.existsSync(resultJsonPath)) {
      const rawJson = fs.readFileSync(resultJsonPath, "utf-8");
      value = JSON.parse(rawJson);
      text = rawJson;
    } else {
      const trimmed = stdout.trim();
      try {
        value = JSON.parse(trimmed);
        text = trimmed;
      } catch {
        value = trimmed;
        text = trimmed;
      }
    }

    const artifacts: ArtifactRecord[] = [];
    for (const entry of fs.readdirSync(outputDir)) {
      if (entry === "__result__.json") continue;
      const ext = path.extname(entry).toLowerCase();
      const mime = IMAGE_MIME[ext];
      if (!mime) continue;
      const full = path.join(outputDir, entry);
      if (!fs.statSync(full).isFile()) continue;
      const b64 = fs.readFileSync(full).toString("base64");
      artifacts.push({
        id: crypto.randomUUID(),
        type: "image",
        title: entry,
        content: `data:${mime};base64,${b64}`,
      });
    }

    return { value, text, artifacts };
  } finally {
    try { fs.rmSync(inputsDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(scriptDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(outputDir, { recursive: true, force: true }); } catch {}
  }
}
