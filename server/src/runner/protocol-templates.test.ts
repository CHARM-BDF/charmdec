import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SqliteLedgerStore } from "../store/sqlite-store.js";
import { executeEpistemicScript, type ToolExecutor } from "./quickjs-runner.js";

interface LoadedTemplate {
  id: string;
  name: string;
  defaultParams: Record<string, unknown>;
  sourceTs: string;
}

async function loadStarterTemplates(): Promise<LoadedTemplate[]> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const templatesPath = path.resolve(
    here,
    "../../../web/src/lib/protocol-templates.ts"
  );
  const url = pathToFileURL(templatesPath).href;
  const mod = (await import(url)) as { PROTOCOL_TEMPLATES: LoadedTemplate[] };
  return mod.PROTOCOL_TEMPLATES;
}

function createRealisticMockTools(opts?: { failTool?: string }): ToolExecutor {
  return {
    getToolMetadata(name: string) {
      if (name.startsWith("pubmed__")) {
        return { toolClass: "literature", effect: "read" };
      }
      return { toolClass: "observation", effect: "read" };
    },
    async callTool(name: string, args: Record<string, unknown>) {
      if (opts?.failTool === name) {
        return {
          text: `Upstream error calling ${name}`,
          isError: true,
          isEmpty: true,
        };
      }

      if (name === "chembl__get-drug-details") {
        const drug = String(args.drug_identifier || "DRUG").toUpperCase();
        return {
          text: [
            `# Drug Details: ${drug}`,
            "",
            `**Name**: ${drug}`,
            "**ChEMBL ID**: CHEMBL118",
            "**Max Phase**: Phase 4",
            "**Molecular Weight**: 381.37 Da",
            "**Formula**: C17H14F3N3O2S",
            "**Synonyms**: Celebrex",
            "---",
            "",
            "## Mechanisms of Action (1)",
            "",
            "**Drug**: CHEMBL118",
            "**Target**: CHEMBL230",
            "**Mechanism**: Cyclooxygenase-2 inhibitor",
            "**Action Type**: INHIBITOR",
            "**References**: https://example.org",
            "---",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "pubmed__search") {
        return {
          text: [
            "# Search Results",
            "",
            "## Repurposing study one",
            "**Year:** 2024 | **PMID:** 39111222",
            "",
            "Abstract body one.",
            "",
            "---",
            "",
            "## Repurposing study two",
            "**Year:** 2023 | **PMID:** 37888999",
            "",
            "Abstract body two.",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "variant-domain__map-variant-to-domains") {
        return {
          text: [
            "## Variant Position Mapping",
            "",
            "- **Original Position**: 858 (NP_005219.2)",
            "- **UniProt Position**: 858 (P00533)",
            "- **Amino Acid Change**: L → R",
            "",
            "## Domain Impact Analysis",
            "",
            "### ✅ VARIANT IMPACTS FUNCTIONAL REGIONS",
            "",
            "#### Impacted Protein Domains (1)",
            "",
            "**1. Protein kinase**",
            "- Domain Range: 712 - 979",
            "- Variant Position: 858",
            "- Evidence: PROSITE",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "hpa__get-protein-by-gene") {
        return {
          text: [
            "# Human Protein Atlas Data",
            "",
            "**EGFR**: Epidermal growth factor receptor",
            "",
            "**Tissue Expression**: Low tissue specificity",
            "**Disease Involvement**: Lung adenocarcinoma, Glioma",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "id-finder__get-normalizer-info") {
        return {
          text: [
            "Found matches: RHOBTB2 (ID: HGNC:18756, Type: biolink:Gene)",
            "",
            JSON.stringify([
              {
                input: "RHOBTB2",
                category: "biolink:Gene",
                curie: "HGNC:18756",
                name: "RHOBTB2",
              },
            ]),
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "medik__get-everything") {
        const graph = {
          nodes: [
            {
              id: "HGNC:18756",
              name: "RHOBTB2",
              entityType: "Gene",
              group: 2,
              isStartingNode: true,
              val: 10,
              connections: 2,
            },
            {
              id: "HGNC:3113",
              name: "E2F1",
              entityType: "Gene",
              group: 2,
              isStartingNode: false,
              val: 10,
              connections: 5,
            },
            {
              id: "DRUGBANK:DB00482",
              name: "Celecoxib",
              entityType: "Drug",
              group: 1,
              isStartingNode: false,
              val: 10,
              connections: 3,
            },
          ],
          links: [
            {
              source: "HGNC:3113",
              target: "HGNC:18756",
              label: "affects",
              value: 1,
              evidence: ["PMID:12345678"],
            },
          ],
          filteredCount: 0,
          filteredNodeCount: 0,
        };
        return {
          text: `# Knowledge Graph: HGNC:18756\n\n## Graph Data\n\`\`\`json\n${JSON.stringify(graph, null, 2)}\n\`\`\``,
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "chembl__search-targets") {
        return {
          text: [
            "# 🎯 ChEMBL Target Search Results",
            "",
            "## 🧬 Rho-related BTB domain-containing protein 2",
            "**🆔 ChEMBL ID:** `CHEMBL4295900`",
            "",
            "# 💊 Drugs Targeting These Proteins",
            "",
            "- **CHEMBL118**: Cyclooxygenase-2 inhibitor (INHIBITOR)",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "string-db__get-protein-interactions") {
        return {
          text: [
            "# Protein Interaction Network for RHOBTB2",
            "",
            "## Summary of Interactions",
            "- RHOBTB2 interacts with CUL3 (Confidence: Highest, Score: 0.992)",
            "- RHOBTB2 interacts with E2F1 (Confidence: High, Score: 0.812)",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      if (name === "clinical-trials__search-trials") {
        return {
          text: [
            "# Clinical Trials Search Results",
            "",
            "**Total Studies Found:** 2",
            "",
            "**Title:** Celecoxib Adjunctive Study",
            "**NCT ID:** NCT01112222",
            "**Status:** COMPLETED",
            "---",
            "**Title:** Stopped Safety Trial",
            "**NCT ID:** NCT03334444",
            "**Status:** TERMINATED",
            "---",
          ].join("\n"),
          isError: false,
          isEmpty: false,
        };
      }

      return { text: "[]", isError: false, isEmpty: true };
    },
  };
}

test("All starter protocol templates execute cleanly in QuickJS-WASM and certify derived claims", async () => {
  const templates = await loadStarterTemplates();
  assert.ok(templates.length >= 4);

  const store = new SqliteLedgerStore(":memory:");
  try {
    for (const tpl of templates) {
      const ws = store.createWorkspace(`Template ${tpl.id}`);
      const res = await executeEpistemicScript(store, createRealisticMockTools(), {
        workspaceId: ws.id,
        sourceTs: tpl.sourceTs,
        params: tpl.defaultParams,
      });

      assert.equal(
        res.status,
        "success",
        `Template "${tpl.id}" failed: ${res.error}`
      );
      assert.ok(
        res.evidenceIds.length >= 2,
        `Template "${tpl.id}" should record tool + derive evidence`
      );
      assert.equal(
        res.claimIds.length,
        1,
        `Template "${tpl.id}" should emit 1 derived claim`
      );

      const ledger = store.getLedger(ws.id);
      const claim = ledger.claims[res.claimIds[0]];
      assert.equal(claim.effectiveKind, "derived");
      assert.equal(
        claim.status,
        "certified",
        `Template "${tpl.id}" claim should be certified, got ${claim.status}`
      );

      const out = res.output as Record<string, unknown>;
      assert.equal(out.claim, "C1");

      if (tpl.id === "drug-gene-audit") {
        assert.equal(out.chemblId, "CHEMBL118");
        assert.equal(out.maxPhase, "Phase 4");
        assert.equal(out.pmidCount, 2);
      } else if (tpl.id === "variant-domain-triage") {
        assert.equal(out.domainImpact, "yes");
        assert.equal(out.variantClass, "missense/in-frame");
        assert.deepEqual(out.impactedDomains, ["Protein kinase"]);
        assert.equal(out.pmidCount, 2);
      } else if (tpl.id === "target-modulator-mining") {
        assert.equal(out.curie, "HGNC:18756");
        assert.equal(out.medikDrugCount, 1);
        assert.deepEqual(out.topMedikDrugs, ["Celecoxib"]);
        assert.deepEqual(out.topMedikGenes, ["E2F1"]);
        assert.equal(out.chemblDrugCount, 1);
        assert.equal(out.stringPartnerCount, 2);
        assert.deepEqual(out.topStringPartners, ["CUL3", "E2F1"]);
      } else if (tpl.id === "translational-trial-sweep") {
        assert.equal(out.chemblId, "CHEMBL118");
        assert.equal(out.maxPhase, "Phase 4");
        assert.equal(out.trialsTotal, 2);
        assert.equal(out.trialsStopped, 1);
        assert.deepEqual(out.nctIds, ["NCT01112222", "NCT03334444"]);
        assert.equal(out.pmidCount, 2);
      }
    }
  } finally {
    store.close();
  }
});

test("Starter protocol degrades gracefully on single-tool failure while still logging error evidence", async () => {
  const templates = await loadStarterTemplates();
  const sweepTpl = templates.find(t => t.id === "translational-trial-sweep");
  assert.ok(sweepTpl);

  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("Partial Failure Test");
    const res = await executeEpistemicScript(
      store,
      createRealisticMockTools({ failTool: "clinical-trials__search-trials" }),
      {
        workspaceId: ws.id,
        sourceTs: sweepTpl.sourceTs,
        params: sweepTpl.defaultParams,
      }
    );

    assert.equal(res.status, "success", res.error);
    const ledger = store.getLedger(ws.id);
    // The failed clinical-trials tool is still recorded honestly as an error gap in the ledger
    assert.ok(
      ledger.evidence.some(ev => ev.status === "error"),
      "Failed tool must remain recorded as error evidence"
    );
    // And the derived claim over the surviving valid tools still certifies cleanly
    assert.equal(ledger.claims[res.claimIds[0]].status, "certified");
    assert.equal((res.output as Record<string, unknown>).trialsTotal, 0);
  } finally {
    store.close();
  }
});
