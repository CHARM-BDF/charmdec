export interface ProtocolTemplateParam {
  name: string;
  description: string;
  defaultValue?: string;
}

export interface ProtocolTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  tools: string[];
  params: ProtocolTemplateParam[];
  defaultParams: Record<string, unknown>;
  sweepExamples?: Record<string, string>;
  sourceTs: string;
}

export const PROTOCOL_TEMPLATES: ProtocolTemplate[] = [
  {
    id: "drug-gene-audit",
    name: "Drug–Gene Mechanism & Literature Audit",
    category: "Repurposing",
    description:
      "Cross-checks a candidate drug's ChEMBL profile (max phase, mechanism, action type, MW) against PubMed articles co-mentioning the target gene.",
    tools: ["chembl__get-drug-details", "pubmed__search"],
    params: [
      {
        name: "drug",
        description: "Drug name or ChEMBL ID",
        defaultValue: "enzalutamide",
      },
      {
        name: "gene",
        description: "Target gene symbol",
        defaultValue: "TMPRSS2",
      },
    ],
    defaultParams: {
      drug: "enzalutamide",
      gene: "TMPRSS2",
    },
    sweepExamples: {
      drug: "enzalutamide, bicalutamide, darolutamide, apalutamide, camostat",
      gene: "AR, TMPRSS2, KLK3",
    },
    sourceTs: `export async function run(ctx: any, params: { drug: string; gene: string }) {
  // 1. OBSERVE + DECLARE in parallel across connected MCP servers
  const [drugInfo, papers] = await Promise.all([
    ctx
      .observe("chembl__get-drug-details", {
        drug_identifier: params.drug,
        include_activities: true,
        include_properties: true,
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
    ctx
      .declare("pubmed__search", {
        terms: [
          { term: params.drug },
          { term: params.gene, operator: "AND" },
        ],
        max_results: 15,
      })
      .catch(() => ({ id: -1, kind: "declared", value: null })),
  ]);

  // 2. DERIVE: pure capability-free QuickJS isolate (only explicit inputs allowed)
  const deriveInputs: Record<string, any> = {};
  if (drugInfo && drugInfo.value !== null) deriveInputs.drugInfo = drugInfo;
  if (papers && papers.value !== null) deriveInputs.papers = papers;

  if (Object.keys(deriveInputs).length === 0) {
    throw new Error("Neither ChEMBL nor PubMed returned valid evidence for this pair.");
  }

  const summary = await ctx.derive(
    "summarize-drug-gene",
    deriveInputs,
    ({ drugInfo, papers }) => {
      const dText = String(drugInfo || "");
      const pText = String(papers || "");
      const chemblMatch = dText.match(/\\*\\*ChEMBL ID\\*\\*:\\s*(\\S+)/);
      const phaseMatch = dText.match(/\\*\\*Max Phase\\*\\*:\\s*([^\\n]+)/);
      const mechMatch = dText.match(/\\*\\*Mechanism\\*\\*:\\s*([^\\n]+)/);
      const actionMatch = dText.match(/\\*\\*Action Type\\*\\*:\\s*([^\\n]+)/);
      const mwMatch = dText.match(/\\*\\*Molecular Weight\\*\\*:\\s*([^\\n]+)/);
      const pmids = Array.from(
        new Set(
          (pText.match(/\\*\\*PMID:\\*\\*\\s*(\\d+)/g) || []).map((m: string) =>
            m.replace(/\\*\\*PMID:\\*\\*\\s*/, "PMID:")
          )
        )
      );
      return {
        chemblId: chemblMatch ? chemblMatch[1] : "unknown",
        maxPhase: phaseMatch ? phaseMatch[1].trim() : "unknown",
        actionType: actionMatch ? actionMatch[1].trim() : "unknown",
        mechanism: mechMatch ? mechMatch[1].trim() : "unknown",
        molecularWeight: mwMatch ? mwMatch[1].trim() : "unknown",
        pmidCount: pmids.length,
        topPmids: pmids.slice(0, 5),
      };
    }
  );

  // 3. CLAIM: register a mechanically verified derived claim via JSONPath anchor
  const c1 = await ctx.claim({
    kind: "derived",
    statement: \`\${params.drug} (\${summary.value.chemblId}, \${summary.value.maxPhase}, \${summary.value.mechanism}) has \${summary.value.pmidCount} PubMed articles co-mentioning \${params.gene}.\`,
    evidence: summary,
    anchor: {
      type: "jsonpath",
      path: "$.chemblId",
      expected: summary.value.chemblId,
    },
    sourceIds: summary.value.topPmids,
  });

  return { ...summary.value, claim: c1.label };
}
`,
  },
  {
    id: "variant-domain-triage",
    name: "Variant Domain & Tissue Triage",
    category: "Variant Impact",
    description:
      "Maps an HGVS coding/protein variant onto UniProt functional domains, checks Human Protein Atlas tissue expression, and gathers variant-specific PubMed hits.",
    tools: [
      "variant-domain__map-variant-to-domains",
      "hpa__get-protein-by-gene",
      "pubmed__search",
    ],
    params: [
      {
        name: "gene",
        description: "Gene symbol (e.g. EGFR, NGLY1, SCN1A)",
        defaultValue: "EGFR",
      },
      {
        name: "transcriptId",
        description: "RefSeq transcript ID",
        defaultValue: "NM_005228.5",
      },
      {
        name: "proteinChange",
        description: "HGVS protein change (e.g. p.Leu858Arg, p.Arg401Ter)",
        defaultValue: "p.Leu858Arg",
      },
    ],
    defaultParams: {
      gene: "EGFR",
      transcriptId: "NM_005228.5",
      proteinChange: "p.Leu858Arg",
    },
    sweepExamples: {
      proteinChange: "p.Leu858Arg, p.Thr790Met, p.Gly719Ser, p.Leu861Gln",
      gene: "EGFR, BRAF, ERBB2",
    },
    sourceTs: `export async function run(
  ctx: any,
  params: { gene: string; transcriptId: string; proteinChange: string }
) {
  // 1. OBSERVE + DECLARE in parallel across domain mapping, tissue expression, and literature
  const [domainMap, hpa, papers] = await Promise.all([
    ctx
      .observe("variant-domain__map-variant-to-domains", {
        transcript_id: params.transcriptId,
        gene_symbol: params.gene,
        protein_change: params.proteinChange,
        output_format: "markdown",
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
    ctx
      .observe("hpa__get-protein-by-gene", {
        gene_symbol: params.gene,
        include_expression_data: true,
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
    ctx
      .declare("pubmed__search", {
        terms: [
          { term: params.gene },
          { term: params.proteinChange, operator: "AND" },
        ],
        max_results: 10,
      })
      .catch(() => ({ id: -1, kind: "declared", value: null })),
  ]);

  const deriveInputs: Record<string, any> = {};
  if (domainMap && domainMap.value !== null) deriveInputs.domainMap = domainMap;
  if (hpa && hpa.value !== null) deriveInputs.hpa = hpa;
  if (papers && papers.value !== null) deriveInputs.papers = papers;

  if (Object.keys(deriveInputs).length === 0) {
    throw new Error("All variant triage tools returned empty or error responses.");
  }

  // 2. DERIVE: strictly pure parser in fresh capability-free isolate
  const summary = await ctx.derive(
    "summarize-variant-triage",
    deriveInputs,
    ({ domainMap, hpa, papers }) => {
      const dText = String(domainMap || "");
      const hText = String(hpa || "");
      const pText = String(papers || "");

      const hasDomainImpact = /VARIANT IMPACTS FUNCTIONAL REGIONS/i.test(dText);
      const posMatch = dText.match(/\\*\\*UniProt Position\\*\\*:\\s*([^\\n]+)/);
      const aaMatch = dText.match(/\\*\\*Amino Acid Change\\*\\*:\\s*([^\\n]+)/);
      const aaChange = aaMatch ? aaMatch[1].trim() : "unknown";

      let variantClass = "unknown";
      if (aaChange !== "unknown") {
        if (/\\*|Ter|Stop/i.test(aaChange)) variantClass = "nonsense/premature-stop";
        else if (/fs/i.test(aaChange)) variantClass = "frameshift";
        else if (/=/.test(aaChange)) variantClass = "synonymous";
        else variantClass = "missense/in-frame";
      }

      const domainSectionMatch = dText.match(
        /#### Impacted Protein Domains[\\s\\S]*?(?=####|## |$)/
      );
      const domainSection = domainSectionMatch ? domainSectionMatch[0] : "";
      const impactedDomains = Array.from(
        new Set(
          (domainSection.match(/\\*\\*\\d+\\.\\s+([^\\n*]+)\\*\\*/g) || []).map(
            (m: string) =>
              m.replace(/^\\*\\*\\d+\\.\\s+/, "").replace(/\\*\\*$/, "").trim()
          )
        )
      );

      const tissueMatch = hText.match(/\\*\\*Tissue Expression\\*\\*:\\s*([^\\n]+)/);
      const diseaseMatch = hText.match(
        /\\*\\*Disease Involvement\\*\\*:\\s*([^\\n]+)/
      );

      const pmids = Array.from(
        new Set(
          (pText.match(/\\*\\*PMID:\\*\\*\\s*(\\d+)/g) || []).map((m: string) =>
            m.replace(/\\*\\*PMID:\\*\\*\\s*/, "PMID:")
          )
        )
      );

      return {
        domainImpact: hasDomainImpact ? "yes" : dText ? "no" : "unknown",
        variantClass,
        uniprotPosition: posMatch ? posMatch[1].trim() : "unknown",
        aaChange,
        impactedDomains: impactedDomains.slice(0, 5),
        tissueExpression: tissueMatch ? tissueMatch[1].trim() : "unknown",
        diseaseInvolvement: diseaseMatch ? diseaseMatch[1].trim() : "unknown",
        pmidCount: pmids.length,
        topPmids: pmids.slice(0, 5),
      };
    }
  );

  // 3. CLAIM: anchored to derived domainImpact field
  const domainNote =
    summary.value.impactedDomains.length > 0
      ? \`impacting \${summary.value.impactedDomains.join(", ")}\`
      : \`domain impact: \${summary.value.domainImpact}\`;

  const c1 = await ctx.claim({
    kind: "derived",
    statement: \`\${params.gene} \${params.proteinChange} (\${params.transcriptId}) maps to \${summary.value.uniprotPosition} (\${summary.value.variantClass}; \${domainNote}); HPA tissue expression: \${summary.value.tissueExpression}; \${summary.value.pmidCount} PubMed hits.\`,
    evidence: summary,
    anchor: {
      type: "jsonpath",
      path: "$.domainImpact",
      expected: summary.value.domainImpact,
    },
    sourceIds: summary.value.topPmids,
  });

  return { ...summary.value, claim: c1.label };
}
`,
  },
  {
    id: "target-modulator-mining",
    name: "Target Modulators & Network Context",
    category: "Target Mining",
    description:
      "Resolves a target gene's canonical CURIE, mines MediKanren drug and gene-regulator neighbors, pulls direct ChEMBL target drugs, and lists high-confidence STRING partners.",
    tools: [
      "id-finder__get-normalizer-info",
      "medik__get-everything",
      "chembl__search-targets",
      "string-db__get-protein-interactions",
    ],
    params: [
      {
        name: "gene",
        description: "Gene symbol (e.g. RHOBTB2, NGLY1, EGFR)",
        defaultValue: "RHOBTB2",
      },
    ],
    defaultParams: {
      gene: "RHOBTB2",
    },
    sweepExamples: {
      gene: "RHOBTB2, NGLY1, SCN1A, KCNQ2",
    },
    sourceTs: `export async function run(ctx: any, params: { gene: string }) {
  // 1. Resolve canonical CURIE first so MediKanren queries chain with explicit lineage
  const norm = await ctx
    .observe("id-finder__get-normalizer-info", { entities: params.gene })
    .catch(() => ({ id: -1, kind: "observed", value: null }));

  const normText = String(norm?.value || "");
  const curieMatch =
    normText.match(/"curie"\\s*:\\s*"([^"]+)"/) ||
    normText.match(/\\(ID:\\s*([^,\\s)]+)/);
  const resolvedCurie =
    curieMatch && curieMatch[1] && curieMatch[1] !== "Unknown"
      ? curieMatch[1].trim()
      : null;

  // 2. Fan out across MediKanren, ChEMBL targets, and STRING PPI in parallel
  const [medik, chembl, stringDb] = await Promise.all([
    resolvedCurie
      ? ctx
          .observe(
            "medik__get-everything",
            { entity: resolvedCurie },
            norm && norm.id >= 0 ? { from: [norm] } : {}
          )
          .catch(() => ({ id: -1, kind: "observed", value: null }))
      : Promise.resolve({ id: -1, kind: "observed", value: null }),
    ctx
      .observe("chembl__search-targets", {
        target_query: params.gene,
        organism: "Homo sapiens",
        include_drugs: true,
        max_results: 5,
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
    ctx
      .observe("string-db__get-protein-interactions", {
        protein: params.gene,
        species: 9606,
        required_score: 700,
        limit: 10,
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
  ]);

  const deriveInputs: Record<string, any> = {};
  if (norm && norm.value !== null) deriveInputs.norm = norm;
  if (medik && medik.value !== null) deriveInputs.medik = medik;
  if (chembl && chembl.value !== null) deriveInputs.chembl = chembl;
  if (stringDb && stringDb.value !== null) deriveInputs.stringDb = stringDb;

  if (Object.keys(deriveInputs).length === 0) {
    throw new Error("No target mining tools returned valid evidence.");
  }

  // 3. DERIVE: pure aggregation across KG, ChEMBL, and STRING
  const summary = await ctx.derive(
    "summarize-target-modulators",
    deriveInputs,
    ({ norm, medik, chembl, stringDb }) => {
      const nText = String(norm || "");
      const mText = String(medik || "");
      const cText = String(chembl || "");
      const sText = String(stringDb || "");

      const cm =
        nText.match(/"curie"\\s*:\\s*"([^"]+)"/) ||
        nText.match(/\\(ID:\\s*([^,\\s)]+)/);
      const curie = cm && cm[1] ? cm[1].trim() : "unknown";

      let medikLinks = 0;
      let medikDrugCount = 0;
      let topMedikDrugs: string[] = [];
      let topMedikGenes: string[] = [];

      const graphMatch = mText.match(/\`\`\`json\\s*([\\s\\S]*?)\\s*\`\`\`/);
      if (graphMatch) {
        try {
          const parsed = JSON.parse(graphMatch[1]);
          const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
          const links = Array.isArray(parsed.links) ? parsed.links : [];
          medikLinks = links.length;
          const drugs = nodes
            .filter((n: any) => n && n.entityType === "Drug" && !n.isStartingNode)
            .sort((a: any, b: any) => (b.connections || 0) - (a.connections || 0));
          const genes = nodes
            .filter((n: any) => n && n.entityType === "Gene" && !n.isStartingNode)
            .sort((a: any, b: any) => (b.connections || 0) - (a.connections || 0));
          medikDrugCount = drugs.length;
          topMedikDrugs = drugs.slice(0, 5).map((n: any) => String(n.name || n.id));
          topMedikGenes = genes.slice(0, 5).map((n: any) => String(n.name || n.id));
        } catch {
          // ignore malformed embedded JSON
        }
      }

      const targetMatch = cText.match(/\\*\\*[^*]*ChEMBL ID:\\*\\*\\s*\`(CHEMBL\\d+)\`/);
      const chemblTargetId = targetMatch ? targetMatch[1] : "none";
      const drugLines = cText.match(/- \\*\\*(CHEMBL\\d+)\\*\\*:\\s*([^\\n]+)/g) || [];
      const chemblDrugs = Array.from(
        new Set(
          drugLines.map((line: string) =>
            line.replace(/^- \\*\\*/, "").replace(/\\*\\*:/, ":").trim()
          )
        )
      );

      const queryProteinMatch = sText.match(
        /# Protein Interaction Network for ([^\\n]+)/
      );
      const queryProteinLower = queryProteinMatch
        ? queryProteinMatch[1].trim().toLowerCase()
        : "";
      const stringLines =
        sText.match(/- ([^\\s]+) interacts with ([^\\s]+) \\(Confidence: [^,]+, Score: ([0-9.]+)\\)/g) ||
        [];
      const partnersSet = new Set<string>();
      for (const line of stringLines) {
        const pm = line.match(/- ([^\\s]+) interacts with ([^\\s]+) /);
        if (pm) {
          if (pm[1].toLowerCase() !== queryProteinLower) partnersSet.add(pm[1]);
          if (pm[2].toLowerCase() !== queryProteinLower) partnersSet.add(pm[2]);
        }
      }
      const stringPartners = Array.from(partnersSet).slice(0, 6);

      return {
        curie,
        chemblTargetId,
        chemblDrugCount: chemblDrugs.length,
        chemblDrugs: chemblDrugs.slice(0, 5),
        medikLinks,
        medikDrugCount,
        topMedikDrugs,
        topMedikGenes,
        stringPartnerCount: stringLines.length,
        topStringPartners: stringPartners,
      };
    }
  );

  // 4. CLAIM: anchored to resolved canonical CURIE
  const c1 = await ctx.claim({
    kind: "derived",
    statement: \`\${params.gene} (\${summary.value.curie}) has \${summary.value.chemblDrugCount} direct ChEMBL target drug record(s), \${summary.value.medikDrugCount} MediKanren drug neighbor(s) across \${summary.value.medikLinks} KG link(s), and \${summary.value.stringPartnerCount} high-confidence STRING interaction(s).\`,
    evidence: summary,
    anchor: {
      type: "jsonpath",
      path: "$.curie",
      expected: summary.value.curie,
    },
  });

  return { ...summary.value, claim: c1.label };
}
`,
  },
  {
    id: "translational-trial-sweep",
    name: "Clinical Translation & Trial Sweep",
    category: "Translation",
    description:
      "Audits a repurposing candidate for human translation readiness: ChEMBL approval phase, molecular weight, ClinicalTrials.gov total & stopped studies, and indication PubMed hits.",
    tools: [
      "chembl__get-drug-details",
      "clinical-trials__search-trials",
      "pubmed__search",
    ],
    params: [
      {
        name: "drug",
        description: "Candidate drug name or ChEMBL ID",
        defaultValue: "celecoxib",
      },
      {
        name: "condition",
        description: "Disease or phenotype for trials & literature",
        defaultValue: "epilepsy",
      },
    ],
    defaultParams: {
      drug: "celecoxib",
      condition: "epilepsy",
    },
    sweepExamples: {
      drug: "celecoxib, metformin, rapamycin, lithium, valproic acid",
      condition: "epilepsy, developmental delay, ataxia",
    },
    sourceTs: `export async function run(
  ctx: any,
  params: { drug: string; condition: string }
) {
  // 1. OBSERVE + DECLARE in parallel across ChEMBL, ClinicalTrials.gov, and PubMed
  const [drugInfo, trials, papers] = await Promise.all([
    ctx
      .observe("chembl__get-drug-details", {
        drug_identifier: params.drug,
        include_activities: false,
        include_properties: true,
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
    ctx
      .observe("clinical-trials__search-trials", {
        intervention: params.drug,
        condition: params.condition,
        skip_validation: true,
        max_results: 25,
      })
      .catch(() => ({ id: -1, kind: "observed", value: null })),
    ctx
      .declare("pubmed__search", {
        terms: [
          { term: params.drug },
          { term: params.condition, operator: "AND" },
        ],
        max_results: 15,
      })
      .catch(() => ({ id: -1, kind: "declared", value: null })),
  ]);

  const deriveInputs: Record<string, any> = {};
  if (drugInfo && drugInfo.value !== null) deriveInputs.drugInfo = drugInfo;
  if (trials && trials.value !== null) deriveInputs.trials = trials;
  if (papers && papers.value !== null) deriveInputs.papers = papers;

  if (Object.keys(deriveInputs).length === 0) {
    throw new Error("No translation audit tools returned valid evidence.");
  }

  // 2. DERIVE: summarize clinical readiness signals cleanly for Batch Sweep tables
  const summary = await ctx.derive(
    "summarize-clinical-translation",
    deriveInputs,
    ({ drugInfo, trials, papers }) => {
      const dText = String(drugInfo || "");
      const tText = String(trials || "");
      const pText = String(papers || "");

      const chemblMatch = dText.match(/\\*\\*ChEMBL ID\\*\\*:\\s*(\\S+)/);
      const phaseMatch = dText.match(/\\*\\*Max Phase\\*\\*:\\s*([^\\n]+)/);
      const mwMatch = dText.match(/\\*\\*Molecular Weight\\*\\*:\\s*([^\\n]+)/);
      const actionMatch = dText.match(/\\*\\*Action Type\\*\\*:\\s*([^\\n]+)/);

      const totalMatch = tText.match(/\\*\\*Total Studies Found:\\*\\*\\s*(\\d+)/);
      const nctIds = Array.from(
        new Set(
          (tText.match(/\\*\\*NCT ID:\\*\\*\\s*(NCT\\d+)/g) || []).map((m: string) =>
            m.replace(/\\*\\*NCT ID:\\*\\*\\s*/, "")
          )
        )
      );
      const stoppedMatches =
        tText.match(
          /\\*\\*Status:\\*\\*\\s*(?:TERMINATED|WITHDRAWN|SUSPENDED)/gi
        ) || [];

      const pmids = Array.from(
        new Set(
          (pText.match(/\\*\\*PMID:\\*\\*\\s*(\\d+)/g) || []).map((m: string) =>
            m.replace(/\\*\\*PMID:\\*\\*\\s*/, "PMID:")
          )
        )
      );

      return {
        chemblId: chemblMatch ? chemblMatch[1] : "unknown",
        maxPhase: phaseMatch ? phaseMatch[1].trim() : "unknown",
        molecularWeight: mwMatch ? mwMatch[1].trim() : "unknown",
        actionType: actionMatch ? actionMatch[1].trim() : "unknown",
        trialsTotal: totalMatch ? Number(totalMatch[1]) : nctIds.length,
        trialsStopped: stoppedMatches.length,
        nctIds: nctIds.slice(0, 5),
        pmidCount: pmids.length,
        topPmids: pmids.slice(0, 5),
      };
    }
  );

  // 3. CLAIM: anchored to derived maxPhase
  const sourceIds = [...summary.value.nctIds, ...summary.value.topPmids];
  const c1 = await ctx.claim({
    kind: "derived",
    statement: \`\${params.drug} (\${summary.value.chemblId}, \${summary.value.maxPhase}, MW \${summary.value.molecularWeight}) has \${summary.value.trialsTotal} ClinicalTrials.gov study/studies (\${summary.value.trialsStopped} stopped/withdrawn) and \${summary.value.pmidCount} PubMed hits for \${params.condition}.\`,
    evidence: summary,
    anchor: {
      type: "jsonpath",
      path: "$.maxPhase",
      expected: summary.value.maxPhase,
    },
    sourceIds,
  });

  return { ...summary.value, claim: c1.label };
}
`,
  },
];

export const DEFAULT_PROTOCOL_TEMPLATE = PROTOCOL_TEMPLATES[0];

export function findProtocolTemplateById(
  id: string
): ProtocolTemplate | undefined {
  return PROTOCOL_TEMPLATES.find(t => t.id === id);
}

export function templateToSavePayload(template: ProtocolTemplate): {
  name: string;
  description: string;
  params: ProtocolTemplateParam[];
  sourceTs: string;
} {
  return {
    name: template.name,
    description: template.description,
    params: template.params.map(p => ({ ...p })),
    sourceTs: template.sourceTs,
  };
}
