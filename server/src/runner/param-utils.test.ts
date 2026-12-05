import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  isCorruptedObjectDefault,
  serializeScriptParamDefault,
} from "./param-utils.js";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { WorkspaceEventBus } from "../events/bus.js";
import { MCPManager } from "../mcp/manager.js";
import { createCharmDecMcpServer } from "../mcp-server/create-server.js";

test("serializeScriptParamDefault preserves structured objects/arrays as JSON instead of [object Object]", () => {
  const variants = [
    { variant: "p.C61G", rsid: "rs28897672" },
    { variant: "p.M1775R", rsid: "rs41293463" },
  ];
  assert.equal(serializeScriptParamDefault("enzalutamide"), "enzalutamide");
  assert.equal(serializeScriptParamDefault(42), "42");
  assert.equal(serializeScriptParamDefault(true), "true");
  assert.equal(serializeScriptParamDefault(null), "");
  assert.deepEqual(
    JSON.parse(serializeScriptParamDefault(variants)),
    variants
  );
  assert.equal(
    isCorruptedObjectDefault(
      "[object Object],[object Object],[object Object],[object Object],[object Object]"
    ),
    true
  );
  assert.equal(isCorruptedObjectDefault("enzalutamide"), false);
});

test("getWorkspaceSnapshot heals legacy [object Object] defaultValue from scriptRuns", () => {
  const store = new SqliteLedgerStore(":memory:");
  const ws = store.createWorkspace("BRCA1 Variant Audit");
  const variants = [
    { variant: "p.C61G" },
    { variant: "p.M1775R" },
    { variant: "p.R1699Q" },
    { variant: "p.A1708V" },
    { variant: "p.P871L" },
  ];

  const saved = store.saveScript({
    workspaceId: ws.id,
    name: "BRCA1 Variant Triage",
    description: "Legacy script with corrupted defaultValue",
    params: [
      {
        name: "variants",
        description: "variants",
        defaultValue:
          "[object Object],[object Object],[object Object],[object Object],[object Object]",
      },
    ],
    sourceTs: "export async function run(ctx, params) { return params; }",
  });

  store.recordScriptRun({
    workspaceId: ws.id,
    scriptId: saved.id,
    sourceTs: saved.sourceTs,
    params: { variants },
    status: "success",
    outputJson: JSON.stringify({ variantCount: 5, rows: variants }),
    evidenceIds: [],
    claimIds: [],
    durationMs: 12,
  });

  const snap = store.getWorkspaceSnapshot(ws.id);
  assert.ok(snap);
  assert.equal(snap.scripts.length, 1);
  assert.equal(snap.scripts[0].params[0].name, "variants");
  assert.deepEqual(
    JSON.parse(snap.scripts[0].params[0].defaultValue || "[]"),
    variants
  );
});

test("charmdec_run_script saveAs stores JSON defaultValue for array-of-objects params", async () => {
  const store = new SqliteLedgerStore(":memory:");
  const bus = new WorkspaceEventBus();
  const mcp = new MCPManager("/tmp/nonexistent", { version: 1, servers: {} });
  const server = createCharmDecMcpServer({ store, mcp, bus });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client(
    { name: "test-agent", version: "0.1.0" },
    { capabilities: {} }
  );
  await client.connect(clientTransport);

  try {
    const ws = store.createWorkspace("Variant Test");
    const variants = [
      { variant: "p.C61G", rsid: "rs28897672" },
      { variant: "p.P871L", rsid: "rs799917" },
    ];
    const res = await client.callTool({
      name: "charmdec_run_script",
      arguments: {
        workspaceId: ws.id,
        sourceTs: `export async function run(ctx: any, params: { variants: Array<{ variant: string }> }) {
          return { count: params.variants.length, rows: params.variants };
        }`,
        params: { variants },
        saveAs: {
          name: "Variant Triage",
          description: "Test structured params",
        },
      },
    });
    const blocks = res.content as Array<{ type: string; text?: string }>;
    const body = JSON.parse(blocks[0].text || "{}");
    assert.equal(body.status, "success");

    const snap = store.getWorkspaceSnapshot(ws.id);
    assert.ok(snap);
    assert.equal(snap.scripts.length, 1);
    const defaultVal = snap.scripts[0].params[0].defaultValue;
    assert.ok(defaultVal && !defaultVal.includes("[object Object]"));
    assert.deepEqual(JSON.parse(defaultVal), variants);
  } finally {
    await client.close();
    await server.close();
  }
});
