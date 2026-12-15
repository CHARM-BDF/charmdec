import crypto from "node:crypto";
import type {
  ChatMessage,
  LLMProvider,
  ToolCall,
  ToolDefinition,
} from "../llm/types.js";
import { scrubKeys } from "../llm/index.js";
import type { SqliteLedgerStore } from "../store/sqlite-store.js";
import { hasSourceLocator, verifyAnchor } from "../anchors/verify.js";
import {
  executeEpistemicScript,
  isEmptyToolOutput,
  type ToolExecutor,
} from "../runner/quickjs-runner.js";
import { serializeScriptParamDefault } from "../runner/param-utils.js";
import { summarizeLedger } from "../../../core/src/ops.js";
import type {
  AnchorSpec,
  AttackKind,
  ClaimKind,
  EvidenceStatus,
  MessageToolCallRecord,
  OptId,
  SSEEvent,
} from "../types.js";

const BUILTIN_TOOLS: ToolDefinition[] = [
  {
    name: "submit_claims",
    description:
      "Submit structured epistemic claims anchored to workspace evidence (E1, E2, ...) and/or earlier claims (C1, C2, ...). Returns mechanical verification statuses immediately; in Assisted mode you may supersede failed claims with exact anchors.",
    inputSchema: {
      type: "object",
      properties: {
        claims: {
          type: "array",
          items: {
            type: "object",
            properties: {
              localId: {
                type: "string",
                description:
                  "Optional temporary ID (e.g. 'tmp1') so later claims in the same batch can reference it in `premises`.",
              },
              kind: {
                type: "string",
                enum: ["observed", "declared", "derived", "marked"],
              },
              statement: { type: "string" },
              evidenceId: {
                type: "string",
                description:
                  "Evidence label like 'E1' (or 0-based index). Required for observed/declared and tool-computed derived claims.",
              },
              anchor: {
                type: "object",
                description:
                  "Exact anchor into the evidence payload: { type: 'span', quote } | { type: 'jsonpath', path, expected? } | { type: 'whole' }",
                properties: {
                  type: { type: "string", enum: ["span", "jsonpath", "whole"] },
                  quote: { type: "string" },
                  path: { type: "string" },
                  expected: { type: "string" },
                },
                required: ["type"],
              },
              premises: {
                type: "array",
                items: { type: "string" },
                description:
                  "Prior claim labels (e.g. ['C1', 'C2']) or batch localIds (conjunctive: all required). Required for 'marked' claims unless premiseGroups is given.",
              },
              premiseGroups: {
                type: "array",
                items: { type: "array", items: { type: "string" } },
                description:
                  "Optional disjunctive normal form (DNF) support groups: [['C1'], ['C2']] means C1 ∨ C2; [['C1', 'C3'], ['C2', 'C3']] means (C1 ∨ C2) ∧ C3.",
              },
              reasoning: { type: "string" },
              sourceIds: {
                type: "array",
                items: { type: "string" },
                description: "PMIDs, DOIs, NCT IDs, or URLs (for declared claims).",
              },
              supersedes: {
                type: "string",
                description:
                  "Prior claim label (e.g. 'C2') that this claim repairs/supersedes.",
              },
            },
            required: ["kind", "statement"],
          },
        },
      },
      required: ["claims"],
    },
  },
  {
    name: "run_script",
    description:
      "Execute a sandboxed TypeScript Epistemic Code-Mode script with `async function run(ctx, params)`. Use `ctx.observe(tool, args)`, `ctx.declare(tool, args)`, `ctx.derive(label, inputs, fn)`, `ctx.derivePython(label, inputs, code)`, and `ctx.claim(spec)` to batch parallel queries and filter large payloads without context bloat.",
    inputSchema: {
      type: "object",
      properties: {
        sourceTs: {
          type: "string",
          description: "TypeScript source defining `export async function run(ctx, params)`",
        },
        params: {
          type: "object",
          description: "Optional JSON parameters passed to `run(ctx, params)`",
        },
        saveAs: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
          },
        },
      },
      required: ["sourceTs"],
    },
  },
  {
    name: "assert_attack",
    description:
      "Assert a formal defeasible dialectical attack between two claims in the verified ledger. Use `rebuts` when the attacker directly contradicts the target's conclusion (marks target `contested`), or `undercuts` when the attacker breaks the target's inference link / confounds its generalization / retracts its warrant (marks target `defeated` if all support paths are undercut, automatically reinstating anything the defeated target attacked).",
    inputSchema: {
      type: "object",
      properties: {
        attackerId: {
          type: "string",
          description: "Attacking claim label (e.g. 'C4') or 0-based index.",
        },
        targetClaimId: {
          type: "string",
          description: "Target claim label (e.g. 'C1') or 0-based index.",
        },
        kind: {
          type: "string",
          enum: ["rebuts", "undercuts"],
          description:
            "'rebuts' contests the conclusion; 'undercuts' defeats the inference step (or one disjunctive premiseGroup).",
        },
        targetGroupIdx: {
          type: "number",
          description:
            "Optional 0-based premiseGroup index when undercutting a single disjunctive support path. Omit for whole-claim undercuts or rebuttals.",
        },
        reasoning: {
          type: "string",
          description: "Concise scientific rationale for why this attack holds.",
        },
      },
      required: ["attackerId", "targetClaimId", "kind"],
    },
  },
  {
    name: "inspect_evidence",
    description:
      "Inspect a stored workspace evidence entry (E1, E2, ...) by JSONPath or character slice across turns without re-running the external MCP tool.",
    inputSchema: {
      type: "object",
      properties: {
        evidenceId: { type: "string", description: "e.g. 'E1'" },
        offset: { type: "number" },
        limit: { type: "number" },
      },
      required: ["evidenceId"],
    },
  },
];

function parseLabelIndex(raw: string | number | undefined, prefix: "E" | "C"): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^\[|\]$/g, "");
  const re = new RegExp(`^${prefix}(\\d+)$`, "i");
  const m = re.exec(trimmed);
  if (m) {
    const oneBased = Number.parseInt(m[1], 10);
    return oneBased >= 1 ? oneBased - 1 : null;
  }
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10);
  }
  return null;
}

interface RawSubmittedClaim {
  localId?: string;
  kind: ClaimKind;
  statement: string;
  evidenceId?: string | number;
  anchor?: AnchorSpec;
  premises?: Array<string | number>;
  premiseGroups?: Array<Array<string | number>>;
  reasoning?: string;
  sourceIds?: string[];
  supersedes?: string | number;
}

/**
 * Topologically order a non-cyclic batch of submitted claims by their localId
 * dependencies so valid out-of-order batches succeed cleanly; any cyclic subset
 * is appended in original order so the verified core rejects the cycle.
 */
function topoOrderBatch(items: RawSubmittedClaim[]): RawSubmittedClaim[] {
  const localIndex = new Map<string, number>();
  items.forEach((item, idx) => {
    if (item.localId) localIndex.set(item.localId, idx);
  });

  const indeg = new Array<number>(items.length).fill(0);
  const adj: number[][] = Array.from({ length: items.length }, () => []);

  items.forEach((item, idx) => {
    const allRefs: Array<string | number> = [
      ...(item.premises || []),
      ...((item.premiseGroups || []).flat()),
    ];
    for (const p of allRefs) {
      if (typeof p === "string" && localIndex.has(p)) {
        const depIdx = localIndex.get(p)!;
        if (depIdx !== idx) {
          adj[depIdx].push(idx);
          indeg[idx]++;
        }
      }
    }
  });

  const queue: number[] = [];
  for (let i = 0; i < items.length; i++) {
    if (indeg[i] === 0) queue.push(i);
  }

  const ordered: number[] = [];
  const visited = new Set<number>();
  while (queue.length > 0) {
    const u = queue.shift()!;
    ordered.push(u);
    visited.add(u);
    for (const v of adj[u]) {
      indeg[v]--;
      if (indeg[v] === 0) queue.push(v);
    }
  }
  // Append any remaining (cyclic) items so the verified core rejects them cleanly
  for (let i = 0; i < items.length; i++) {
    if (!visited.has(i)) ordered.push(i);
  }

  return ordered.map(i => items[i]);
}

function buildSystemPrompt(store: SqliteLedgerStore, workspaceId: string): string {
  const snap = store.getWorkspaceSnapshot(workspaceId);
  const evLines =
    snap && snap.evidence.length > 0
      ? snap.evidence
          .map(
            e =>
              `- ${e.label} (${e.toolClass}, status=${e.status}, tool=${e.meta.toolName}${
                e.derivedFrom.length > 0
                  ? `, derivedFrom=[${e.derivedFrom.map(d => `E${d + 1}`).join(",")}]`
                  : ""
              })`
          )
          .join("\n")
      : "(none yet)";

  const clLines =
    snap && snap.claims.length > 0
      ? snap.claims
          .filter(c => c.status !== "superseded")
          .slice(-25)
          .map(
            c =>
              `- ${c.label} [${c.effectiveKind} · ${c.status}]: ${c.meta.statement}`
          )
          .join("\n")
      : "(none yet)";

  const atkLines =
    snap && (snap.attacks || []).some(a => !a.retracted)
      ? snap.attacks
          .filter(a => !a.retracted)
          .slice(-20)
          .map(a => {
            const grp =
              a.targetGroupIdx.tag === "present"
                ? `[group ${a.targetGroupIdx.id}]`
                : "";
            return `- ${a.label}: C${a.attackerId + 1} ${a.kind} C${a.targetClaimId + 1}${grp} (${a.active ? "active" : "inactive/defeated"})${a.meta.reasoning ? ` — ${a.meta.reasoning}` : ""}`;
          })
          .join("\n")
      : "(none yet)";

  return `You are CharmDec, an evidence-first biomedical and scientific research assistant.

WORKSPACE EPISTEMIC LEDGER (PERSISTENT ACROSS TURNS):
Evidence entries:
${evLines}

Active claims:
${clLines}

Active dialectical attacks:
${atkLines}

MANDATORY EPISTEMIC WORKFLOW:
1. Gather evidence using MCP tools (batch independent calls in parallel) OR call \`run_script\` to run a sandboxed TypeScript Epistemic Code-Mode script (\`ctx.observe\`, \`ctx.declare\`, \`ctx.derive\`, \`ctx.derivePython\`, \`ctx.claim\`) when filtering/joining large payloads or running Python stats.
2. Every tool call is recorded in the server's verified Ledger as \`E1, E2, ...\`. If a tool returns \`[NO DATA]\` or an error, NEVER fabricate results.
3. Before finishing your answer, call \`submit_claims\` to register every substantive factual claim or inference with its exact epistemic kind and anchor:
   - \`observed\`: direct database/API tool fact (requires \`evidenceId\` + exact \`anchor\`: \`{type:"jsonpath", path, expected}\` or verbatim \`{type:"span", quote}\`).
   - \`declared\`: literature/paper claim (requires \`evidenceId\` + exact \`anchor\` + \`sourceIds\` like PMID/DOI/NCT).
   - \`derived\`: computed via \`ctx.derive\` / \`ctx.derivePython\` / compute tool (requires \`evidenceId\` + \`anchor\`, plus \`premises\` if resting on earlier claims).
   - \`marked\`: your own synthesis, estimate, or clinical recommendation (requires non-empty \`premises\` referencing \`C1, C2, ...\` + \`reasoning\`; never self-certifies).
4. When you uncover conflicting trials, confounders, broken surrogate bridges, retracted papers, or safety exclusions, register explicit dialectical edges with \`assert_attack\` rather than leaving contradictions buried in prose:
   - Use \`kind: "rebuts"\` when counter-evidence contradicts a claim's conclusion (marks target \`contested\` and caps downstream derived claims at \`inferred\`).
   - Use \`kind: "undercuts"\` when evidence invalidates the inference link, confounds a generalization, or retracts a paper's warrant (marks target \`defeated\` and automatically reinstates anything the defeated target was attacking).
5. In your final prose response, cite the server-assigned claim labels inline like \`[C1]\`, \`[C2, C3]\`. Do NOT emit raw \`<provenance>\` XML blocks.
6. You may cite evidence (\`E1, ...\`), claims (\`C1, ...\`), and attacks (\`A1, ...\`) from earlier turns in this workspace.`;
}

interface ToolHandlerResult {
  tc: ToolCall;
  llmText: string;
  displayResult: string;
  evidenceId?: number;
  scriptRunId?: string;
  isError: boolean;
  durationMs: number;
  emittedEvents: SSEEvent[];
}

export interface RunTurnOptions {
  workspaceId: string;
  userMessage: string;
  provider: LLMProvider;
  model?: string;
  mcpTools: ToolDefinition[];
  maxIterations?: number;
}

export class ChatOrchestrator {
  private store: SqliteLedgerStore;
  private toolExecutor: ToolExecutor;

  constructor(store: SqliteLedgerStore, toolExecutor: ToolExecutor) {
    this.store = store;
    this.toolExecutor = toolExecutor;
  }

  async *runTurn(options: RunTurnOptions): AsyncGenerator<SSEEvent> {
    const { workspaceId, userMessage, provider, model, mcpTools } = options;
    const workspace = this.store.getWorkspace(workspaceId);
    if (!workspace) {
      yield { event: "error", data: { error: `Workspace not found: ${workspaceId}` } };
      return;
    }

    const turnId = crypto.randomUUID();
    const maxIterations = options.maxIterations ?? 16;

    // Persist user message immediately on the server
    this.store.appendMessage({
      workspaceId,
      turnId,
      role: "user",
      content: userMessage,
    });

    // Rebuild conversation messages from SQLite (clean user/assistant alternation)
    const priorMessages = this.store.getMessages(workspaceId);
    const allMessages: ChatMessage[] = [
      { role: "system", content: buildSystemPrompt(this.store, workspaceId) },
      ...priorMessages.map(m => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      })),
    ];

    const allTools: ToolDefinition[] = [...BUILTIN_TOOLS, ...mcpTools];
    const recordedToolCalls: MessageToolCallRecord[] = [];
    const turnClaimIds: number[] = [];
    let lastScriptRunId: string | undefined;
    let repairCount = 0;

    let iteration = 0;
    let finalAssistantText = "";

    while (iteration < maxIterations) {
      iteration++;
      let turnText = "";
      const pendingCalls: ToolCall[] = [];
      let rawContent: unknown[] | undefined;

      for await (const ev of provider.stream(allMessages, allTools, { model })) {
        if (ev.type === "delta" && ev.content) {
          turnText += ev.content;
          yield { event: "delta", data: { content: ev.content } };
        } else if (ev.type === "tool_call" && ev.toolCall) {
          pendingCalls.push(ev.toolCall);
          yield {
            event: "tool_call",
            data: {
              id: ev.toolCall.id,
              name: ev.toolCall.name,
              arguments: ev.toolCall.arguments,
            },
          };
        } else if (ev.type === "error") {
          yield {
            event: "error",
            data: { error: scrubKeys(ev.error || "Unknown LLM error") },
          };
          return;
        } else if (ev.type === "done") {
          rawContent = ev.rawContent;
        }
      }

      if (pendingCalls.length === 0) {
        finalAssistantText = turnText;
        break;
      }

      allMessages.push({
        role: "assistant",
        content: turnText,
        toolCalls: pendingCalls,
        ...(rawContent ? { rawContent } : {}),
      });

      // Execute tool calls in parallel when independent (MCP tools & inspect_evidence),
      // while keeping stateful ledger submissions (submit_claims, run_script) deterministic.
      const results: ToolHandlerResult[] = await Promise.all(
        pendingCalls.map(async (tc): Promise<ToolHandlerResult> => {
          const started = Date.now();
          if (tc.name === "submit_claims") {
            return this.handleSubmitClaims(
              workspaceId,
              turnId,
              tc,
              workspace.maxRepairRounds,
              () => repairCount,
              () => {
                repairCount++;
              },
              turnClaimIds
            );
          }
          if (tc.name === "run_script") {
            const out = await this.handleRunScript(workspaceId, turnId, tc, turnClaimIds);
            if (out.scriptRunId) lastScriptRunId = out.scriptRunId;
            return out;
          }
          if (tc.name === "assert_attack") {
            return this.handleAssertAttack(workspaceId, tc);
          }
          if (tc.name === "inspect_evidence") {
            return this.handleInspectEvidence(workspaceId, tc);
          }

          // External MCP tool call -> executes in parallel & records directly in verified Ledger!
          const settings = this.store.loadSettings();
          const sepIdx = tc.name.indexOf("__");
          const serverName = sepIdx === -1 ? "" : tc.name.slice(0, sepIdx);
          if (
            settings.blockedTools.includes(tc.name) ||
            (serverName && settings.blockedServers.includes(serverName))
          ) {
            const msg = `Tool "${tc.name}" is blocked in settings.`;
            return {
              tc,
              llmText: msg,
              displayResult: msg,
              isError: true,
              durationMs: Date.now() - started,
              emittedEvents: [] as SSEEvent[],
            };
          }

          const meta = this.toolExecutor.getToolMetadata(tc.name);
          const res = await this.toolExecutor.callTool(tc.name, tc.arguments);
          const evStatus: EvidenceStatus = res.isError
            ? "error"
            : res.isEmpty || isEmptyToolOutput(res.text)
              ? "empty"
              : "valid";

          const recorded = this.store.recordEvidence(workspaceId, {
            toolClass: meta.toolClass,
            status: evStatus,
            derivedFrom: [],
            toolName: tc.name,
            args: tc.arguments,
            contentText: res.text,
            runtime: "mcp",
            artifacts: res.artifacts,
          });
          const label = `E${recorded.evidenceId + 1}`;
          const durationMs = Date.now() - started;

          const llmText =
            evStatus === "error"
              ? `[${label} · TOOL ERROR] ${res.text}`
              : evStatus === "empty"
                ? `[${label} · NO DATA] Tool "${tc.name}" returned no results. Do not fabricate data.`
                : `[${label} · ${meta.toolClass}] ${res.text}`;

          return {
            tc,
            llmText,
            displayResult: res.text,
            evidenceId: recorded.evidenceId,
            isError: evStatus === "error",
            durationMs,
            emittedEvents: [
              {
                event: "evidence" as const,
                data: {
                  evidenceId: recorded.evidenceId,
                  label,
                  toolName: tc.name,
                  toolClass: meta.toolClass,
                  status: evStatus,
                },
              },
            ],
          };
        })
      );

      for (const r of results) {
        recordedToolCalls.push({
          id: r.tc.id,
          name: r.tc.name,
          args: r.tc.arguments,
          result: r.displayResult,
          evidenceId: r.evidenceId,
          isError: r.isError,
          durationMs: r.durationMs,
        });

        yield {
          event: "tool_result",
          data: {
            toolCallId: r.tc.id,
            name: r.tc.name,
            result: r.displayResult,
            ...(r.evidenceId !== undefined ? { evidenceId: r.evidenceId, evidenceLabel: `E${r.evidenceId + 1}` } : {}),
            ...(r.isError ? { isError: true } : {}),
            durationMs: r.durationMs,
          },
        };

        for (const extra of r.emittedEvents) {
          yield extra;
        }

        allMessages.push({
          role: "tool",
          content: r.llmText,
          toolCallId: r.tc.id,
        });
      }

      // Emit fresh verified ledger snapshot summary after each tool round
      const curLedger = this.store.getLedger(workspaceId);
      yield {
        event: "ledger",
        data: {
          evidenceCount: curLedger.evidence.length,
          claimCount: curLedger.claims.length,
          summary: summarizeLedger(curLedger.claims),
        },
      };
    }

    // If tool-calling budget exhausted without final prose, run one tool-less wrap-up synthesis
    if (!finalAssistantText.trim()) {
      allMessages.push({
        role: "user",
        content:
          "Tool budget reached. Synthesize your final grounded answer now citing the registered [C1], [C2], ... claim IDs.",
      });
      for await (const ev of provider.stream(allMessages, undefined, {
        model,
        toolChoice: "none",
      })) {
        if (ev.type === "delta" && ev.content) {
          finalAssistantText += ev.content;
          yield { event: "delta", data: { content: ev.content } };
        }
      }
    }

    // Persist authoritative assistant message to SQLite
    const savedMsg = this.store.appendMessage({
      workspaceId,
      turnId,
      role: "assistant",
      content: finalAssistantText,
      ...(recordedToolCalls.length > 0 ? { toolCalls: recordedToolCalls } : {}),
      ...(turnClaimIds.length > 0 ? { claimIds: turnClaimIds } : {}),
      ...(lastScriptRunId ? { scriptRunId: lastScriptRunId } : {}),
    });

    const snapshot = this.store.getWorkspaceSnapshot(workspaceId);
    yield {
      event: "done",
      data: {
        message: savedMsg,
        summary: snapshot?.summary,
        ledger: snapshot?.ledger,
      },
    };
  }

  private handleSubmitClaims(
    workspaceId: string,
    turnId: string,
    tc: ToolCall,
    maxRepairRounds: number,
    getRepairCount: () => number,
    incRepairCount: () => void,
    turnClaimIds: number[]
  ) {
    const started = Date.now();
    const rawList = Array.isArray(tc.arguments.claims)
      ? (tc.arguments.claims as RawSubmittedClaim[])
      : [];

    const ordered = topoOrderBatch(rawList);
    const localIdToAssigned = new Map<string, number>();
    const results: Array<{
      label: string;
      claimId: number;
      claimedKind: ClaimKind;
      effectiveKind: ClaimKind;
      status: string;
      anchorReason?: string;
      reclassified?: boolean;
    }> = [];

    let hasSupersede = false;
    for (const item of ordered) {
      if (
        item.supersedes !== undefined &&
        item.supersedes !== null &&
        String(item.supersedes).trim() !== ""
      ) {
        hasSupersede = true;
      }
    }

    if (hasSupersede && getRepairCount() >= maxRepairRounds) {
      const msg =
        maxRepairRounds === 0
          ? "Repair rejected: workspace is in strict audit mode (maxRepairRounds = 0). Finalize your answer citing the existing claim statuses."
          : `Repair budget exhausted (${maxRepairRounds}/${maxRepairRounds}). Finalize your answer citing the existing claim statuses.`;
      return {
        tc,
        llmText: msg,
        displayResult: msg,
        isError: true,
        durationMs: Date.now() - started,
        emittedEvents: [] as SSEEvent[],
      };
    }

    if (hasSupersede) {
      const currentLedger = this.store.getLedger(workspaceId);
      const supersededInBatch = new Set<number>();
      for (const item of ordered) {
        if (
          item.supersedes === undefined ||
          item.supersedes === null ||
          String(item.supersedes).trim() === ""
        ) {
          continue;
        }
        const oldIdx = parseLabelIndex(item.supersedes, "C");
        let errMsg: string | null = null;
        if (oldIdx === null || oldIdx < 0 || oldIdx >= currentLedger.claims.length) {
          errMsg = `Repair rejected: cannot supersede non-existent claim ${String(item.supersedes)}.`;
        } else if (currentLedger.claims[oldIdx].supersededBy.tag === "present") {
          const replacementLabel = `C${currentLedger.claims[oldIdx].supersededBy.id + 1}`;
          errMsg = `Repair rejected: claim C${oldIdx + 1} was already superseded by ${replacementLabel}; supersede ${replacementLabel} instead.`;
        } else if (supersededInBatch.has(oldIdx)) {
          errMsg = `Repair rejected: claim C${oldIdx + 1} cannot be superseded more than once in the same batch.`;
        }
        if (errMsg) {
          return {
            tc,
            llmText: errMsg,
            displayResult: errMsg,
            isError: true,
            durationMs: Date.now() - started,
            emittedEvents: [] as SSEEvent[],
          };
        }
        supersededInBatch.add(oldIdx!);
      }
    }

    if (hasSupersede) incRepairCount();

    for (const item of ordered) {
      const evIdx = parseLabelIndex(item.evidenceId, "E");
      const evOpt: OptId =
        evIdx !== null ? { tag: "present", id: evIdx } : { tag: "absent" };

      let anchorVerified = false;
      let witness = undefined;
      let matchedText = "";

      if (evOpt.tag === "present") {
        const evMeta = this.store.getEvidenceMeta(workspaceId, evOpt.id);
        if (evMeta) {
          const anchorSpec: AnchorSpec = item.anchor ?? { type: "whole" };
          witness = verifyAnchor(evMeta.contentText, evMeta.prettyText, anchorSpec);
          anchorVerified = witness.verified;
          matchedText = witness.matchedText || "";
        }
      }

      const resolvePremiseRef = (p: string | number): number => {
        if (typeof p === "string" && localIdToAssigned.has(p)) {
          return localIdToAssigned.get(p)!;
        }
        const parsed = parseLabelIndex(p, "C");
        return parsed !== null ? parsed : -1;
      };

      const premises: number[] = (item.premises || []).map(resolvePremiseRef);
      const premiseGroups: number[][] | undefined = Array.isArray(item.premiseGroups)
        ? item.premiseGroups.map(grp =>
            Array.isArray(grp) ? grp.map(resolvePremiseRef) : []
          )
        : undefined;

      const locatorOk = hasSourceLocator(item.sourceIds, matchedText, item.statement);
      const oldIdx = parseLabelIndex(item.supersedes, "C");

      const saved =
        oldIdx !== null
          ? this.store.supersedeClaim(workspaceId, {
              oldClaimId: oldIdx,
              claimedKind: item.kind,
              evidenceId: evOpt,
              anchorVerified,
              hasLocator: locatorOk,
              premises,
              ...(premiseGroups !== undefined ? { premiseGroups } : {}),
              statement: item.statement,
              reasoning: item.reasoning,
              anchor: item.anchor,
              witness,
              sourceIds: item.sourceIds,
              turnId,
            })
          : this.store.assertClaim(workspaceId, {
              claimedKind: item.kind,
              evidenceId: evOpt,
              anchorVerified,
              hasLocator: locatorOk,
              premises,
              ...(premiseGroups !== undefined ? { premiseGroups } : {}),
              statement: item.statement,
              reasoning: item.reasoning,
              anchor: item.anchor,
              witness,
              sourceIds: item.sourceIds,
              turnId,
            });

      if (item.localId) localIdToAssigned.set(item.localId, saved.claimId);
      turnClaimIds.push(saved.claimId);

      const rec = saved.ledger.claims[saved.claimId];
      results.push({
        label: `C${saved.claimId + 1}`,
        claimId: saved.claimId,
        claimedKind: rec.claimedKind,
        effectiveKind: rec.effectiveKind,
        status: rec.status,
        ...(witness && !witness.verified ? { anchorReason: witness.reason } : {}),
        ...(rec.claimedKind !== rec.effectiveKind ? { reclassified: true } : {}),
      });
    }

    const failed = results.filter(
      r => r.status === "unverified" || r.status === "rejected" || r.status === "premise_failed"
    );
    const remainingRepairs = Math.max(0, maxRepairRounds - getRepairCount());
    const guidance =
      failed.length > 0 && remainingRepairs > 0
        ? `\n\n${failed.length} claim(s) failed mechanical verification. You have ${remainingRepairs} repair round(s) remaining: you may call submit_claims with \`supersedes: "<label>"\` and an exact verbatim span or JSONPath anchor (prior attempts stay in the audit trail).`
        : "";

    const responseJson = JSON.stringify({ claims: results, remainingRepairs }, null, 2);
    return {
      tc,
      llmText: responseJson + guidance,
      displayResult: responseJson,
      isError: false,
      durationMs: Date.now() - started,
      emittedEvents: [
        {
          event: "claims" as const,
          data: { claims: results },
        },
      ],
    };
  }

  private async handleRunScript(
    workspaceId: string,
    turnId: string,
    tc: ToolCall,
    turnClaimIds: number[]
  ) {
    const sourceTs = String(tc.arguments.sourceTs || "");
    const params =
      (tc.arguments.params as Record<string, unknown> | undefined) || {};
    const saveAs = tc.arguments.saveAs as
      | { name?: string; description?: string }
      | undefined;

    const execRes = await executeEpistemicScript(this.store, this.toolExecutor, {
      workspaceId,
      sourceTs,
      params,
      turnId,
    });

    let scriptId: string | undefined;
    if (saveAs?.name) {
      const savedScript = this.store.saveScript({
        workspaceId,
        name: saveAs.name,
        description: saveAs.description || "",
        params: Object.keys(params).map(k => ({
          name: k,
          description: k,
          defaultValue: serializeScriptParamDefault(params[k]),
        })),
        sourceTs,
      });
      scriptId = savedScript.id;
    }

    const runRec = this.store.recordScriptRun({
      workspaceId,
      scriptId,
      sourceTs,
      params,
      status: execRes.status,
      outputJson:
        execRes.output !== undefined ? JSON.stringify(execRes.output) : undefined,
      error: execRes.error,
      evidenceIds: execRes.evidenceIds,
      claimIds: execRes.claimIds,
      durationMs: execRes.durationMs,
    });

    for (const cid of execRes.claimIds) turnClaimIds.push(cid);

    const summaryObj = {
      scriptRunId: runRec.id,
      status: execRes.status,
      evidenceCreated: execRes.evidenceIds.map(id => `E${id + 1}`),
      claimsCreated: execRes.claimIds.map(id => `C${id + 1}`),
      ...(execRes.output !== undefined ? { output: execRes.output } : {}),
      ...(execRes.error ? { error: execRes.error } : {}),
    };
    const serialized = JSON.stringify(summaryObj, null, 2);

    return {
      tc,
      scriptRunId: runRec.id,
      llmText: serialized,
      displayResult: serialized,
      isError: execRes.status === "error",
      durationMs: execRes.durationMs,
      emittedEvents: [
        {
          event: "script_run" as const,
          data: runRec as unknown as Record<string, unknown>,
        },
      ],
    };
  }

  private handleAssertAttack(workspaceId: string, tc: ToolCall) {
    const started = Date.now();
    const attackerId = parseLabelIndex(
      tc.arguments.attackerId as string | number,
      "C"
    );
    const targetClaimId = parseLabelIndex(
      tc.arguments.targetClaimId as string | number,
      "C"
    );
    const kind = tc.arguments.kind as AttackKind;
    const rawGroup = tc.arguments.targetGroupIdx;
    const reasoning =
      typeof tc.arguments.reasoning === "string"
        ? tc.arguments.reasoning.trim()
        : undefined;

    if (
      attackerId === null ||
      targetClaimId === null ||
      attackerId === targetClaimId ||
      (kind !== "rebuts" && kind !== "undercuts")
    ) {
      const msg =
        "Invalid assert_attack arguments: provide distinct attackerId & targetClaimId (e.g. 'C4', 'C1') and kind ('rebuts' | 'undercuts').";
      return {
        tc,
        llmText: msg,
        displayResult: msg,
        isError: true,
        durationMs: Date.now() - started,
        emittedEvents: [] as SSEEvent[],
      };
    }

    const targetGroupIdx: number | null =
      kind === "undercuts" &&
      typeof rawGroup === "number" &&
      Number.isInteger(rawGroup) &&
      rawGroup >= 0
        ? rawGroup
        : null;

    const { attackId, ledger } = this.store.assertAttack(workspaceId, {
      attackerId,
      targetClaimId,
      targetGroupIdx,
      kind,
      reasoning,
    });
    const summary = summarizeLedger(ledger.claims);
    const targetStatus = ledger.claims[targetClaimId]?.status ?? "unknown";
    const serialized = JSON.stringify(
      {
        attack: {
          label: `A${attackId + 1}`,
          attackId,
          attacker: `C${attackerId + 1}`,
          target: `C${targetClaimId + 1}`,
          targetGroupIdx,
          kind,
        },
        targetStatus,
        summary,
      },
      null,
      2
    );

    return {
      tc,
      llmText: serialized,
      displayResult: serialized,
      isError: false,
      durationMs: Date.now() - started,
      emittedEvents: [
        {
          event: "claims" as const,
          data: {
            attackId,
            label: `A${attackId + 1}`,
            kind,
            targetStatus,
          },
        },
      ],
    };
  }

  private handleInspectEvidence(workspaceId: string, tc: ToolCall) {
    const started = Date.now();
    const idx = parseLabelIndex(tc.arguments.evidenceId as string | number, "E");
    if (idx === null) {
      const msg = `Invalid evidenceId: ${String(tc.arguments.evidenceId)}`;
      return {
        tc,
        llmText: msg,
        displayResult: msg,
        isError: true,
        durationMs: Date.now() - started,
        emittedEvents: [] as SSEEvent[],
      };
    }
    const meta = this.store.getEvidenceMeta(workspaceId, idx);
    if (!meta) {
      const msg = `Evidence E${idx + 1} not found in workspace`;
      return {
        tc,
        llmText: msg,
        displayResult: msg,
        isError: true,
        durationMs: Date.now() - started,
        emittedEvents: [] as SSEEvent[],
      };
    }
    const offset = Math.max(0, Number(tc.arguments.offset || 0));
    const limit = Math.min(20_000, Math.max(100, Number(tc.arguments.limit || 4000)));
    const slice = meta.prettyText.slice(offset, offset + limit);
    const header = `[E${idx + 1} · ${meta.toolName} · chars ${offset}..${offset + slice.length} of ${meta.prettyText.length}]\n`;
    return {
      tc,
      llmText: header + slice,
      displayResult: header + slice,
      isError: false,
      durationMs: Date.now() - started,
      emittedEvents: [] as SSEEvent[],
    };
  }
}
