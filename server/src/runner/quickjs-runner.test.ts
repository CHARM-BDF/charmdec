import { test } from "node:test";
import assert from "node:assert/strict";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { executeEpistemicScript, type ToolExecutor } from "./quickjs-runner.js";

function createMockTools(): ToolExecutor {
  return {
    getToolMetadata(name: string) {
      if (name.startsWith("pubmed__")) return { toolClass: "literature", effect: "read" };
      if (name.startsWith("python__")) return { toolClass: "compute", effect: "read" };
      if (name.startsWith("danger__")) return { toolClass: "observation", effect: "write" };
      if (name.startsWith("unknown__")) return { toolClass: "unclassified", effect: "read" };
      return { toolClass: "observation", effect: "read" };
    },
    async callTool(name: string, args: Record<string, unknown>) {
      if (name === "id-finder__normalize") {
        return {
          text: JSON.stringify({ gene: args.gene, curie: "NCBIGene:554" }),
          isError: false,
          isEmpty: false,
        };
      }
      if (name === "chembl__activities") {
        return {
          text: JSON.stringify({
            target: args.curie,
            hits: [
              { drug: "Tolvaptan", ic50_nm: 0.42 },
              { drug: "Conivaptan", ic50_nm: 1.8 },
              { drug: "WeakHit", ic50_nm: 950.0 },
            ],
          }),
          isError: false,
          isEmpty: false,
        };
      }
      if (name === "pubmed__search") {
        return {
          text: JSON.stringify({
            pmid: "PMID:99887766",
            abstract: "Tolvaptan acts as a potent AVPR2 antagonist in vitro.",
          }),
          isError: false,
          isEmpty: false,
        };
      }
      return { text: "[]", isError: false, isEmpty: true };
    },
  };
}

test("Epistemic Code-Mode script runs parallel observe/declare -> isolated derive -> exact anchored claims", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Code-Mode Test");
    const res = await executeEpistemicScript(store, createMockTools(), {
      workspaceId: ws.id,
      params: { gene: "AVPR2" },
      sourceTs: `
        export async function run(ctx: any, params: { gene: string }) {
          const norm = await ctx.observe("id-finder__normalize", { gene: params.gene });
          const [acts, paper] = await Promise.all([
            ctx.observe("chembl__activities", { curie: norm.value.curie }, { from: [norm] }),
            ctx.declare("pubmed__search", { query: params.gene }, { from: [norm] }),
          ]);

          const potent = await ctx.derive("filter-potent", { acts }, ({ acts }) =>
            acts.hits.filter((h: any) => h.ic50_nm < 10)
          );

          const c0 = await ctx.claim({
            kind: "derived",
            statement: "Top potent hit is Tolvaptan (IC50 0.42 nM)",
            evidence: potent,
            anchor: { type: "jsonpath", path: "$[0].drug", expected: "Tolvaptan" },
          });

          const c1 = await ctx.claim({
            kind: "declared",
            statement: "Literature reports Tolvaptan as potent AVPR2 antagonist",
            evidence: paper,
            anchor: { type: "span", quote: "potent AVPR2 antagonist" },
            sourceIds: ["PMID:99887766"],
          });

          const c2 = await ctx.claim({
            kind: "marked",
            statement: "Tolvaptan is the strongest repurposing candidate for AVPR2",
            premises: [c0, c1],
            reasoning: "Combines sub-nanomolar IC50 with literature antagonist activity",
          });

          return { topDrug: potent.value[0].drug, claims: [c0.label, c1.label, c2.label] };
        }
      `,
    });

    assert.equal(res.status, "success", res.error);
    assert.deepEqual(res.output, { topDrug: "Tolvaptan", claims: ["C1", "C2", "C3"] });
    assert.equal(res.evidenceIds.length, 4);
    assert.equal(res.claimIds.length, 3);

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap.claims[0].status, "certified");
    assert.equal(snap.claims[0].effectiveKind, "derived");
    assert.equal(snap.claims[1].status, "certified");
    assert.equal(snap.claims[1].effectiveKind, "declared");
    assert.equal(snap.claims[2].status, "inferred");
    assert.equal(snap.claims[2].effectiveKind, "marked");

    // Retracting E1 (norm) cascades through derivedFrom -> E2 -> E4 (potent) -> C1 (rejected) -> C3 (premise_failed)!
    const afterRetract = store.retractEvidence(ws.id, 0);
    assert.equal(afterRetract.evidence[3].status, "retracted");
    assert.equal(afterRetract.claims[0].status, "rejected");
    assert.equal(afterRetract.claims[2].status, "premise_failed");
  } finally {
    store.close();
  }
});

test("Security: QuickJS-WASM blocks host access, infinite loops, derive closure smuggling, and anti-laundering", async () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Security Test");
    const tools = createMockTools();

    // 1. No ambient host access (process, fetch, require, Function escape)
    const r1 = await executeEpistemicScript(store, tools, {
      workspaceId: ws.id,
      sourceTs: `
        async function run() {
          const hasProcess = typeof process !== "undefined";
          const hasFetch = typeof fetch !== "undefined";
          const hasRequire = typeof require !== "undefined";
          let escaped = false;
          try {
            const p = (function(){}).constructor("return typeof process")();
            escaped = p !== "undefined";
          } catch {}
          return { hasProcess, hasFetch, hasRequire, escaped };
        }
      `,
    });
    assert.equal(r1.status, "success");
    assert.deepEqual(r1.output, {
      hasProcess: false,
      hasFetch: false,
      hasRequire: false,
      escaped: false,
    });

    // 2. Infinite loop terminated cleanly by interrupt handler
    const r2 = await executeEpistemicScript(store, tools, {
      workspaceId: ws.id,
      timeoutMs: 250,
      sourceTs: `
        async function run() {
          while (true) {}
        }
      `,
    });
    assert.equal(r2.status, "error");
    assert.match(r2.error || "", /interrupted|timed out/i);

    // 3. ctx.derive runs in a fresh isolate — cannot capture outer secret variables or call ctx.observe
    const r3 = await executeEpistemicScript(store, tools, {
      workspaceId: ws.id,
      sourceTs: `
        async function run(ctx) {
          const norm = await ctx.observe("id-finder__normalize", { gene: "TP53" });
          const secret = "smuggled";
          return await ctx.derive("smuggle", { norm }, ({ norm }) => secret + norm.curie);
        }
      `,
    });
    assert.equal(r3.status, "error");
    assert.match(r3.error || "", /['"]?secret['"]? is not defined/i);

    // 4. Anti-laundering & read-only enforcement on ctx.observe
    const r4 = await executeEpistemicScript(store, tools, {
      workspaceId: ws.id,
      sourceTs: `
        async function run(ctx) {
          return await ctx.observe("python__execute_python", { code: "print(1)" });
        }
      `,
    });
    assert.equal(r4.status, "error");
    assert.match(r4.error || "", /Anti-laundering/i);

    const r5 = await executeEpistemicScript(store, tools, {
      workspaceId: ws.id,
      sourceTs: `
        async function run(ctx) {
          return await ctx.observe("danger__delete_db", {});
        }
      `,
    });
    assert.equal(r5.status, "error");
    assert.match(r5.error || "", /blocked from autonomous/i);

    // 5. ctx.derivePython executes through injected executor with mechanical derivedFrom link
    const r6 = await executeEpistemicScript(store, tools, {
      workspaceId: ws.id,
      pythonExecutor: async (inputs, code) => {
        assert.ok("norm" in inputs);
        assert.match(code, /RESULT/);
        return {
          value: { p_value: 0.0021 },
          text: '{"p_value":0.0021}',
          artifacts: [],
        };
      },
      sourceTs: `
        async function run(ctx) {
          const norm = await ctx.observe("id-finder__normalize", { gene: "BRCA1" });
          const py = await ctx.derivePython("stats", { norm }, "RESULT = {'p_value': 0.0021}");
          return py.value;
        }
      `,
    });
    assert.equal(r6.status, "success", r6.error);
    assert.deepEqual(r6.output, { p_value: 0.0021 });

    // 6. Blocked tools / servers in settings cannot be called from scripts
    let blockedCalls = 0;
    const trackingTools: ToolExecutor = {
      getToolMetadata: name => tools.getToolMetadata(name),
      callTool: async (name, args) => {
        blockedCalls++;
        return tools.callTool(name, args);
      },
    };
    const settings = store.loadSettings();
    store.saveSettings({
      ...settings,
      blockedTools: ["id-finder__normalize"],
      blockedServers: ["pubmed"],
    });

    const r7 = await executeEpistemicScript(store, trackingTools, {
      workspaceId: ws.id,
      sourceTs: `
        async function run(ctx) {
          return await ctx.observe("id-finder__normalize", { gene: "TP53" });
        }
      `,
    });
    assert.equal(r7.status, "error");
    assert.match(r7.error || "", /blocked in settings/i);

    const r8 = await executeEpistemicScript(store, trackingTools, {
      workspaceId: ws.id,
      sourceTs: `
        async function run(ctx) {
          return await ctx.declare("pubmed__search", { query: "TP53" });
        }
      `,
    });
    assert.equal(r8.status, "error");
    assert.match(r8.error || "", /blocked in settings/i);
    assert.equal(blockedCalls, 0);
  } finally {
    store.close();
  }
});
