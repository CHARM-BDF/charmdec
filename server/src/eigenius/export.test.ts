import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { WorkspaceEventBus } from "../events/bus.js";
import { createCharmDecMcpServer } from "../mcp-server/create-server.js";
import { buildEigeniusPromotionBundle } from "./export.js";
import type { MCPManager } from "../mcp/manager.js";

test("buildEigeniusPromotionBundle emits valid Eigenius prov + reference Eigon-JSON and skips disputed/unverified claims", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("TMPRSS2 Regulators");

    // E1: valid observation
    const e1 = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "medik__query-with-predicate",
      args: { curie: "NCBIGene:7113" },
      contentText: "DHT increases expression of TMPRSS2 (PMID:20601956).",
      runtime: "mcp",
    });

    // E2: valid literature
    const e2 = store.recordEvidence(ws.id, {
      toolClass: "literature",
      status: "valid",
      derivedFrom: [],
      toolName: "pubmed__search",
      args: { query: "TMPRSS2 enzalutamide" },
      contentText: "Enzalutamide down-regulates TMPRSS2 (PMID:35328625).",
      runtime: "mcp",
    });

    // E3: failed tool (must NOT enter promotion bundle)
    store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "error",
      derivedFrom: [],
      toolName: "tooluniverse__CTD_get_chemical_gene_interactions",
      args: {},
      contentText: "**Error:** CTD API returned non-JSON response",
      runtime: "mcp",
    });

    // C1: certified observed
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: e1.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "DHT increases expression of TMPRSS2 (PMID:20601956).",
      witness: {
        verified: true,
        matchedText: "DHT increases expression of TMPRSS2",
      },
    });

    // C2: certified declared
    store.assertClaim(ws.id, {
      claimedKind: "declared",
      evidenceId: { tag: "present", id: e2.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "Enzalutamide down-regulates TMPRSS2 in organoids.",
      sourceIds: ["PMID:35328625"],
    });

    // C3: certified observed BUT disputed by human reviewer
    const c3 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: e1.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Camostat increases TMPRSS2 activity.",
    });
    store.addAnnotation({
      workspaceId: ws.id,
      targetType: "claim",
      targetId: String(c3.claimId),
      stance: "disputed",
      body: "Known KG artifact — exclude from Eigenius.",
    });

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    const bundle = buildEigeniusPromotionBundle(snap, { ontologyMode: "prov" });
    const reflBundle = buildEigeniusPromotionBundle(snap, {
      ontologyMode: "reflection",
    });
    assert.ok(
      reflBundle.eigonJson.some(r =>
        (r["urn:eigenius:core:is_a"] as string[]).includes(
          "urn:eigenius:reflection:ObservedResource"
        )
      )
    );
    assert.ok(
      reflBundle.eigonJson.some(r =>
        (r["urn:eigenius:core:is_a"] as string[]).includes(
          "urn:eigenius:reflection:DeclaredResource"
        )
      )
    );

    assert.equal(bundle.summary.includedClaims, 2);
    assert.equal(bundle.summary.includedEvidence, 2);
    assert.equal(bundle.summary.includedReferences, 2);
    assert.equal(bundle.excluded.length, 1);
    assert.equal(bundle.excluded[0].label, "C3");
    assert.match(bundle.excluded[0].reason, /disputed/i);

    // Check required bootstrap ontology classes & properties
    const byId = new Map(bundle.eigonJson.map(r => [String(r["@id"]), r]));
    assert.ok(byId.has("urn:eigenius:reference:pmid:20601956"));
    assert.ok(byId.has("urn:eigenius:reference:pmid:35328625"));

    const obsTraces = bundle.eigonJson.filter(r =>
      (r["urn:eigenius:core:is_a"] as string[]).includes(
        "urn:eigenius:prov:ObservationTrace"
      )
    );
    assert.equal(obsTraces.length, 2);
    for (const tr of obsTraces) {
      assert.ok(tr["urn:eigenius:prov:resource"]);
      assert.ok(tr["urn:eigenius:prov:was_generated_by"]);
      assert.ok(tr["urn:eigenius:prov:timestamp"]);
    }

    const declTraces = bundle.eigonJson.filter(r =>
      (r["urn:eigenius:core:is_a"] as string[]).includes(
        "urn:eigenius:prov:DeclarationTrace"
      )
    );
    assert.equal(declTraces.length, 2);
    for (const tr of declTraces) {
      assert.ok(tr["urn:eigenius:prov:resource"]);
      assert.ok(tr["urn:eigenius:prov:was_attributed_to"]);
      assert.ok(tr["urn:eigenius:prov:timestamp"]);
    }

    // Must never falsely emit VerificationTrace from CharmDec
    const verTraces = bundle.eigonJson.filter(r =>
      (r["urn:eigenius:core:is_a"] as string[]).includes(
        "urn:eigenius:prov:VerificationTrace"
      )
    );
    assert.equal(verTraces.length, 0);

    // Prose document excludes disputed C3
    assert.match(bundle.formalizationDocument.sourceText, /DHT increases/);
    assert.match(bundle.formalizationDocument.sourceText, /Enzalutamide/);
    assert.doesNotMatch(bundle.formalizationDocument.sourceText, /Camostat/);
  } finally {
    store.close();
  }
});

test("MCP charmdec_prepare_promotion -> charmdec_record_promotion updates workspace snapshot and emits live event", async () => {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();
  const events: string[] = [];
  const unsub = bus.subscribeGlobal(e => events.push(e.reason));

  const mockMcp = {
    getStatus: () => [],
    getTools: () => [],
    getToolMetadata: () => ({ toolClass: "observation", effect: "read" }),
    callTool: async () => ({ text: "", isError: false, isEmpty: true }),
  } as unknown as MCPManager;

  const server = createCharmDecMcpServer({ store, mcp: mockMcp, bus });
  const client = new Client({ name: "promo-test", version: "1.0.0" });
  const [cT, sT] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(sT), client.connect(cT)]);

  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const txt = (res.content as Array<{ text: string }>)[0].text;
    return JSON.parse(txt);
  };

  try {
    const ws = store.createWorkspace("Promotion Loop");
    const ev = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "chembl__search",
      args: {},
      contentText: "IC50 = 25 nM",
      runtime: "mcp",
    });
    store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: ev.evidenceId },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Imatinib inhibits ABL1 at IC50 25 nM.",
    });

    const bundle = await call("charmdec_prepare_promotion", {
      workspaceId: ws.id,
    });
    assert.equal(bundle.summary.includedClaims, 1);
    assert.equal(bundle.manifest.length, 2);

    const recRes = await call("charmdec_record_promotion", {
      workspaceId: ws.id,
      branch: "main",
      layerId: "deadbeef12345678",
      entries: bundle.manifest.map(
        (m: { targetType: string; label: string; resourceIri: string }) => ({
          targetType: m.targetType,
          targetId: m.label, // test label normalization ('E1', 'C1')
          resourceIri: m.resourceIri,
          verdict: "loaded",
        })
      ),
    });
    assert.equal(recRes.recordedCount, 2);

    const state = await call("charmdec_get_workspace", { workspaceId: ws.id });
    assert.equal(state.promotions.length, 2);
    assert.equal(state.promotions[0].layerId, "deadbeef12345678");
    assert.ok(events.some(r => r.startsWith("eigenius_promoted:")));
  } finally {
    unsub();
    await client.close();
    await server.close();
    store.close();
  }
});
