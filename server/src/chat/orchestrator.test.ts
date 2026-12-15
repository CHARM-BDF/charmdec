import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import {
  isErrorToolOutput,
  resolveToolMetadataFromRegistry,
  type McpRegistry,
} from "../mcp/manager.js";
import { isEmptyToolOutput } from "../runner/quickjs-runner.js";
import { ChatOrchestrator } from "./orchestrator.js";
import type { LLMProvider, StreamEvent, ToolCall } from "../llm/types.js";
import type { ToolExecutor } from "../runner/quickjs-runner.js";
import type { SSEEvent } from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function createScriptedProvider(turns: Array<StreamEvent[]>): LLMProvider {
  let idx = 0;
  return {
    async *stream() {
      const events = turns[idx++] || [{ type: "delta", content: "Done." }, { type: "done" }];
      for (const ev of events) yield ev;
    },
  };
}

function createMockExecutor(): ToolExecutor {
  return {
    getToolMetadata(name: string) {
      if (name.startsWith("pubmed__")) return { toolClass: "literature", effect: "read" };
      if (name.startsWith("python__")) return { toolClass: "compute", effect: "read" };
      return { toolClass: "observation", effect: "read" };
    },
    async callTool(name: string) {
      if (name === "variant__lookup") {
        return {
          text: JSON.stringify({
            variant: "NM_000010.7:c.131T>C",
            protein: "p.Leu44Pro",
          }),
          isError: false,
          isEmpty: false,
        };
      }
      if (name === "pubmed__search") {
        return {
          text: "PMID:99887766: p.Leu44Pro reduces binding sites to below 4% of wild-type.",
          isError: false,
          isEmpty: false,
        };
      }
      return { text: "[]", isError: false, isEmpty: true };
    },
  };
}

test("registry.json resolves observation, literature, compute, tooluniverse overrides, and fails closed on unknown servers", () => {
  const regPath = path.join(REPO_ROOT, "mcp-servers/registry.json");
  const registry = JSON.parse(fs.readFileSync(regPath, "utf-8")) as McpRegistry;

  assert.deepEqual(resolveToolMetadataFromRegistry(registry, "medik__get-everything"), {
    toolClass: "observation",
    effect: "read",
  });
  assert.deepEqual(resolveToolMetadataFromRegistry(registry, "pubmed__search"), {
    toolClass: "literature",
    effect: "read",
  });
  assert.deepEqual(resolveToolMetadataFromRegistry(registry, "python__execute_python"), {
    toolClass: "compute",
    effect: "read",
  });
  assert.deepEqual(
    resolveToolMetadataFromRegistry(registry, "tooluniverse__pubmed_search_articles"),
    { toolClass: "literature", effect: "read" }
  );
  assert.deepEqual(
    resolveToolMetadataFromRegistry(registry, "tooluniverse__chembl_get_target"),
    { toolClass: "observation", effect: "read" }
  );
  // Unknown third-party MCP server fails closed to `unclassified`
  assert.deepEqual(resolveToolMetadataFromRegistry(registry, "mystery__fetch"), {
    toolClass: "unclassified",
    effect: "read",
  });
});

test("MCP error and empty output detection catches ToolUniverse markdown errors and empty envelopes", () => {
  assert.equal(isErrorToolOutput("**Error:** CTD API returned non-JSON response"), true);
  assert.equal(isErrorToolOutput("**Status:** error\n**Error:** Timeout"), true);
  assert.equal(
    isErrorToolOutput(
      "- **Title:** Error\n**Error:** Semantic Scholar API error 429\n**Retryable:** True"
    ),
    true
  );
  assert.equal(isErrorToolOutput('{"error":"upstream 502"}'), true);
  assert.equal(isErrorToolOutput("Error: connection refused"), true);
  assert.equal(isErrorToolOutput("Gene TP53 has error-prone repair pathways."), false);

  assert.equal(isEmptyToolOutput("Empty result."), true);
  assert.equal(isEmptyToolOutput("No items."), true);
  assert.equal(isEmptyToolOutput("No results returned."), true);
  assert.equal(isEmptyToolOutput('{"hits":[1]}'), false);
});

test("ChatOrchestrator persists evidence & claims across turns and supports bounded repair without erasing audit trail", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Multi-turn Assisted", { repairMode: "assisted" });
    const orch = new ChatOrchestrator(store, createMockExecutor());

    // Turn 1: Parallel MCP calls -> initial bad anchor -> in-loop bounded repair via supersedes -> final answer
    const turn1Provider = createScriptedProvider([
      // Step 1: parallel calls to variant__lookup and pubmed__search
      [
        {
          type: "tool_call",
          toolCall: { id: "tc1", name: "variant__lookup", arguments: { gene: "AVPR2" } },
        },
        {
          type: "tool_call",
          toolCall: { id: "tc2", name: "pubmed__search", arguments: { q: "p.Leu44Pro" } },
        },
        { type: "done" },
      ],
      // Step 2: submit_claims with wrong allele quote on C1 (unverified!)
      [
        {
          type: "tool_call",
          toolCall: {
            id: "tc3",
            name: "submit_claims",
            arguments: {
              claims: [
                {
                  kind: "observed",
                  statement: "Proband carries p.Leu44Phe",
                  evidenceId: "E1",
                  anchor: { type: "jsonpath", path: "$.protein", expected: "p.Leu44Phe" },
                },
              ],
            },
          },
        },
        { type: "done" },
      ],
      // Step 3: bounded repair supersedes C1 with C2 using exact matched value p.Leu44Pro
      [
        {
          type: "tool_call",
          toolCall: {
            id: "tc4",
            name: "submit_claims",
            arguments: {
              claims: [
                {
                  kind: "observed",
                  supersedes: "C1",
                  statement: "Proband carries p.Leu44Pro",
                  evidenceId: "E1",
                  anchor: { type: "jsonpath", path: "$.protein", expected: "p.Leu44Pro" },
                },
              ],
            },
          },
        },
        { type: "done" },
      ],
      // Step 4: final answer citing [C2]
      [
        { type: "delta", content: "The proband carries p.Leu44Pro [C2]." },
        { type: "done" },
      ],
    ]);

    const t1Events: SSEEvent[] = [];
    for await (const ev of orch.runTurn({
      workspaceId: ws.id,
      userMessage: "Check AVPR2 variant and literature",
      provider: turn1Provider,
      mcpTools: [],
    })) {
      t1Events.push(ev);
    }

    const snap1 = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap1.evidence.length, 2); // E1 + E2 persisted
    assert.equal(snap1.claims.length, 2); // C1 (superseded) + C2 (certified)
    assert.equal(snap1.claims[0].status, "superseded");
    assert.equal(snap1.claims[1].status, "certified");
    assert.equal(snap1.summary.hasFailures, false);
    assert.equal(snap1.summary.superseded, 1);

    // Turn 2: Cross-turn citation of E2 (from Turn 1!) and C2 (from Turn 1!) with ZERO new tool calls!
    const turn2Provider = createScriptedProvider([
      [
        {
          type: "tool_call",
          toolCall: {
            id: "tc5",
            name: "submit_claims",
            arguments: {
              claims: [
                {
                  localId: "lit",
                  kind: "declared",
                  statement: "p.Leu44Pro reduces binding sites to <4% of wild-type",
                  evidenceId: "E2",
                  anchor: {
                    type: "span",
                    quote: "p.Leu44Pro reduces binding sites to below 4% of wild-type",
                  },
                  sourceIds: ["PMID:99887766"],
                },
                {
                  kind: "marked",
                  statement: "First-line agonist is unlikely to be effective",
                  premises: ["C2", "lit"],
                  reasoning: "Combines turn-1 proband allele C2 with turn-1 literature E2",
                },
              ],
            },
          },
        },
        { type: "done" },
      ],
      [
        {
          type: "delta",
          content: "Literature reports <4% binding [C3], so agonist response is unlikely [C4].",
        },
        { type: "done" },
      ],
    ]);

    for await (const _ev of orch.runTurn({
      workspaceId: ws.id,
      userMessage: "What does that imply clinically?",
      provider: turn2Provider,
      mcpTools: [],
    })) {
      // drain
    }

    const snap2 = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap2.claims.length, 4);
    assert.equal(snap2.claims[2].status, "certified"); // C3 grounded in Turn 1 E2!
    assert.equal(snap2.claims[3].status, "inferred"); // C4 grounded in Turn 1 C2 + Turn 2 C3!
    assert.deepEqual(snap2.claims[3].premises, [1, 2]);
  } finally {
    store.close();
  }
});

test("Strict Audit mode blocks in-loop supersession repair (maxRepairRounds = 0)", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Strict Audit", { repairMode: "strict" });
    const orch = new ChatOrchestrator(store, createMockExecutor());

    const strictProvider = createScriptedProvider([
      [
        {
          type: "tool_call",
          toolCall: { id: "tc1", name: "variant__lookup", arguments: {} },
        },
        { type: "done" },
      ],
      [
        {
          type: "tool_call",
          toolCall: {
            id: "tc2",
            name: "submit_claims",
            arguments: {
              claims: [
                {
                  kind: "observed",
                  statement: "Wrong quote",
                  evidenceId: "E1",
                  anchor: { type: "span", quote: "fabricated text" },
                },
              ],
            },
          },
        },
        { type: "done" },
      ],
      [
        {
          type: "tool_call",
          toolCall: {
            id: "tc3",
            name: "submit_claims",
            arguments: {
              claims: [
                {
                  kind: "observed",
                  supersedes: "C1",
                  statement: "Attempted repair",
                  evidenceId: "E1",
                  anchor: { type: "jsonpath", path: "$.protein", expected: "p.Leu44Pro" },
                },
              ],
            },
          },
        },
        { type: "done" },
      ],
      [{ type: "delta", content: "Done [C1]." }, { type: "done" }],
    ]);

    const events: SSEEvent[] = [];
    for await (const ev of orch.runTurn({
      workspaceId: ws.id,
      userMessage: "Run strict audit",
      provider: strictProvider,
      mcpTools: [],
    })) {
      events.push(ev);
    }

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap.claims.length, 1); // Repair was blocked!
    assert.equal(snap.claims[0].status, "unverified");
    const repairErr = events.find(
      e => e.event === "tool_result" && e.data.toolCallId === "tc3"
    );
    assert.equal(repairErr?.data.isError, true);
  } finally {
    store.close();
  }
});

test("ChatOrchestrator refuses to execute tools blocked by blockedTools or blockedServers", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Blocked Tools Chat");
    const settings = store.loadSettings();
    store.saveSettings({
      ...settings,
      blockedTools: ["variant__lookup"],
      blockedServers: ["pubmed"],
    });

    const executed: string[] = [];
    const baseExec = createMockExecutor();
    const trackingExec: ToolExecutor = {
      getToolMetadata: name => baseExec.getToolMetadata(name),
      callTool: async (name, args) => {
        executed.push(name);
        return baseExec.callTool(name, args);
      },
    };

    const orch = new ChatOrchestrator(store, trackingExec);
    const provider = createScriptedProvider([
      [
        {
          type: "tool_call",
          toolCall: { id: "b1", name: "variant__lookup", arguments: {} },
        },
        {
          type: "tool_call",
          toolCall: { id: "b2", name: "pubmed__search", arguments: {} },
        },
        { type: "done" },
      ],
      [{ type: "delta", content: "Blocked." }, { type: "done" }],
    ]);

    const events: SSEEvent[] = [];
    for await (const ev of orch.runTurn({
      workspaceId: ws.id,
      userMessage: "Call blocked tools",
      provider,
      mcpTools: [],
    })) {
      events.push(ev);
    }

    assert.equal(executed.length, 0);
    const toolResults = events.filter(e => e.event === "tool_result");
    assert.equal(toolResults.length, 2);
    for (const tr of toolResults) {
      assert.equal(tr.data.isError, true);
    }
    assert.equal(store.getLedger(ws.id).evidence.length, 0);
  } finally {
    store.close();
  }
});

test("ChatOrchestrator rejects stale supersession of an already-superseded claim", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Stale Supersede Chat", { repairMode: "assisted" });
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "variant__lookup",
      args: {},
      contentText: '{"protein":"p.Leu44Pro"}',
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: false,
      hasLocator: false,
      premises: [],
      statement: "C1 bad anchor",
    });
    store.supersedeClaim(ws.id, {
      oldClaimId: 0,
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "C2 replaces C1",
    });

    const orch = new ChatOrchestrator(store, createMockExecutor());
    const provider = createScriptedProvider([
      [
        {
          type: "tool_call",
          toolCall: {
            id: "s1",
            name: "submit_claims",
            arguments: {
              claims: [
                {
                  kind: "observed",
                  supersedes: "C1",
                  statement: "Stale re-supersede of C1",
                  evidenceId: "E1",
                  anchor: { type: "whole" },
                },
              ],
            },
          },
        },
        { type: "done" },
      ],
      [{ type: "delta", content: "Done." }, { type: "done" }],
    ]);

    const events: SSEEvent[] = [];
    for await (const ev of orch.runTurn({
      workspaceId: ws.id,
      userMessage: "Retry C1",
      provider,
      mcpTools: [],
    })) {
      events.push(ev);
    }

    assert.equal(store.getLedger(ws.id).claims.length, 2);
    const errRes = events.find(
      e => e.event === "tool_result" && e.data.toolCallId === "s1"
    );
    assert.equal(errRes?.data.isError, true);
    assert.match(String(errRes?.data.result || ""), /already superseded by C2/i);
  } finally {
    store.close();
  }
});

test("ChatOrchestrator executes assert_attack (rebuts & undercuts) against the verified ledger", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Chat Attack Test");
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "trial__lookup",
      args: {},
      contentText: "Result A; Result B; Confounder C",
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Result A",
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Result B",
    });
    store.assertClaim(ws.id, {
      claimedKind: "marked",
      evidenceId: { tag: "absent" },
      anchorVerified: false,
      hasLocator: false,
      premises: [1],
      statement: "Generalization from B",
    });

    const orch = new ChatOrchestrator(store, createMockExecutor());
    const provider = createScriptedProvider([
      [
        {
          type: "tool_call",
          toolCall: {
            id: "a1",
            name: "assert_attack",
            arguments: {
              attackerId: "C3",
              targetClaimId: "C1",
              kind: "rebuts",
              reasoning: "Generalization from B rebuts A",
            },
          },
        },
        { type: "done" },
      ],
      [
        {
          type: "tool_call",
          toolCall: {
            id: "a2",
            name: "assert_attack",
            arguments: {
              attackerId: "C2",
              targetClaimId: "C3",
              targetGroupIdx: 0,
              kind: "undercuts",
              reasoning: "Confounder breaks inference to C3",
            },
          },
        },
        { type: "done" },
      ],
      [{ type: "delta", content: "Attack registered." }, { type: "done" }],
    ]);

    for await (const _ev of orch.runTurn({
      workspaceId: ws.id,
      userMessage: "Evaluate controversy",
      provider,
      mcpTools: [],
    })) {
      // consume stream
    }

    const ledger = store.getLedger(ws.id);
    assert.equal(ledger.attacks.length, 2);
    assert.equal(ledger.claims[2].status, "defeated");
    assert.equal(ledger.claims[0].status, "certified"); // reinstated!
  } finally {
    store.close();
  }
});
