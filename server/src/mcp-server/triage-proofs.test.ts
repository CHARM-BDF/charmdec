import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { WorkspaceEventBus } from "../events/bus.js";
import { createCharmDecMcpServer } from "./create-server.js";
import { buildEigeniusPromotionBundle } from "../eigenius/export.js";
import type { MCPManager } from "../mcp/manager.js";

async function setupMcpTest(
  onCallTool?: (toolName: string, args: Record<string, unknown>) => void
) {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();
  const mockMcp = {
    getStatus: () => [],
    getTools: () => [],
    getToolMetadata: (name: string) => ({
      toolClass: name.startsWith("pubmed") ? "literature" : "observation",
      effect: "read",
    }),
    callTool: async (toolName: string, args: Record<string, unknown>) => {
      onCallTool?.(toolName, args);
      return { text: '{"result":"ok"}', isError: false, isEmpty: false };
    },
  } as unknown as MCPManager;

  const server = createCharmDecMcpServer({ store, mcp: mockMcp, bus });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "triage-test", version: "0.0.1" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return {
    store,
    client,
    cleanup: async () => {
      await client.close();
      await server.close();
      store.close();
    },
  };
}

test("charmdec_call_tool must not execute a tool blocked in settings", async () => {
  const executedTools: string[] = [];
  const { store, client, cleanup } = await setupMcpTest(toolName => {
    executedTools.push(toolName);
  });
  try {
    const ws = store.createWorkspace("Blocked Tool Test");
    const settings = store.loadSettings();
    store.saveSettings({
      ...settings,
      blockedTools: ["pubmed__search"],
    });

    const res = await client.callTool({
      name: "charmdec_call_tool",
      arguments: {
        workspaceId: ws.id,
        toolName: "pubmed__search",
        args: { query: "TP53" },
      },
    });

    assert.equal(
      executedTools.length,
      0,
      "blocked tool pubmed__search should not have been executed via charmdec_call_tool"
    );
    assert.equal(res.isError, true, "charmdec_call_tool should reject blocked tools");
  } finally {
    await cleanup();
  }
});

test("charmdec_submit_claims must forbid superseding repairs in strict audit mode", async () => {
  const { store, client, cleanup } = await setupMcpTest();
  try {
    const ws = store.createWorkspace("Strict Mode Test", { repairMode: "assisted" });
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: '{"key":1}',
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Initial claim",
    });

    store.updateWorkspace(ws.id, { repairMode: "strict" });

    const res = await client.callTool({
      name: "charmdec_submit_claims",
      arguments: {
        workspaceId: ws.id,
        claims: [
          {
            kind: "observed",
            statement: "Superseding repair claim",
            evidenceId: "E1",
            anchor: { type: "whole" },
            supersedes: "C1",
          },
        ],
      },
    });

    const ledger = store.getLedger(ws.id);
    assert.equal(
      res.isError,
      true,
      "charmdec_submit_claims should reject superseding repairs in strict audit mode"
    );
    assert.equal(
      ledger.claims[0].status,
      "certified",
      "existing claim should not have been superseded in strict audit mode"
    );
  } finally {
    await cleanup();
  }
});

test("charmdec_record_promotion must reject non-existent targets and empty resourceIri", async () => {
  const { store, client, cleanup } = await setupMcpTest();
  try {
    const ws = store.createWorkspace("Promotion Target Validation Test");
    const res = await client.callTool({
      name: "charmdec_record_promotion",
      arguments: {
        workspaceId: ws.id,
        branch: "main",
        layerId: "layer-1",
        entries: [
          {
            targetType: "evidence",
            targetId: "4",
            resourceIri: "",
          },
        ],
      },
    });

    const promotions = store.getPromotions(ws.id);
    assert.equal(
      res.isError,
      true,
      "charmdec_record_promotion should reject non-existent evidence targetId=4 and empty resourceIri"
    );
    assert.equal(
      promotions.length,
      0,
      "invalid promotion entry must not be persisted"
    );
  } finally {
    await cleanup();
  }
});

test("buildEigeniusPromotionBundle excludes disputed claims even when annotated by label or pulled as transitive premise", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Promotion Dispute Test");
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: '{"key":1}',
    });

    const c0 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Premise claim disputed by label",
    });
    store.addAnnotation({
      workspaceId: ws.id,
      targetType: "claim",
      targetId: "C1",
      stance: "disputed",
      body: "Disputed claim using label targetId",
    });

    const c1 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Numeric-id disputed premise claim",
    });
    store.addAnnotation({
      workspaceId: ws.id,
      targetType: "claim",
      targetId: String(c1.claimId),
      stance: "disputed",
      body: "Disputed premise claim",
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: true,
      premises: [c1.claimId],
      statement: "Undisputed claim depending on disputed C2",
    });

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    const bundle = buildEigeniusPromotionBundle(snap);
    const promotedClaimIds = new Set(
      bundle.manifest
        .filter(m => m.targetType === "claim")
        .map(m => Number(m.targetId))
    );

    assert.equal(
      promotedClaimIds.has(c0.claimId),
      false,
      "claim disputed with label 'C1' must not be included in default promotion bundle"
    );
    assert.equal(
      promotedClaimIds.has(c1.claimId),
      false,
      "disputed premise claim must not be pulled into default promotion bundle via transitive closure"
    );
  } finally {
    store.close();
  }
});

test("charmdec_submit_claims rejects stale, duplicate, and non-existent supersession targets", async () => {
  const { store, client, cleanup } = await setupMcpTest();
  try {
    const ws = store.createWorkspace("Stale Supersede Test", { repairMode: "assisted" });
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: '{"key":1}',
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Initial C1",
    });

    // First supersession of C1 -> succeeds (creates C2)
    const first = await client.callTool({
      name: "charmdec_submit_claims",
      arguments: {
        workspaceId: ws.id,
        claims: [
          {
            kind: "observed",
            statement: "Replacement C2",
            evidenceId: "E1",
            anchor: { type: "whole" },
            supersedes: "C1",
          },
        ],
      },
    });
    assert.notEqual(first.isError, true);
    assert.equal(store.getLedger(ws.id).claims.length, 2);

    // Repeating supersedes: "C1" must fail explicitly and NOT create an unlinked C3
    const stale = await client.callTool({
      name: "charmdec_submit_claims",
      arguments: {
        workspaceId: ws.id,
        claims: [
          {
            kind: "observed",
            statement: "Stale re-supersession of C1",
            evidenceId: "E1",
            anchor: { type: "whole" },
            supersedes: "C1",
          },
        ],
      },
    });
    assert.equal(stale.isError, true);
    const staleText = (stale.content as Array<{ text?: string }>)[0]?.text || "";
    assert.match(staleText, /already superseded by C2/i);
    assert.equal(store.getLedger(ws.id).claims.length, 2);

    // Non-existent supersession target must also fail
    const missing = await client.callTool({
      name: "charmdec_submit_claims",
      arguments: {
        workspaceId: ws.id,
        claims: [
          {
            kind: "observed",
            statement: "Supersede missing C99",
            evidenceId: "E1",
            anchor: { type: "whole" },
            supersedes: "C99",
          },
        ],
      },
    });
    assert.equal(missing.isError, true);
    assert.equal(store.getLedger(ws.id).claims.length, 2);

    // Two claims in the same batch targeting the same active C2 must fail atomically
    const dupBatch = await client.callTool({
      name: "charmdec_submit_claims",
      arguments: {
        workspaceId: ws.id,
        claims: [
          {
            kind: "observed",
            statement: "First replacement for C2",
            evidenceId: "E1",
            anchor: { type: "whole" },
            supersedes: "C2",
          },
          {
            kind: "observed",
            statement: "Second replacement for C2",
            evidenceId: "E1",
            anchor: { type: "whole" },
            supersedes: "C2",
          },
        ],
      },
    });
    assert.equal(dupBatch.isError, true);
    assert.equal(store.getLedger(ws.id).claims.length, 2);
  } finally {
    await cleanup();
  }
});

test("charmdec_record_promotion persists optional proof.negativeControls and rejects malformed guardrails", async () => {
  const { store, client, cleanup } = await setupMcpTest();
  try {
    const ws = store.createWorkspace("Negative Controls Test");
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query",
      args: {},
      contentText: '{"ok":true}',
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Transdermal estradiol shows no excess VTE risk.",
    });

    // Backward-compatible: proof without negativeControls succeeds
    const legacyRes = await client.callTool({
      name: "charmdec_record_promotion",
      arguments: {
        workspaceId: ws.id,
        branch: "main",
        layerId: "layer-legacy",
        entries: [
          {
            targetType: "claim",
            targetId: "C1",
            resourceIri: "urn:eigenius:test:concl_legacy",
            verdict: "holds",
            proof: {
              proposition: "RouteSafeForVTE(Transdermal_E2)",
              tree: {
                kind: "claim",
                claimId: 0,
                label: "C1",
              },
            },
          },
        ],
      },
    });
    assert.notEqual(legacyRes.isError, true);

    // Invalid guardrail (rejected: false) must be rejected
    const badRes = await client.callTool({
      name: "charmdec_record_promotion",
      arguments: {
        workspaceId: ws.id,
        branch: "main",
        layerId: "layer-bad",
        entries: [
          {
            targetType: "claim",
            targetId: "C1",
            resourceIri: "urn:eigenius:test:concl_bad",
            verdict: "holds",
            proof: {
              proposition: "EligibleForHRT(Alice, Transdermal_E2)",
              tree: { kind: "claim", claimId: 0, label: "C1" },
              negativeControls: [
                {
                  id: "NEG1",
                  label: "Should fail validation",
                  attemptedClaim: "EligibleForHRT(Alice, Oral_CEE_MPA)",
                  kernelError: "TermIllTyped",
                  rejected: false,
                },
              ],
            },
          },
        ],
      },
    });
    assert.equal(badRes.isError, true);

    // Valid negativeControls persist and round-trip cleanly
    const goodRes = await client.callTool({
      name: "charmdec_record_promotion",
      arguments: {
        workspaceId: ws.id,
        branch: "main",
        layerId: "layer-typed",
        entries: [
          {
            targetType: "claim",
            targetId: "C1",
            resourceIri: "urn:eigenius:test:concl_typed",
            verdict: "holds",
            proof: {
              proposition: "EligibleForHRT(Alice, Transdermal_E2)",
              tree: { kind: "claim", claimId: 0, label: "C1" },
              negativeControls: [
                {
                  id: "NEG1_Oral_Laundering",
                  label: "Block oral route using transdermal VTE safety",
                  attemptedClaim: "EligibleForHRT(Alice, Oral_CEE_MPA)",
                  violation:
                    "Cannot reuse transdermal estradiol VTE safety to approve oral CEE+MPA.",
                  kernelRule: "TermIllTyped",
                  kernelError:
                    "RouteSafeForVTE(Transdermal_E2) ≠ RouteSafeForVTE(Oral_CEE_MPA)",
                  rejected: true,
                },
              ],
            },
          },
        ],
      },
    });
    assert.notEqual(goodRes.isError, true);

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    const typedPromo = snap.promotions.find(
      p => p.resourceIri === "urn:eigenius:test:concl_typed"
    );
    assert.ok(typedPromo);
    assert.equal(typedPromo.proof?.negativeControls?.length, 1);
    assert.equal(
      typedPromo.proof?.negativeControls?.[0].id,
      "NEG1_Oral_Laundering"
    );
    assert.equal(typedPromo.proof?.negativeControls?.[0].rejected, true);
  } finally {
    await cleanup();
  }
});
