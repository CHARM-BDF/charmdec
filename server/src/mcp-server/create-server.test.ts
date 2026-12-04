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
