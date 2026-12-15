import type {
  HydratedClaim,
  HydratedEvidence,
  WorkspaceSnapshot,
} from "../types.js";

export type EigeniusOntologyMode = "prov" | "reflection";

export interface PreparePromotionOptions {
  /** Optional explicit 0-based claim IDs to promote (default: all eligible certified claims). */
  claimIds?: number[];
  /** Include `inferred` claims in addition to `certified` (default: false). */
  includeInferred?: boolean;
  /** Include claims that currently have an open `disputed` annotation (default: false). */
  includeDisputed?: boolean;
  /** Optional Eigenius IRI namespace prefix (default: `urn:eigenius:charmdec:<wsSlug>`). */
  namespace?: string;
  /** Optional docId for `eigenius_formalize_document` (default: `charmdec-<wsSlug>`). */
  docId?: string;
  /**
   * Which Eigenius bootstrap provenance ontology the target kernel uses:
   * - `"prov"`: newer `urn:eigenius:prov:*` ontology (`Agent`, `Activity`, `Source`, `*Trace`)
   * - `"reflection"`: `urn:eigenius:reflection:*` ontology (`ObservedResource`, `DeclaredResource`)
   * Default: `"reflection"` (matches currently seeded Docker stacks; pass `"prov"` for `prov`-seeded chains).
   */
  ontologyMode?: EigeniusOntologyMode;
}

export interface PromotionManifestEntry {
  targetType: "evidence" | "claim";
  targetId: string;
  label: string;
  resourceIri: string;
  traceIri: string;
  kind: string;
}

export interface ExcludedPromotionItem {
  label: string;
  reason: string;
}

export interface EigeniusPromotionBundle {
  namespace: string;
  docId: string;
  summary: {
    includedClaims: number;
    includedEvidence: number;
    includedReferences: number;
    excludedClaims: number;
    resourceCount: number;
  };
  manifest: PromotionManifestEntry[];
  excluded: ExcludedPromotionItem[];
  formalizationDocument: {
    docId: string;
    ns: string;
    sourcePath: string;
    sourceText: string;
  };
  eigonJson: Array<Record<string, unknown>>;
  eigonJsonString: string;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "workspace"
  );
}

function extractPmidsAndDois(claim: HydratedClaim): {
  pmids: string[];
  dois: string[];
} {
  const pmids = new Set<string>();
  const dois = new Set<string>();

  const scan = (text: string) => {
    for (const m of text.matchAll(/\bPMID[:\s#-]*(\d{5,9})\b/gi)) {
      pmids.add(m[1]);
    }
    for (const m of text.matchAll(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/g)) {
      dois.add(m[1].replace(/[.,;)]+$/, ""));
    }
  };

  for (const sid of claim.meta.sourceIds || []) scan(sid);
  // Also scan statement for explicit `PMID:12345678` references
  scan(claim.meta.statement);

  return { pmids: [...pmids], dois: [...dois] };
}

/**
 * Deterministically builds a promotion bundle from a CharmDec workspace snapshot
 * conforming strictly to Eigenius's bootstrap `prov` and `reference` ontologies
 * (without falsely claiming `Verified` warrant — Eigenius itself computes warrant
 * via `eigenius_formalize_document` / kernel justification / Lean 4 institutions).
 */
export function buildEigeniusPromotionBundle(
  snapshot: WorkspaceSnapshot,
  opts: PreparePromotionOptions = {}
): EigeniusPromotionBundle {
  const shortWsId = snapshot.workspace.id.slice(0, 8);
  const wsSlug = `${sanitizeSlug(snapshot.workspace.name)}-${shortWsId}`;
  const ns = (opts.namespace || `urn:eigenius:charmdec:${wsSlug}`).replace(
    /:+$/,
    ""
  );
  const docId = opts.docId || `charmdec-${wsSlug}`;

  const claimsById = new Map<number, HydratedClaim>();
  for (const c of snapshot.claims) claimsById.set(c.id, c);

  const evById = new Map<number, HydratedEvidence>();
  for (const e of snapshot.evidence) evById.set(e.id, e);

  // Identify open disputed targets (accept both 0-based numeric indices and 1-based "C#" / "E#" labels)
  const parseTargetIndex = (raw: string, prefix: "C" | "E"): number | null => {
    const trimmed = String(raw ?? "").trim();
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const m = trimmed.match(new RegExp(`^${prefix}(\\d+)$`, "i"));
    if (m) {
      const n = Number(m[1]);
      return n >= 1 ? n - 1 : null;
    }
    return null;
  };
  const disputedClaimIds = new Set<number>();
  const disputedEvIds = new Set<number>();
  for (const ann of snapshot.annotations || []) {
    if (ann.status !== "open" || ann.stance !== "disputed") continue;
    if (ann.targetType === "claim") {
      const idx = parseTargetIndex(ann.targetId, "C");
      if (idx !== null) disputedClaimIds.add(idx);
    }
    if (ann.targetType === "evidence") {
      const idx = parseTargetIndex(ann.targetId, "E");
      if (idx !== null) disputedEvIds.add(idx);
    }
  }

  const excluded: ExcludedPromotionItem[] = [];
  const excludedLabels = new Set<string>();
  const recordExcluded = (label: string, reason: string): void => {
    if (excludedLabels.has(label)) return;
    excludedLabels.add(label);
    excluded.push({ label, reason });
  };
  const selectedClaimIds = new Set<number>();

  const candidateClaims = opts.claimIds
    ? opts.claimIds
        .map(id => claimsById.get(id))
        .filter((c): c is HydratedClaim => c !== undefined)
    : snapshot.claims.filter(c => c.status !== "superseded");

  const getLocalExclusionReason = (c: HydratedClaim): string | null => {
    if (c.status === "retracted" || c.status === "superseded") {
      return `claim status is ${c.status}`;
    }
    if (
      c.status === "rejected" ||
      c.status === "premise_failed" ||
      c.status === "defeated" ||
      c.status === "unverified"
    ) {
      return `claim status is ${c.status}`;
    }
    if (c.status === "contested" && !opts.includeDisputed) {
      return "claim status is contested (active rebuttal or attack cycle; pass includeDisputed: true to include)";
    }
    if (c.status === "inferred" && !opts.includeInferred && !opts.claimIds) {
      return "inferred claim excluded by default (pass includeInferred: true to include)";
    }
    if (disputedClaimIds.has(c.id) && !opts.includeDisputed) {
      return "has open disputed reviewer annotation";
    }
    return null;
  };

  const getPremiseGroups = (c: HydratedClaim): number[][] => {
    if (Array.isArray(c.premiseGroups) && c.premiseGroups.length > 0) {
      return c.premiseGroups;
    }
    return c.premises.length > 0 ? [c.premises] : [];
  };

  const eligibilityMemo = new Map<number, string | null>();
  const eligibleGroupByClaim = new Map<number, number[]>();
  const visiting = new Set<number>();

  const getExclusionReason = (cid: number): string | null => {
    if (eligibilityMemo.has(cid)) return eligibilityMemo.get(cid)!;
    if (visiting.has(cid)) return "cyclic premise reference";

    const c = claimsById.get(cid);
    if (!c) {
      return `referenced premise C${cid + 1} does not exist`;
    }

    const localReason = getLocalExclusionReason(c);
    if (localReason !== null) {
      eligibilityMemo.set(cid, localReason);
      return localReason;
    }

    const groups = getPremiseGroups(c);
    if (groups.length === 0) {
      eligibilityMemo.set(cid, null);
      return null;
    }

    visiting.add(cid);
    let firstPremiseFailure: string | null = null;
    let hasEligibleGroup = false;

    for (const grp of groups) {
      if (grp.length === 0) continue;
      let groupOk = true;
      for (const pid of grp) {
        const premReason = getExclusionReason(pid);
        if (premReason !== null) {
          groupOk = false;
          if (firstPremiseFailure === null) {
            const pLabel = claimsById.get(pid)?.label ?? `C${pid + 1}`;
            firstPremiseFailure = `depends on excluded premise ${pLabel} (${premReason})`;
          }
          break;
        }
      }
      if (groupOk) {
        hasEligibleGroup = true;
        eligibleGroupByClaim.set(cid, grp);
        break;
      }
    }

    visiting.delete(cid);
    const result = hasEligibleGroup
      ? null
      : (firstPremiseFailure ?? "has no eligible supporting premise group");
    eligibilityMemo.set(cid, result);
    return result;
  };

  for (const c of candidateClaims) {
    const reason = getExclusionReason(c.id);
    if (reason) {
      recordExcluded(c.label, reason);
      continue;
    }
    selectedClaimIds.add(c.id);
  }

  // Pull transitive premise claims from eligible supporting groups; record any skipped ineligible premises
  const claimQueue = [...selectedClaimIds];
  while (claimQueue.length > 0) {
    const cid = claimQueue.shift()!;
    const c = claimsById.get(cid);
    if (!c) continue;
    const groups = getPremiseGroups(c);
    for (const grp of groups) {
      if (grp.length === 0) continue;
      const groupEligible = grp.every(pid => getExclusionReason(pid) === null);
      if (groupEligible) {
        for (const pid of grp) {
          if (selectedClaimIds.has(pid)) continue;
          if (!claimsById.has(pid)) continue;
          selectedClaimIds.add(pid);
          claimQueue.push(pid);
        }
      } else {
        for (const pid of grp) {
          const premise = claimsById.get(pid);
          const premReason = getExclusionReason(pid);
          if (premise && premReason !== null) {
            recordExcluded(premise.label, premReason);
          }
        }
      }
    }
  }

  // Pull transitive backing evidence (including derivedFrom ancestors)
  const selectedEvIds = new Set<number>();
  const evQueue: number[] = [];
  for (const cid of selectedClaimIds) {
    const c = claimsById.get(cid);
    if (c?.evidenceId.tag === "present") {
      const eid = c.evidenceId.id;
      if (!selectedEvIds.has(eid) && evById.has(eid)) {
        selectedEvIds.add(eid);
        evQueue.push(eid);
      }
    }
  }
  while (evQueue.length > 0) {
    const eid = evQueue.shift()!;
    const ev = evById.get(eid);
    if (!ev) continue;
    for (const parentId of ev.derivedFrom) {
      if (!selectedEvIds.has(parentId) && evById.has(parentId)) {
        selectedEvIds.add(parentId);
        evQueue.push(parentId);
      }
    }
  }

  // Flag any disputed evidence if pulled in
  for (const eid of selectedEvIds) {
    if (disputedEvIds.has(eid) && !opts.includeDisputed) {
      excluded.push({
        label: `E${eid + 1}`,
        reason: "backing evidence has an open disputed annotation (included for lineage completeness — review before loading)",
      });
    }
  }

  const orderedEv = [...selectedEvIds]
    .sort((a, b) => a - b)
    .map(id => evById.get(id)!)
    .filter(Boolean);
  const orderedClaims = [...selectedClaimIds]
    .sort((a, b) => a - b)
    .map(id => claimsById.get(id)!)
    .filter(Boolean);

  const ontologyMode: EigeniusOntologyMode = opts.ontologyMode || "reflection";

  // Build Eigon-JSON resources conforming strictly to the selected Eigenius bootstrap ontology
  const eigonJson: Array<Record<string, unknown>> = [];
  const manifest: PromotionManifestEntry[] = [];

  const agentIri = `${ns}:agent:charmdec`;
  if (ontologyMode === "prov") {
    eigonJson.push({
      "@id": agentIri,
      "urn:eigenius:core:is_a": ["urn:eigenius:prov:Agent"],
      "urn:eigenius:core:short_name": "charmdec",
      "urn:eigenius:core:description": `CharmDec evidence-first research workbench (workspace ${snapshot.workspace.id}: ${snapshot.workspace.name})`,
    });
  }

  // 1. Evidence resources
  for (const ev of orderedEv) {
    const num = ev.id + 1;
    const actIri = `${ns}:activity:e${num}`;
    const srcIri = `${ns}:evidence:e${num}`;
    const traceIri = `${ns}:trace:e${num}`;

    if (ontologyMode === "prov") {
      const activityRes: Record<string, unknown> = {
        "@id": actIri,
        "urn:eigenius:core:is_a": ["urn:eigenius:prov:Activity"],
        "urn:eigenius:core:short_name": `${ev.label}_${ev.meta.toolName}`,
        "urn:eigenius:core:description": `CharmDec ${ev.toolClass} tool invocation: ${ev.meta.toolName} (runtime=${ev.meta.runtime || "mcp"}, sha256=${ev.meta.contentHash})`,
        "urn:eigenius:prov:was_associated_with": agentIri,
        "urn:eigenius:prov:completed_at": ev.meta.createdAt,
      };
      if (ev.derivedFrom.length > 0) {
        activityRes["urn:eigenius:prov:used"] = ev.derivedFrom.map(
          pid => `${ns}:evidence:e${pid + 1}`
        );
      }
      eigonJson.push(activityRes);

      eigonJson.push({
        "@id": srcIri,
        "urn:eigenius:core:is_a": ["urn:eigenius:prov:Source"],
        "urn:eigenius:core:short_name": ev.label,
        "urn:eigenius:core:description": `CharmDec ${ev.label} (${ev.meta.toolName}, class=${ev.toolClass}, status=${ev.status}, sha256=${ev.meta.contentHash})`,
        "urn:eigenius:prov:was_generated_by": actIri,
        "urn:eigenius:prov:was_attributed_to": agentIri,
      });

      const traceClass =
        ev.toolClass === "compute"
          ? "urn:eigenius:prov:ProgramTrace"
          : "urn:eigenius:prov:ObservationTrace";

      eigonJson.push({
        "@id": traceIri,
        "urn:eigenius:core:is_a": [traceClass],
        "urn:eigenius:prov:resource": srcIri,
        "urn:eigenius:prov:was_generated_by": actIri,
        "urn:eigenius:prov:timestamp": ev.meta.createdAt,
      });
    } else {
      // `reflection` bootstrap ontology (`ObservedResource`)
      eigonJson.push({
        "@id": srcIri,
        "urn:eigenius:core:is_a": ["urn:eigenius:reflection:ObservedResource"],
        "urn:eigenius:core:short_name": ev.label,
        "urn:eigenius:core:description": `CharmDec ${ev.label} (${ev.meta.toolName}, class=${ev.toolClass}, status=${ev.status}, sha256=${ev.meta.contentHash})`,
        "urn:eigenius:reflection:source": `charmdec:${ev.meta.toolName} (runtime=${ev.meta.runtime || "mcp"}, sha256=${ev.meta.contentHash})`,
        "urn:eigenius:reflection:observed_at": ev.meta.createdAt,
        "urn:eigenius:reflection:timestamp": ev.meta.createdAt,
      });
    }

    manifest.push({
      targetType: "evidence",
      targetId: String(ev.id),
      label: ev.label,
      resourceIri: srcIri,
      traceIri: ontologyMode === "prov" ? traceIri : srcIri,
      kind: ev.toolClass,
    });
  }

  // 2. Global bibliographic References (PMIDs & DOIs) deduplicated across claims
  const emittedRefIris = new Set<string>();
  const claimRefsMap = new Map<number, string[]>();

  for (const c of orderedClaims) {
    const { pmids, dois } = extractPmidsAndDois(c);
    const refIris: string[] = [];

    for (const pmid of pmids) {
      const refIri = `urn:eigenius:reference:pmid:${pmid}`;
      refIris.push(refIri);
      if (!emittedRefIris.has(refIri)) {
        emittedRefIris.add(refIri);
        eigonJson.push({
          "@id": refIri,
          "urn:eigenius:core:is_a": ["urn:eigenius:reference:Reference"],
          "urn:eigenius:reference:pmid": pmid,
          "urn:eigenius:reference:url": `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        });
      }
    }

    for (const doi of dois) {
      const safeDoi = doi.replace(/[^A-Za-z0-9._/-]/g, "_");
      const refIri = `urn:eigenius:reference:doi:${safeDoi}`;
      refIris.push(refIri);
      if (!emittedRefIris.has(refIri)) {
        emittedRefIris.add(refIri);
        eigonJson.push({
          "@id": refIri,
          "urn:eigenius:core:is_a": ["urn:eigenius:reference:Reference"],
          "urn:eigenius:reference:doi": doi,
          "urn:eigenius:reference:url": `https://doi.org/${doi}`,
        });
      }
    }

    claimRefsMap.set(c.id, refIris);
  }

  // 3. Promoted Claims & Literature Citations
  for (const c of orderedClaims) {
    const num = c.id + 1;
    const claimIri = `${ns}:claim:c${num}`;
    const traceIri = `${ns}:trace:c${num}`;

    const witnessQuote = c.meta.witness?.matchedText
      ? ` Verified excerpt: "${c.meta.witness.matchedText.slice(0, 240)}"`
      : "";
    const backingNote =
      c.evidenceId.tag === "present"
        ? ` Grounded in ${ns}:evidence:e${c.evidenceId.id + 1}.`
        : "";
    const rationale = `${c.meta.statement}${witnessQuote}${backingNote}`;

    if (ontologyMode === "prov") {
      const claimRes: Record<string, unknown> = {
        "@id": claimIri,
        "urn:eigenius:core:is_a": ["urn:eigenius:prov:Source"],
        "urn:eigenius:core:short_name": c.label,
        "urn:eigenius:core:description": `[CharmDec ${c.effectiveKind} · ${c.status}] ${c.meta.statement}`,
        "urn:eigenius:prov:was_attributed_to": agentIri,
        "urn:eigenius:prov:rationale": rationale,
      };

      if (c.evidenceId.tag === "present") {
        claimRes["urn:eigenius:prov:had_primary_source"] =
          `${ns}:evidence:e${c.evidenceId.id + 1}`;
      } else {
        const eligibleGroup = eligibleGroupByClaim.get(c.id);
        const primaryPremise = eligibleGroup?.find(pid =>
          selectedClaimIds.has(pid)
        );
        if (primaryPremise !== undefined) {
          claimRes["urn:eigenius:prov:had_primary_source"] =
            `${ns}:claim:c${primaryPremise + 1}`;
        }
      }
      eigonJson.push(claimRes);

      const declTrace: Record<string, unknown> = {
        "@id": traceIri,
        "urn:eigenius:core:is_a": ["urn:eigenius:prov:DeclarationTrace"],
        "urn:eigenius:prov:resource": claimIri,
        "urn:eigenius:prov:was_attributed_to": agentIri,
        "urn:eigenius:prov:timestamp": c.meta.createdAt,
        "urn:eigenius:prov:rationale": rationale,
      };
      if (c.evidenceId.tag === "present") {
        declTrace["urn:eigenius:prov:had_primary_source"] =
          `${ns}:evidence:e${c.evidenceId.id + 1}`;
      }
      eigonJson.push(declTrace);

      const refIris = claimRefsMap.get(c.id) || [];
      refIris.forEach((refIri, idx) => {
        eigonJson.push({
          "@id": `${ns}:citation:c${num}-ref${idx + 1}`,
          "urn:eigenius:core:is_a": ["urn:eigenius:reference:Citation"],
          "urn:eigenius:reference:cites": refIri,
          "urn:eigenius:reference:citation_type":
            "urn:eigenius:reference:cites_as_evidence",
          "urn:eigenius:reference:reference_label": c.label,
          "urn:eigenius:prov:was_attributed_to": agentIri,
          "urn:eigenius:prov:rationale": c.meta.statement,
        });
      });
    } else {
      // `reflection` bootstrap ontology (`DeclaredResource` + `reference:Citation`)
      eigonJson.push({
        "@id": claimIri,
        "urn:eigenius:core:is_a": ["urn:eigenius:reflection:DeclaredResource"],
        "urn:eigenius:core:short_name": c.label,
        "urn:eigenius:core:description": `[CharmDec ${c.effectiveKind} · ${c.status}] ${c.meta.statement}`,
        "urn:eigenius:reflection:declared_by": `charmdec:${snapshot.workspace.id}`,
        "urn:eigenius:reflection:rationale": rationale,
        "urn:eigenius:reflection:timestamp": c.meta.createdAt,
      });

      const refIris = claimRefsMap.get(c.id) || [];
      refIris.forEach((refIri, idx) => {
        eigonJson.push({
          "@id": `${ns}:citation:c${num}-ref${idx + 1}`,
          "urn:eigenius:core:is_a": ["urn:eigenius:reference:Citation"],
          "urn:eigenius:reference:cites": refIri,
          "urn:eigenius:reference:citation_type":
            "urn:eigenius:reference:cites_as_evidence",
          "urn:eigenius:reference:reference_label": c.label,
          "urn:eigenius:reflection:declared_by": `charmdec:${snapshot.workspace.id}`,
          "urn:eigenius:reflection:rationale": c.meta.statement,
          "urn:eigenius:reflection:timestamp": c.meta.createdAt,
        });
      });
    }

    manifest.push({
      targetType: "claim",
      targetId: String(c.id),
      label: c.label,
      resourceIri: claimIri,
      traceIri: ontologyMode === "prov" ? traceIri : claimIri,
      kind: c.effectiveKind,
    });
  }

  // 4. Clean prose document for `eigenius_formalize_document`
  const proseParagraphs = orderedClaims.map(c => c.meta.statement.trim());
  const sourceText = proseParagraphs.join("\n\n");

  return {
    namespace: ns,
    docId,
    summary: {
      includedClaims: orderedClaims.length,
      includedEvidence: orderedEv.length,
      includedReferences: emittedRefIris.size,
      excludedClaims: excluded.length,
      resourceCount: eigonJson.length,
    },
    manifest,
    excluded,
    formalizationDocument: {
      docId,
      ns,
      sourcePath: `charmdec://workspace/${snapshot.workspace.id}`,
      sourceText,
    },
    eigonJson,
    eigonJsonString: JSON.stringify(eigonJson, null, 2),
  };
}
