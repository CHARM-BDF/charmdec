import type {
  EigeniusPromotionRecord,
  HydratedClaim,
  HydratedEvidence,
  JustificationNode,
} from "../types.ts";

export interface RuleMeta {
  label: string;
  formula?: string;
  description?: string;
  resourceIri?: string;
}

export interface VerdictLeafMeta {
  label: string;
  planIri?: string;
  diagnostic?: string;
  pValue?: number;
  verdict?: string;
}

export type CombinatorExpr =
  | {
      kind: "and";
      operatorLabel?: string;
      sourceKind: "and" | "app";
      children: CombinatorExpr[];
    }
  | {
      kind: "or";
      operatorLabel?: string;
      sourceKind: "or" | "sum";
      children: CombinatorExpr[];
    }
  | {
      kind: "claim";
      claimId: number;
      label?: string;
    }
  | {
      kind: "verdict";
      verdict: VerdictLeafMeta;
    };

export interface ExtractedProofParts {
  rules: RuleMeta[];
  verdicts: VerdictLeafMeta[];
  premiseClaimIds: number[];
  combinator: "and" | "or" | "sum" | "app" | "verdict" | null;
  operatorLabel?: string;
  expr: CombinatorExpr | null;
}

export function parseClaimIdRef(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const labelMatch = trimmed.match(/^C(\d+)$/i);
    if (labelMatch) {
      const n = Number(labelMatch[1]) - 1;
      return n >= 0 ? n : null;
    }
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
  }
  return null;
}

export function shortIriTail(iri: unknown): string | null {
  if (typeof iri !== "string" || !iri.trim()) return null;
  const parts = iri.trim().split(/[:/#]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : iri.trim();
}

export function formatPValue(p: number): string {
  return p < 0.001 ? p.toExponential(2) : p.toFixed(4);
}

export function extractProofParts(
  tree: JustificationNode | undefined
): ExtractedProofParts {
  const rules: RuleMeta[] = [];
  const verdicts: VerdictLeafMeta[] = [];
  const premiseClaimIds: number[] = [];
  const seen = new Set<number>();
  let combinator: ExtractedProofParts["combinator"] = null;
  let operatorLabel: string | undefined;

  const walk = (raw: unknown): CombinatorExpr | null => {
    if (!raw || typeof raw !== "object") return null;
    const node = raw as Record<string, unknown>;
    const kind = typeof node.kind === "string" ? node.kind : "";
    const kindLower = kind.toLowerCase();

    if (!combinator) {
      if (
        kindLower === "and" ||
        kindLower === "or" ||
        kindLower === "sum" ||
        kindLower === "app"
      ) {
        combinator = kindLower;
        if (typeof node.operatorLabel === "string" && node.operatorLabel.trim()) {
          operatorLabel = node.operatorLabel.trim();
        }
      } else if (kindLower === "institutionverdict") {
        combinator = "verdict";
      }
    }

    if (kindLower === "rule") {
      rules.push({
        label:
          (typeof node.label === "string" && node.label) ||
          shortIriTail(node.resourceIri) ||
          "rule",
        formula: typeof node.formula === "string" ? node.formula : undefined,
        description:
          typeof node.description === "string" ? node.description : undefined,
        resourceIri:
          typeof node.resourceIri === "string" ? node.resourceIri : undefined,
      });
      return null;
    }

    if (kindLower === "institutionverdict") {
      const diag =
        typeof node.diagnostic === "string" ? node.diagnostic : undefined;
      const pNum = typeof node.pValue === "number" ? node.pValue : undefined;
      const pVal = pNum !== undefined ? `p = ${formatPValue(pNum)}` : undefined;
      const label =
        shortIriTail(node.planIri) ||
        (typeof node.label === "string" && node.label) ||
        "InstitutionVerdict";
      const planIri =
        typeof node.planIri === "string" ? node.planIri : undefined;

      const verdictMeta: VerdictLeafMeta = {
        label,
        planIri,
        diagnostic: diag,
        pValue: pNum,
        verdict: typeof node.verdict === "string" ? node.verdict : undefined,
      };
      verdicts.push(verdictMeta);
      rules.push({
        label,
        formula: [diag, pVal].filter(Boolean).join(" · ") || undefined,
        resourceIri: planIri,
      });
      return { kind: "verdict", verdict: verdictMeta };
    }

    const cid = parseClaimIdRef(node.claimId);
    if (kindLower === "claim" || cid !== null) {
      if (cid !== null) {
        if (!seen.has(cid)) {
          seen.add(cid);
          premiseClaimIds.push(cid);
        }
        return {
          kind: "claim",
          claimId: cid,
          label: typeof node.label === "string" ? node.label : undefined,
        };
      }
      return null;
    }

    // Collect children across standard container shapes (n-ary `children`/`premises`/`args` or binary `left`/`right`)
    const rawChildren: unknown[] = [];
    for (const key of ["children", "premises", "args"] as const) {
      const arr = node[key];
      if (Array.isArray(arr)) {
        for (const ch of arr) rawChildren.push(ch);
      }
    }
    if (node.left && typeof node.left === "object") rawChildren.push(node.left);
    if (node.right && typeof node.right === "object") rawChildren.push(node.right);

    if (rawChildren.length > 0) {
      const groupKind: "and" | "or" =
        kindLower === "or" || kindLower === "sum" ? "or" : "and";
      const sourceKind =
        groupKind === "or"
          ? kindLower === "sum"
            ? "sum"
            : "or"
          : kindLower === "app"
            ? "app"
            : "and";
      const nodeOp =
        typeof node.operatorLabel === "string" && node.operatorLabel.trim()
          ? node.operatorLabel.trim()
          : undefined;

      const normalized: CombinatorExpr[] = [];
      for (const ch of rawChildren) {
        const sub = walk(ch);
        if (!sub) continue;
        // Flatten associative same-polarity groups (e.g. curried App(App(rule, p1), p2) or Sum(Sum(a, b), c))
        if (sub.kind === groupKind && !nodeOp && !sub.operatorLabel) {
          normalized.push(...sub.children);
        } else {
          normalized.push(sub);
        }
      }

      if (normalized.length === 0) return null;
      if (normalized.length === 1) return normalized[0];
      return groupKind === "or"
        ? {
            kind: "or",
            operatorLabel: nodeOp,
            sourceKind: sourceKind as "or" | "sum",
            children: normalized,
          }
        : {
            kind: "and",
            operatorLabel: nodeOp,
            sourceKind: sourceKind as "and" | "app",
            children: normalized,
          };
    }

    // Leaf non-claim resource in an App tree (e.g. `{ kind: "Declared", resourceIri: "...:rule_..." }`)
    if (typeof node.resourceIri === "string" || typeof node.label === "string") {
      rules.push({
        label:
          (typeof node.label === "string" && node.label) ||
          shortIriTail(node.resourceIri) ||
          kind ||
          "rule",
        resourceIri:
          typeof node.resourceIri === "string" ? node.resourceIri : undefined,
      });
    }
    return null;
  };

  const expr = walk(tree);
  return { rules, verdicts, premiseClaimIds, combinator, operatorLabel, expr };
}

export function combinatorExprFromPremiseGroups(
  premiseGroups: number[][]
): CombinatorExpr | null {
  const nonEmpty = premiseGroups.filter(g => g.length > 0);
  if (nonEmpty.length === 0) return null;

  const groupToExpr = (grp: number[]): CombinatorExpr =>
    grp.length === 1
      ? { kind: "claim", claimId: grp[0] }
      : {
          kind: "and",
          sourceKind: "and",
          children: grp.map(id => ({ kind: "claim", claimId: id })),
        };

  if (nonEmpty.length === 1) return groupToExpr(nonEmpty[0]);
  return {
    kind: "or",
    sourceKind: "or",
    children: nonEmpty.map(groupToExpr),
  };
}

export function formatCombinatorExpr(
  expr: CombinatorExpr,
  claimsById: Map<number, HydratedClaim>,
  parentKind?: "and" | "or"
): string {
  if (expr.kind === "claim") {
    return claimsById.get(expr.claimId)?.label || expr.label || `C${expr.claimId + 1}`;
  }
  if (expr.kind === "verdict") {
    return expr.verdict.label;
  }
  const sym = expr.operatorLabel || (expr.kind === "or" ? "∨" : "∧");
  const inner = expr.children
    .map(ch => formatCombinatorExpr(ch, claimsById, expr.kind))
    .join(` ${sym} `);
  return parentKind && parentKind !== expr.kind ? `(${inner})` : inner;
}

export function buildBestPromoByClaimId(
  promotions: EigeniusPromotionRecord[] | undefined,
  isVerified: (verdict?: string) => boolean
): Map<number, EigeniusPromotionRecord> {
  const map = new Map<number, EigeniusPromotionRecord>();
  for (const p of promotions || []) {
    if (p.targetType !== "claim") continue;
    const cid = Number(p.targetId);
    if (!Number.isFinite(cid)) continue;
    const prev = map.get(cid);
    const score = (r: EigeniusPromotionRecord) =>
      (r.proof ? 8 : 0) +
      (r.proof?.negativeControls && r.proof.negativeControls.length > 0 ? 4 : 0) +
      (isVerified(r.verdict) ? 2 : 0) +
      1;
    const isBetter =
      !prev ||
      score(p) > score(prev) ||
      (score(p) === score(prev) && (p.createdAt || "") > (prev.createdAt || ""));
    if (isBetter) map.set(cid, p);
  }
  return map;
}

export function describeCombinator(
  combinator: ExtractedProofParts["combinator"],
  operatorLabel?: string
): { symbol: string; text: string } {
  if (combinator === "sum") {
    return {
      symbol: operatorLabel || "∨",
      text: "Sum · independent alternative grounds (either branch suffices)",
    };
  }
  if (combinator === "or") {
    return {
      symbol: operatorLabel || "∨",
      text: "Disjunction (any branch suffices)",
    };
  }
  if (combinator === "verdict") {
    return {
      symbol: "⊢",
      text: "Statistical InstitutionVerdict",
    };
  }
  if (combinator === "app") {
    return {
      symbol: operatorLabel || "∧",
      text: "App · modus ponens over all required premises",
    };
  }
  return {
    symbol: operatorLabel || "∧",
    text: "Conjunction (all premises required)",
  };
}

export function describeEpistemicRule(
  claim: HydratedClaim,
  premises: HydratedClaim[],
  ev: HydratedEvidence | undefined,
  verified: boolean
): string {
  const disjNote =
    claim.premiseGroups.length > 1
      ? ` Disjunctive support (${claim.premiseGroups.length} independent paths): survives as long as at least one path holds.`
      : "";
  if (verified) {
    return `Formally checked by the Eigenius kernel (Verdict: Holds) over the promoted layer.${disjNote}`;
  }
  if (claim.effectiveKind === "marked") {
    return `CharmDec synthesis (marked): combines upstream premises via agent reasoning without a formal kernel proof, so its ledger status is capped at inferred.${disjNote}`;
  }
  if (claim.effectiveKind === "derived") {
    const hasInferredPremise = premises.some(p => p.status === "inferred");
    if (hasInferredPremise && claim.status === "inferred") {
      return `Derived computation (derived), capped at inferred by the epistemic ceiling because every surviving premise path includes an inferred premise.${disjNote}`;
    }
    return ev
      ? `Derived computation (derived) grounded in ${ev.label} with verified anchor witness and certified premises.${disjNote}`
      : `Derived computation (derived) combining certified upstream premises.${disjNote}`;
  }
  if (ev) {
    return `Direct ${claim.effectiveKind} grounding from ${ev.label} (${ev.toolClass}) via verified anchor witness.`;
  }
  return `Ledger claim of kind ${claim.effectiveKind} (${claim.status}).`;
}
