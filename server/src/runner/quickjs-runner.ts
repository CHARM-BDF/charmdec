import ts from "typescript";
import { getQuickJS, type QuickJSWASMModule } from "quickjs-emscripten";
import type { SqliteLedgerStore } from "../store/sqlite-store.js";
import { hasSourceLocator, verifyAnchor } from "../anchors/verify.js";
import { runHardenedPythonDerive, type PythonDeriveResult } from "./python-docker.js";
import type {
  AnchorSpec,
  ArtifactRecord,
  ClaimKind,
  EvidenceStatus,
  ToolClass,
} from "../types.js";

let cachedQuickJS: Promise<QuickJSWASMModule> | null = null;
function loadQuickJS(): Promise<QuickJSWASMModule> {
  if (!cachedQuickJS) {
    cachedQuickJS = getQuickJS();
  }
  return cachedQuickJS;
}

export interface ToolMetadata {
  toolClass: ToolClass;
  effect: "read" | "write";
}

export interface ToolExecutor {
  getToolMetadata(toolName: string): ToolMetadata;
  callTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ text: string; isError: boolean; isEmpty: boolean; artifacts?: ArtifactRecord[] }>;
}

export interface ScriptExecutionOptions {
  workspaceId: string;
  sourceTs: string;
  params?: Record<string, unknown>;
  turnId?: string;
  timeoutMs?: number;
  memoryLimitBytes?: number;
  maxToolCalls?: number;
  pythonExecutor?: (
    inputs: Record<string, unknown>,
    code: string
  ) => Promise<PythonDeriveResult>;
}

export interface ScriptExecutionResult {
  status: "success" | "error";
  output?: unknown;
  error?: string;
  evidenceIds: number[];
  claimIds: number[];
  durationMs: number;
}

export function isEmptyToolOutput(text: string): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (
    trimmed === "" ||
    trimmed === "{}" ||
    trimmed === "[]" ||
    trimmed === "null" ||
    trimmed === "undefined" ||
    trimmed === '{"content":[]}' ||
    trimmed === '{"results":[]}'
  ) {
    return true;
  }
  if (
    trimmed.length < 200 &&
    /^(?:empty result\.?|no items\.?|no\s+(?:results|studies|matches|data|records|entries|interactions|papers|trials|variants|genes|drugs)(?:\s+(?:were\s+)?(?:found|returned))?\.?)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  return false;
}

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return text;
    }
  }
  return text;
}

function transpileTsToJs(sourceTs: string): string {
  // Strip `export ` on top-level `export async function run` / `export function run`
  // so scripts can run cleanly inside a non-module QuickJS script wrapper.
  const normalized = sourceTs.replace(
    /\bexport\s+(default\s+)?(?=(?:async\s+)?function\b|const\b|let\b)/g,
    ""
  );
  const transpiled = ts.transpileModule(normalized, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
      strict: false,
    },
    reportDiagnostics: true,
  });
  const errors = (transpiled.diagnostics || []).filter(
    d => d.category === ts.DiagnosticCategory.Error
  );
  if (errors.length > 0) {
    const msg = errors
      .map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
      .join("; ");
    throw new Error(`TypeScript syntax error: ${msg}`);
  }
  return transpiled.outputText;
}

/**
 * Execute a pure `ctx.derive(label, inputs, fn)` transform inside a BRAND-NEW,
 * capability-free QuickJS-WASM isolate receiving ONLY the declared input values.
 * Zero access to outer closures, `ctx.observe`, `ctx.declare`, or host globals.
 */
async function runPureDeriveIsolate(
  qjs: QuickJSWASMModule,
  fnSource: string,
  inputValues: Record<string, unknown>,
  memoryLimitBytes: number,
  timeoutMs: number
): Promise<{ value: unknown; text: string }> {
  const runtime = qjs.newRuntime();
  runtime.setMemoryLimit(memoryLimitBytes);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();
  try {
    const wrapped = `
      (function() {
        const __inputs = ${JSON.stringify(inputValues)};
        const __fn = (${fnSource});
        if (typeof __fn !== "function") {
          throw new Error("ctx.derive requires a function");
        }
        const __res = __fn(__inputs);
        if (__res && typeof __res.then === "function") {
          throw new Error("ctx.derive function must be synchronous and pure");
        }
        return JSON.stringify(__res === undefined ? null : __res);
      })()
    `;
    const evalRes = vm.evalCode(wrapped, "derive-isolate.js");
    if (evalRes.error) {
      const errObj = vm.dump(evalRes.error);
      evalRes.error.dispose();
      const msg =
        typeof errObj === "object" && errObj !== null && "message" in errObj
          ? String((errObj as { message: unknown }).message)
          : String(errObj);
      throw new Error(`derive isolate error: ${msg}`);
    }
    const rawStr = String(vm.dump(evalRes.value));
    evalRes.value.dispose();
    const parsed = JSON.parse(rawStr);
    return { value: parsed, text: rawStr };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

/**
 * Sandboxed Epistemic Code-Mode Runner powered by QuickJS-WASM.
 *
 * Exposes strictly 5 capability primitives on `ctx`:
 *   - `ctx.observe(tool, args, opts?)`
 *   - `ctx.declare(tool, args, opts?)`
 *   - `ctx.derive(label, inputs, fn)`          (fresh pure QuickJS-WASM isolate)
 *   - `ctx.derivePython(label, inputs, code)`  (hardened networkless Docker)
 *   - `ctx.claim(spec)`                        (exact anchor check + verified Ledger)
 */
export async function executeEpistemicScript(
  store: SqliteLedgerStore,
  toolExecutor: ToolExecutor,
  options: ScriptExecutionOptions
): Promise<ScriptExecutionResult> {
  const startTime = Date.now();
  const timeoutMs = options.timeoutMs ?? 30_000;
  const memoryLimitBytes = options.memoryLimitBytes ?? 64 * 1024 * 1024;
  const maxToolCalls = options.maxToolCalls ?? 30;
  const pythonExec = options.pythonExecutor ?? runHardenedPythonDerive;

  const evidenceIds: number[] = [];
  const claimIds: number[] = [];
  let toolCallCount = 0;

  let jsBody: string;
  try {
    jsBody = transpileTsToJs(options.sourceTs);
  } catch (err) {
    return {
      status: "error",
      error: (err as Error).message,
      evidenceIds,
      claimIds,
      durationMs: Date.now() - startTime,
    };
  }

  const qjs = await loadQuickJS();
  const runtime = qjs.newRuntime();
  runtime.setMemoryLimit(memoryLimitBytes);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();
  const pendingHostPromises: Promise<void>[] = [];

  const helperRecordToolCall = async (
    expectedRole: "observe" | "declare",
    toolName: string,
    args: Record<string, unknown>,
    fromIds: number[]
  ): Promise<{ id: number; kind: "observed" | "declared"; value: unknown }> => {
    toolCallCount++;
    if (toolCallCount > maxToolCalls) {
      throw new Error(`Script exceeded maximum tool call budget (${maxToolCalls})`);
    }
    const meta = toolExecutor.getToolMetadata(toolName);
    if (meta.effect !== "read") {
      throw new Error(
        `Tool "${toolName}" has effect="${meta.effect}" and is blocked from autonomous script execution`
      );
    }
    if (expectedRole === "observe" && meta.toolClass === "compute") {
      throw new Error(
        `Anti-laundering: compute tool "${toolName}" cannot be called via ctx.observe; use ctx.derive or ctx.derivePython`
      );
    }
    if (expectedRole === "observe" && meta.toolClass === "unclassified") {
      throw new Error(
        `Fail-closed: tool "${toolName}" is unclassified and cannot be called via ctx.observe`
      );
    }
    const settings = store.loadSettings();
    const sepIdx = toolName.indexOf("__");
    const serverName = sepIdx === -1 ? "" : toolName.slice(0, sepIdx);
    if (
      settings.blockedTools.includes(toolName) ||
      (serverName && settings.blockedServers.includes(serverName))
    ) {
      throw new Error(`Tool "${toolName}" is blocked in settings.`);
    }

    const res = await toolExecutor.callTool(toolName, args);
    const status: EvidenceStatus = res.isError
      ? "error"
      : res.isEmpty || isEmptyToolOutput(res.text)
        ? "empty"
        : "valid";

    const recorded = store.recordEvidence(options.workspaceId, {
      toolClass: meta.toolClass,
      status,
      derivedFrom: fromIds,
      toolName,
      args,
      contentText: res.text,
      runtime: "mcp",
      artifacts: res.artifacts,
    });
    evidenceIds.push(recorded.evidenceId);

    if (status === "error") {
      throw new Error(`Tool "${toolName}" failed: ${res.text}`);
    }

    return {
      id: recorded.evidenceId,
      kind: meta.toolClass === "literature" ? "declared" : "observed",
      value: status === "empty" ? null : tryParseJson(res.text),
    };
  };

  const loadDeclaredInputValues = (
    inputMap: Record<string, number>
  ): { values: Record<string, unknown>; ids: number[] } => {
    const ledger = store.getLedger(options.workspaceId);
    const values: Record<string, unknown> = {};
    const ids: number[] = [];
    for (const [k, evId] of Object.entries(inputMap)) {
      if (!Number.isInteger(evId) || evId < 0 || evId >= ledger.evidence.length) {
        throw new Error(`Invalid input evidence handle id: ${String(evId)} for "${k}"`);
      }
      const evRecord = ledger.evidence[evId];
      if (evRecord.status !== "valid") {
        throw new Error(
          `Input evidence handle E${evId + 1} has status "${evRecord.status}" and cannot feed a derivation`
        );
      }
      const meta = store.getEvidenceMeta(options.workspaceId, evId);
      if (!meta) {
        throw new Error(`Missing stored payload for evidence E${evId + 1}`);
      }
      values[k] = tryParseJson(meta.contentText);
      ids.push(evId);
    }
    return { values, ids };
  };

  // Register an async host bridge function on globalThis inside QuickJS
  const registerAsyncHostFn = (
    globalName: string,
    handler: (...args: unknown[]) => Promise<unknown>
  ) => {
    const fnHandle = vm.newFunction(globalName, (...vmArgs) => {
      const jsArgs = vmArgs.map(a => vm.dump(a));
      const deferred = vm.newPromise();

      const hostWork = Promise.resolve()
        .then(() => handler(...jsArgs))
        .then(
          result => {
            const strHandle = vm.newString(
              JSON.stringify(result === undefined ? null : result)
            );
            deferred.resolve(strHandle);
            strHandle.dispose();
          },
          err => {
            const errHandle = vm.newError(
              err instanceof Error ? err.message : String(err)
            );
            deferred.reject(errHandle);
            errHandle.dispose();
          }
        )
        .finally(() => {
          deferred.dispose();
        });

      pendingHostPromises.push(hostWork);
      return deferred.handle;
    });
    vm.setProp(vm.global, globalName, fnHandle);
    fnHandle.dispose();
  };

  try {
    registerAsyncHostFn("__host_observe", async (toolName, argsJson, fromIdsJson) => {
      const args = JSON.parse(String(argsJson || "{}"));
      const fromIds = JSON.parse(String(fromIdsJson || "[]")) as number[];
      return helperRecordToolCall("observe", String(toolName), args, fromIds);
    });

    registerAsyncHostFn("__host_declare", async (toolName, argsJson, fromIdsJson) => {
      const args = JSON.parse(String(argsJson || "{}"));
      const fromIds = JSON.parse(String(fromIdsJson || "[]")) as number[];
      return helperRecordToolCall("declare", String(toolName), args, fromIds);
    });

    registerAsyncHostFn("__host_derive", async (label, inputMapJson, fnSource) => {
      const inputMap = JSON.parse(String(inputMapJson || "{}")) as Record<string, number>;
      const { values, ids } = loadDeclaredInputValues(inputMap);
      const remainingMs = Math.max(1000, deadline - Date.now());
      const { value, text } = await runPureDeriveIsolate(
        qjs,
        String(fnSource),
        values,
        memoryLimitBytes,
        remainingMs
      );
      const recorded = store.recordEvidence(options.workspaceId, {
        toolClass: "compute",
        status: isEmptyToolOutput(text) ? "empty" : "valid",
        derivedFrom: ids,
        toolName: `derive:${String(label)}`,
        args: { inputs: inputMap },
        contentText: text,
        codeText: String(fnSource),
        runtime: "quickjs",
      });
      evidenceIds.push(recorded.evidenceId);
      return { id: recorded.evidenceId, kind: "derived", value };
    });

    registerAsyncHostFn("__host_derivePython", async (label, inputMapJson, pythonCode) => {
      const inputMap = JSON.parse(String(inputMapJson || "{}")) as Record<string, number>;
      const { values, ids } = loadDeclaredInputValues(inputMap);
      const pyRes = await pythonExec(values, String(pythonCode));
      const recorded = store.recordEvidence(options.workspaceId, {
        toolClass: "compute",
        status: isEmptyToolOutput(pyRes.text) ? "empty" : "valid",
        derivedFrom: ids,
        toolName: `derivePython:${String(label)}`,
        args: { inputs: inputMap },
        contentText: pyRes.text,
        codeText: String(pythonCode),
        runtime: "python-docker",
        artifacts: pyRes.artifacts,
      });
      evidenceIds.push(recorded.evidenceId);
      return { id: recorded.evidenceId, kind: "derived", value: pyRes.value };
    });

    registerAsyncHostFn("__host_claim", async specJson => {
      const spec = JSON.parse(String(specJson)) as {
        kind: ClaimKind;
        statement: string;
        evidenceId?: number;
        anchor?: AnchorSpec;
        premises?: number[];
        premiseGroups?: number[][];
        reasoning?: string;
        sourceIds?: string[];
      };
      let anchorVerified = false;
      let witness = undefined;
      let evOpt: { tag: "absent" } | { tag: "present"; id: number } = {
        tag: "absent",
      };
      let matchedText = "";

      if (typeof spec.evidenceId === "number") {
        evOpt = { tag: "present", id: spec.evidenceId };
        const evMeta = store.getEvidenceMeta(options.workspaceId, spec.evidenceId);
        if (evMeta) {
          const anchorSpec: AnchorSpec = spec.anchor ?? { type: "whole" };
          witness = verifyAnchor(evMeta.contentText, evMeta.prettyText, anchorSpec);
          anchorVerified = witness.verified;
          matchedText = witness.matchedText || "";
        }
      }

      const locatorOk = hasSourceLocator(spec.sourceIds, matchedText, spec.statement);
      const res = store.assertClaim(options.workspaceId, {
        claimedKind: spec.kind,
        evidenceId: evOpt,
        anchorVerified,
        hasLocator: locatorOk,
        premises: spec.premises ?? [],
        ...(spec.premiseGroups !== undefined
          ? { premiseGroups: spec.premiseGroups }
          : {}),
        statement: spec.statement,
        reasoning: spec.reasoning,
        anchor: spec.anchor,
        witness,
        sourceIds: spec.sourceIds,
        turnId: options.turnId,
      });
      claimIds.push(res.claimId);
      return {
        claimId: res.claimId,
        label: `C${res.claimId + 1}`,
        status: res.ledger.claims[res.claimId].status,
      };
    });

    let settled = false;
    let finalOutput: unknown = undefined;
    let finalError: string | undefined = undefined;

    const doneFn = vm.newFunction("__host_done", (okHandle, payloadHandle) => {
      const ok = Boolean(vm.dump(okHandle));
      const payload = String(vm.dump(payloadHandle));
      settled = true;
      if (ok) {
        try {
          finalOutput = JSON.parse(payload);
        } catch {
          finalOutput = payload;
        }
      } else {
        finalError = payload;
      }
    });
    vm.setProp(vm.global, "__host_done", doneFn);
    doneFn.dispose();

    const harnessCode = `
      const __ctx = Object.freeze({
        async observe(tool, args = {}, opts = {}) {
          const fromIds = (opts.from || []).map(h => typeof h === "number" ? h : h.id);
          const raw = await __host_observe(tool, JSON.stringify(args), JSON.stringify(fromIds));
          return Object.freeze(JSON.parse(raw));
        },
        async declare(tool, args = {}, opts = {}) {
          const fromIds = (opts.from || []).map(h => typeof h === "number" ? h : h.id);
          const raw = await __host_declare(tool, JSON.stringify(args), JSON.stringify(fromIds));
          return Object.freeze(JSON.parse(raw));
        },
        async derive(label, inputs, fn) {
          if (typeof fn !== "function") throw new Error("ctx.derive requires a function");
          const idMap = {};
          for (const [k, h] of Object.entries(inputs || {})) {
            idMap[k] = typeof h === "number" ? h : h.id;
          }
          const raw = await __host_derive(label, JSON.stringify(idMap), fn.toString());
          return Object.freeze(JSON.parse(raw));
        },
        async derivePython(label, inputs, pythonCode) {
          const idMap = {};
          for (const [k, h] of Object.entries(inputs || {})) {
            idMap[k] = typeof h === "number" ? h : h.id;
          }
          const raw = await __host_derivePython(label, JSON.stringify(idMap), String(pythonCode));
          return Object.freeze(JSON.parse(raw));
        },
        async claim(spec) {
          const normalized = {
            ...spec,
            evidenceId: spec.evidence !== undefined
              ? (typeof spec.evidence === "number" ? spec.evidence : spec.evidence.id)
              : spec.evidenceId,
            premises: (spec.premises || []).map(p => typeof p === "number" ? p : p.claimId ?? p.id),
            ...(Array.isArray(spec.premiseGroups)
              ? {
                  premiseGroups: spec.premiseGroups.map(g =>
                    (Array.isArray(g) ? g : []).map(p =>
                      typeof p === "number" ? p : p.claimId ?? p.id
                    )
                  ),
                }
              : {}),
          };
          const raw = await __host_claim(JSON.stringify(normalized));
          return JSON.parse(raw);
        }
      });

      const __params = Object.freeze(${JSON.stringify(options.params ?? {})});

      ${jsBody}

      (async () => {
        if (typeof run !== "function") {
          throw new Error("Script must define async function run(ctx, params)");
        }
        return await run(__ctx, __params);
      })().then(
        res => __host_done(true, JSON.stringify(res === undefined ? null : res)),
        err => __host_done(false, err && err.message ? String(err.message) : String(err))
      );
    `;

    const evalRes = vm.evalCode(harnessCode, "epistemic-script.js");
    if (evalRes.error) {
      const errObj = vm.dump(evalRes.error);
      evalRes.error.dispose();
      const msg =
        typeof errObj === "object" && errObj !== null && "message" in errObj
          ? String((errObj as { message: unknown }).message)
          : String(errObj);
      return {
        status: "error",
        error: msg,
        evidenceIds,
        claimIds,
        durationMs: Date.now() - startTime,
      };
    }
    evalRes.value.dispose();

    // Pump QuickJS jobs + host promises until completion or timeout
    while (!settled) {
      if (Date.now() > deadline) {
        return {
          status: "error",
          error: `Script execution timed out after ${timeoutMs}ms`,
          evidenceIds,
          claimIds,
          durationMs: Date.now() - startTime,
        };
      }

      const jobRes = runtime.executePendingJobs();
      if (jobRes.error) {
        const errObj = vm.dump(jobRes.error);
        jobRes.error.dispose();
        const msg =
          typeof errObj === "object" && errObj !== null && "message" in errObj
            ? String((errObj as { message: unknown }).message)
            : String(errObj);
        return {
          status: "error",
          error: msg,
          evidenceIds,
          claimIds,
          durationMs: Date.now() - startTime,
        };
      }

      if (settled) break;

      if (pendingHostPromises.length > 0) {
        const batch = pendingHostPromises.splice(0, pendingHostPromises.length);
        await Promise.race([
          Promise.allSettled(batch),
          new Promise(r => setTimeout(r, 25)),
        ]);
      } else {
        await new Promise(r => setTimeout(r, 5));
      }
    }

    if (finalError !== undefined) {
      return {
        status: "error",
        error: finalError,
        evidenceIds,
        claimIds,
        durationMs: Date.now() - startTime,
      };
    }

    return {
      status: "success",
      output: finalOutput,
      evidenceIds,
      claimIds,
      durationMs: Date.now() - startTime,
    };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
