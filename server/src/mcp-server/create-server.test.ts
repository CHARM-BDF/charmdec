import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { WorkspaceEventBus } from "../events/bus.js";
import { MCPManager } from "../mcp/manager.js";
import { createCharmDecMcpServer } from "./create-server.js";

test("CharmDec MCP server drives full agent <-> workbench loop (call_tool, submit_claims, publish_view, user annotations, live events)", async () => {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();

  // Mock biomedical MCP manager with one observation tool
  const mcp = new MCPManager("/tmp/nonexistent", {
    version: 1,
    servers: {
      chembl: {
        command: "node",
        args: [],
        toolClass: "observation",
        effect: "read",
      },
    },
  });
  mcp.callTool = async (name: string) => {
    if (name === "chembl__activities") {
      return {
        text: JSON.stringify({
          target: "AVPR2",
          hits: [{ drug: "Tolvaptan", ic50_nm: 0.42 }],
        }),
        isError: false,
        isEmpty: false,
      };
    }
    return { text: "**Error:** upstream timeout", isError: true, isEmpty: true };
  };

  const server = createCharmDecMcpServer({ store, mcp, bus });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "test-agent", version: "0.1.0" }, { capabilities: {} });
  await client.connect(clientTransport);

  const liveEvents: string[] = [];
  const unsub = bus.subscribeGlobal(ev => liveEvents.push(ev.reason));

  try {
    const toolsList = await client.listTools();
    assert.ok(toolsList.tools.some(t => t.name === "charmdec_publish_view"));
    assert.ok(toolsList.tools.some(t => t.name === "charmdec_get_workspace"));

    const parseText = (res: Awaited<ReturnType<typeof client.callTool>>) => {
      const blocks = res.content as Array<{ type: string; text?: string }>;
      return JSON.parse(blocks[0].text || "{}");
    };

    // 1. Agent creates workspace
    const wsRes = parseText(
      await client.callTool({
        name: "charmdec_create_workspace",
        arguments: { name: "AVPR2 Repurposing" },
      })
    );
    const wsId = wsRes.workspace.id as string;

    // 2. Agent queries biomedical tool via CharmDec -> E1 (valid) and E2 (error)
    const ev1 = parseText(
      await client.callTool({
        name: "charmdec_call_tool",
        arguments: { workspaceId: wsId, toolName: "chembl__activities", args: { target: "AVPR2" } },
      })
    );
    assert.equal(ev1.label, "E1");
    assert.equal(ev1.status, "valid");

    const ev2 = parseText(
      await client.callTool({
        name: "charmdec_call_tool",
        arguments: { workspaceId: wsId, toolName: "ctd__broken", args: {} },
      })
    );
    assert.equal(ev2.label, "E2");
    assert.equal(ev2.status, "error");

    // 3. Agent submits anchored claim -> C1 certified
    const clRes = parseText(
      await client.callTool({
        name: "charmdec_submit_claims",
        arguments: {
          workspaceId: wsId,
          claims: [
            {
              kind: "observed",
              statement: "Tolvaptan has IC50 0.42 nM at AVPR2",
              evidenceId: "E1",
              anchor: { type: "jsonpath", path: "$.hits[0].ic50_nm", expected: "0.42" },
            },
          ],
        },
      })
    );
    assert.equal(clRes.claims[0].label, "C1");
    assert.equal(clRes.claims[0].status, "certified");

    // 4. Agent publishes structured evidence-linked table to the live UI Canvas
    const viewRes = parseText(
      await client.callTool({
        name: "charmdec_publish_view",
        arguments: {
          workspaceId: wsId,
          slug: "candidates",
          kind: "table",
          title: "AVPR2 Candidate Compounds",
          spec: {
            columns: [
              { key: "drug", label: "Drug" },
              { key: "ic50", label: "IC50 (nM)", numeric: true },
            ],
            rows: [
              {
                cells: { drug: "Tolvaptan", ic50: 0.42 },
                evidenceIds: ["E1"],
                claimIds: ["C1"],
              },
            ],
          },
        },
      })
    );
    assert.equal(viewRes.view.kind, "table");
    assert.deepEqual(viewRes.view.spec.rows[0].evidenceIds, [0]);
    assert.deepEqual(viewRes.view.spec.rows[0].claimIds, [0]);

    // 5. User adds a note/dispute in the UI -> Agent reads it programmatically via charmdec_get_workspace!
    const userNote = store.addAnnotation({
      workspaceId: wsId,
      targetType: "evidence",
      targetId: "0",
      stance: "disputed",
      body: "Check if this is human AVPR2 or rat orthologue",
    });

    const stateRes = parseText(
      await client.callTool({
        name: "charmdec_get_workspace",
        arguments: { workspaceId: wsId },
      })
    );
    assert.equal(stateRes.failedOrEmptyEvidence.length, 1); // E2 visible as gap!
    assert.equal(stateRes.openAnnotations.length, 1);
    assert.equal(stateRes.openAnnotations[0].id, userNote.id);
    assert.equal(stateRes.views.length, 1);

    // 6. Agent resolves user annotation after addressing it
    await client.callTool({
      name: "charmdec_resolve_annotation",
      arguments: {
        workspaceId: wsId,
        annotationId: userNote.id,
        resolution: "Confirmed human AVPR2 (CHEMBL1790)",
      },
    });
    const afterResolve = parseText(
      await client.callTool({
        name: "charmdec_get_workspace",
        arguments: { workspaceId: wsId },
      })
    );
    assert.equal(afterResolve.openAnnotations.length, 0);

    // Verify live SSE bus fired for browser sync!
    assert.ok(liveEvents.some(e => e.startsWith("view_published:")));
    assert.ok(liveEvents.some(e => e.startsWith("evidence_recorded:")));
  } finally {
    unsub();
    await client.close();
    await server.close();
    store.close();
  }
});

test("CharmDec MCP server supports charmdec_assert_attack, 2-level reinstatement, and charmdec_retract(attackId)", async () => {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();
  const mcp = new MCPManager("/tmp/nonexistent", { version: 1, servers: {} });

  const server = createCharmDecMcpServer({ store, mcp, bus });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "attack-test-agent", version: "0.1.0" }, { capabilities: {} });
  await client.connect(clientTransport);

  const liveEvents: string[] = [];
  const unsub = bus.subscribeGlobal(ev => liveEvents.push(ev.reason));

  try {
    const toolsList = await client.listTools();
    assert.ok(toolsList.tools.some(t => t.name === "charmdec_assert_attack"));

    const parseText = (res: Awaited<ReturnType<typeof client.callTool>>) => {
      const blocks = res.content as Array<{ type: string; text?: string }>;
      return JSON.parse(blocks[0].text || "{}");
    };

    const ws = store.createWorkspace("Defeasible MCP Test");
    const ev = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "trial__summary",
      args: {},
      contentText: "Effect A observed; Effect B contradicts A; Confounder C invalidates B",
    });

    const batch = parseText(
      await client.callTool({
        name: "charmdec_submit_claims",
        arguments: {
          workspaceId: ws.id,
          claims: [
            {
              kind: "observed",
              statement: "Effect A observed",
              evidenceId: `E${ev.evidenceId + 1}`,
              anchor: { type: "span", quote: "Effect A observed" },
            },
            {
              kind: "observed",
              statement: "Effect B contradicts A",
              evidenceId: `E${ev.evidenceId + 1}`,
              anchor: { type: "span", quote: "Effect B contradicts A" },
            },
            {
              kind: "observed",
              statement: "Confounder C invalidates B",
              evidenceId: `E${ev.evidenceId + 1}`,
              anchor: { type: "span", quote: "Confounder C invalidates B" },
            },
            {
              kind: "marked",
              statement: "Generalization from B refutes A",
              premises: ["C2"],
            },
          ],
        },
      })
    );
    assert.equal(batch.claims.length, 4);

    // C4 rebuts C1 -> C1 becomes contested
    const atk1 = parseText(
      await client.callTool({
        name: "charmdec_assert_attack",
        arguments: {
          workspaceId: ws.id,
          attackerId: "C4",
          targetClaimId: "C1",
          kind: "rebuts",
          reasoning: "B-derived generalization rebuts A",
        },
      })
    );
    assert.equal(atk1.attack.label, "A1");
    assert.equal(atk1.targetStatus, "contested");
    assert.equal(atk1.summary.contested, 1);

    // C3 undercuts C4[group 0] -> C4 defeated, C1 reinstated!
    const atk2 = parseText(
      await client.callTool({
        name: "charmdec_assert_attack",
        arguments: {
          workspaceId: ws.id,
          attackerId: "C3",
          targetClaimId: "C4",
          targetGroupIdx: 0,
          kind: "undercuts",
          reasoning: "Confounder C breaks the inference from C2 to C4",
        },
      })
    );
    assert.equal(atk2.attack.label, "A2");
    assert.equal(atk2.targetStatus, "defeated");
    assert.equal(atk2.summary.defeated, 1);
    assert.equal(atk2.summary.contested, 0);

    // charmdec_get_workspace surfaces attacks with active status
    const wsState = parseText(
      await client.callTool({
        name: "charmdec_get_workspace",
        arguments: { workspaceId: ws.id },
      })
    );
    assert.equal(wsState.attacks.length, 2);
    assert.equal(wsState.attacks[0].active, false);
    assert.equal(wsState.attacks[1].active, true);

    // Retract A2 via charmdec_retract(attackId) -> C4 revives -> C1 contested again
    const retractRes = parseText(
      await client.callTool({
        name: "charmdec_retract",
        arguments: { workspaceId: ws.id, attackId: "A2" },
      })
    );
    assert.equal(retractRes.summary.defeated, 0);
    assert.equal(retractRes.summary.contested, 1);

    assert.ok(liveEvents.some(e => e.startsWith("attack_asserted:")));
    assert.ok(liveEvents.includes("retracted"));
  } finally {
    unsub();
    await client.close();
    await server.close();
    store.close();
  }
});

test("CharmDec MCP server surfaces saved scripts in charmdec_get_workspace and upserts saveAs by name", async () => {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();
  const mcp = new MCPManager("/tmp/nonexistent", {
    version: 1,
    servers: {
      chembl: {
        command: "node",
        args: [],
        toolClass: "observation",
        effect: "read",
      },
    },
  });
  mcp.callTool = async () => ({
    text: JSON.stringify({ chemblId: "CHEMBL118" }),
    isError: false,
    isEmpty: false,
  });

  const server = createCharmDecMcpServer({ store, mcp, bus });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "script-test-agent", version: "0.1.0" }, { capabilities: {} });
  await client.connect(clientTransport);

  try {
    const parseText = (res: Awaited<ReturnType<typeof client.callTool>>) => {
      const blocks = res.content as Array<{ type: string; text?: string }>;
      return JSON.parse(blocks[0].text || "{}");
    };

    const ws = store.createWorkspace("Script Upsert Test");
    const scriptSource = `export async function run(ctx: any, params: { drug: string }) {
      const ev = await ctx.observe("chembl__lookup", { drug: params.drug });
      return { seen: Boolean(ev.value) };
    }`;

    const first = parseText(
      await client.callTool({
        name: "charmdec_run_script",
        arguments: {
          workspaceId: ws.id,
          sourceTs: scriptSource,
          params: { drug: "celecoxib" },
          saveAs: { name: "Drug Audit", description: "v1" },
        },
      })
    );
    assert.equal(first.status, "success");
    assert.ok(typeof first.scriptId === "string" && first.scriptId.length > 0);

    // Re-running with the same saveAs.name updates in place instead of creating a duplicate card
    const second = parseText(
      await client.callTool({
        name: "charmdec_run_script",
        arguments: {
          workspaceId: ws.id,
          sourceTs: scriptSource,
          params: { drug: "metformin" },
          saveAs: { name: "Drug Audit", description: "v2" },
        },
      })
    );
    assert.equal(second.status, "success");
    assert.equal(second.scriptId, first.scriptId);

    const state = parseText(
      await client.callTool({
        name: "charmdec_get_workspace",
        arguments: { workspaceId: ws.id },
      })
    );
    assert.equal(state.scripts.length, 1);
    assert.equal(state.scripts[0].id, first.scriptId);
    assert.equal(state.scripts[0].name, "Drug Audit");
    assert.equal(state.scripts[0].description, "v2");
    assert.equal(state.scripts[0].runCount, 2);
  } finally {
    await client.close();
    await server.close();
    store.close();
  }
});
