import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runQuintMBT } from "lemmascript-quint/connect";
import { SqliteLedgerStore } from "./sqlite-store.js";
import type {
  AttackKind,
  ClaimKind,
  EvidenceStatus,
  Ledger,
  OptId,
  ToolClass,
} from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

function decodeOptId(raw: unknown): OptId {
  const obj = raw as { tag: string; value?: { id?: number } };
  if (obj && obj.tag === "Present" && obj.value && typeof obj.value.id === "number") {
    return { tag: "present", id: obj.value.id };
  }
  return { tag: "absent" };
}

function normalizeSpecLedger(rawLedger: unknown): Ledger {
  const l = rawLedger as {
    evidence: Array<{
      id: number;
      toolClass: ToolClass;
      status: EvidenceStatus;
      derivedFrom: number[];
      supersededBy: unknown;
    }>;
    claims: Array<{
      id: number;
      claimedKind: ClaimKind;
      effectiveKind: ClaimKind;
      evidenceId: unknown;
      anchorVerified: boolean;
      hasLocator: boolean;
      premiseGroups: number[][];
      supersedes: unknown;
      supersededBy: unknown;
      retracted: boolean;
      status: Ledger["claims"][number]["status"];
    }>;
    attacks: Array<{
      id: number;
      attackerId: number;
      targetClaimId: number;
      targetGroupIdx: unknown;
      kind: AttackKind;
      retracted: boolean;
    }>;
  };
  return {
    evidence: l.evidence.map(ev => ({
      id: ev.id,
      toolClass: ev.toolClass,
      status: ev.status,
      derivedFrom: ev.derivedFrom,
      supersededBy: decodeOptId(ev.supersededBy),
    })),
    claims: l.claims.map(c => ({
      id: c.id,
      claimedKind: c.claimedKind,
      effectiveKind: c.effectiveKind,
      evidenceId: decodeOptId(c.evidenceId),
      anchorVerified: c.anchorVerified,
      hasLocator: c.hasLocator,
      premiseGroups: c.premiseGroups,
      supersedes: decodeOptId(c.supersedes),
      supersededBy: decodeOptId(c.supersededBy),
      retracted: c.retracted,
      status: c.status,
    })),
    attacks: (l.attacks || []).map(a => ({
      id: a.id,
      attackerId: a.attackerId,
      targetClaimId: a.targetClaimId,
      targetGroupIdx: decodeOptId(a.targetGroupIdx),
      kind: a.kind,
      retracted: a.retracted,
    })),
  };
}

test("SqliteLedgerStore persists workspaces, evidence blobs, claims, and replays identically across restarts", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("PMI Case 1");
    const e0 = store.recordEvidence(ws.id, {
      toolClass: "observation",
      status: "valid",
      derivedFrom: [],
      toolName: "variant-domain__lookup",
      args: { variant: "p.Leu44Pro" },
      contentText: '{"allele":"p.Leu44Pro","zygosity":"hemizygous"}',
    });
    assert.equal(e0.evidenceId, 0);

    const c0 = store.assertClaim(ws.id, {
      claimedKind: "observed",
      evidenceId: { tag: "present", id: 0 },
      anchorVerified: true,
      hasLocator: false,
      premises: [],
      statement: "Proband carries hemizygous p.Leu44Pro",
      anchor: { type: "jsonpath", path: "$.allele", expected: "p.Leu44Pro" },
    });
    assert.equal(c0.claimId, 0);
    assert.equal(c0.ledger.claims[0].status, "certified");

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap.evidence[0].label, "E1");
    assert.equal(snap.claims[0].label, "C1");
    assert.equal(snap.summary.certified, 1);
    assert.equal(snap.summary.hasFailures, false);

    // Retract evidence cascades through SQLite op log
    const afterRetract = store.retractEvidence(ws.id, 0);
    assert.equal(afterRetract.evidence[0].status, "retracted");
    assert.equal(afterRetract.claims[0].status, "rejected");
  } finally {
    store.close();
  }
});

test("SqliteLedgerStore persists defeasible attacks, hydrates active flags, and supports 2-level reinstatement", () => {
  const store = new SqliteLedgerStore(":memory:");
  try {
    const ws = store.createWorkspace("HRT Timing");
    const e0 = store.recordEvidence(ws.id, {
      toolClass: "literature",
      status: "valid",
      derivedFrom: [],
      toolName: "pubmed__fetch",
      args: {},
      contentText: "NHS observational CHD benefit, WHI overall harm, WHI age 63.4y confound",
    });

    const c0 = store.assertClaim(ws.id, {
      claimedKind: "declared",
      evidenceId: { tag: "present", id: e0.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "NHS observational CHD benefit",
    });
    const c1 = store.assertClaim(ws.id, {
      claimedKind: "declared",
      evidenceId: { tag: "present", id: e0.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "WHI overall CHD hazard",
    });
    const c2 = store.assertClaim(ws.id, {
      claimedKind: "declared",
      evidenceId: { tag: "present", id: e0.evidenceId },
      anchorVerified: true,
      hasLocator: true,
      premises: [],
      statement: "WHI mean age 63.4y confound",
    });
    const c3 = store.assertClaim(ws.id, {
      claimedKind: "marked",
      evidenceId: { tag: "absent" },
      anchorVerified: false,
      hasLocator: false,
      premises: [c1.claimId],
      statement: "Universal WHI harm generalization",
    });

    // A1: C4 rebuts C1 -> C1 becomes contested
    const a1 = store.assertAttack(ws.id, {
      attackerId: c3.claimId,
      targetClaimId: c0.claimId,
      targetGroupIdx: null,
      kind: "rebuts",
      reasoning: "Universal WHI generalization contradicts NHS observational benefit",
    });
    assert.equal(a1.attackId, 0);
    assert.equal(a1.ledger.claims[c0.claimId].status, "contested");

    // A2: C3 undercuts C4[group 0] -> C4 defeated, C1 automatically reinstated to certified!
    const a2 = store.assertAttack(ws.id, {
      attackerId: c2.claimId,
      targetClaimId: c3.claimId,
      targetGroupIdx: 0,
      kind: "undercuts",
      reasoning: "Enrollment age 63.4y confounds universal generalization",
    });
    assert.equal(a2.attackId, 1);
    assert.equal(a2.ledger.claims[c3.claimId].status, "defeated");
    assert.equal(a2.ledger.claims[c0.claimId].status, "certified");

    const snap = store.getWorkspaceSnapshot(ws.id)!;
    assert.equal(snap.attacks.length, 2);
    assert.equal(snap.attacks[0].label, "A1");
    assert.equal(snap.attacks[0].active, false); // C4 is defeated!
    assert.equal(snap.attacks[1].label, "A2");
    assert.equal(snap.attacks[1].active, true);
    assert.equal(snap.attacks[1].meta.reasoning, "Enrollment age 63.4y confounds universal generalization");
    assert.equal(snap.summary.defeated, 1);
    assert.equal(snap.summary.contested, 0);

    // Retracting A2 restores C4 -> A1 reactivates -> C1 becomes contested again
    const afterRetractA2 = store.retractAttack(ws.id, a2.attackId);
    assert.equal(afterRetractA2.attacks[a2.attackId].retracted, true);
    assert.equal(afterRetractA2.claims[c3.claimId].status, "inferred");
    assert.equal(afterRetractA2.claims[c0.claimId].status, "contested");
  } finally {
    store.close();
  }
});

test("quint-connect MBT directly against real SqliteLedgerStore (40 traces)", async () => {
  const report = await runQuintMBT<Ledger>({
    spec: path.join(REPO_ROOT, "specs/protocol.qnt"),
    nTraces: 40,
    maxSteps: 25,
    seed: "0x5a17e",
    invariant: "Safety",
    backend: "typescript",
    decode: { bigint: "number", sets: "set", maps: "map" },
    requiredActions: [
      "completeToolCall",
      "retractEvidenceAction",
      "assertClaimAction",
      "supersedeClaimAction",
      "retractClaimAction",
      "assertAttackAction",
      "retractAttackAction",
    ],
    createDriver: () => {
      const store = new SqliteLedgerStore(":memory:");
      const ws = store.createWorkspace("mbt-ws");
      return {
        step(action, picks) {
          switch (action) {
            case "init":
            case "startToolCall":
            case "cancelToolCall":
            case "nextTurn":
              return;
            case "completeToolCall": {
              const call = picks.call as { toolClass: ToolClass; derivedFrom: number[] };
              store.dispatchOp(ws.id, {
                tag: "record_evidence",
                toolClass: call.toolClass,
                status: picks.st as EvidenceStatus,
                derivedFrom: call.derivedFrom,
              });
              return;
            }
            case "retractEvidenceAction":
              store.dispatchOp(ws.id, {
                tag: "retract_evidence",
                evidenceId: picks.evIdx as number,
              });
              return;
            case "assertClaimAction":
              store.dispatchOp(ws.id, {
                tag: "assert_claim",
                claimedKind: picks.kind as ClaimKind,
                evidenceId: decodeOptId(picks.evOpt),
                anchorVerified: picks.anchorOk as boolean,
                hasLocator: picks.hasLoc as boolean,
                premiseGroups: picks.premiseGroups as number[][],
              });
              return;
            case "supersedeClaimAction":
              store.dispatchOp(ws.id, {
                tag: "supersede_claim",
                oldClaimId: picks.oldId as number,
                claimedKind: picks.kind as ClaimKind,
                evidenceId: decodeOptId(picks.evOpt),
                anchorVerified: picks.anchorOk as boolean,
                hasLocator: picks.hasLoc as boolean,
                premiseGroups: picks.premiseGroups as number[][],
              });
              return;
            case "retractClaimAction":
              store.dispatchOp(ws.id, {
                tag: "retract_claim",
                claimId: picks.targetId as number,
              });
              return;
            case "assertAttackAction":
              store.dispatchOp(ws.id, {
                tag: "assert_attack",
                attackerId: picks.attackerId as number,
                targetClaimId: picks.targetClaimId as number,
                targetGroupIdx: decodeOptId(picks.targetGroupIdx),
                kind: picks.attackKind as AttackKind,
              });
              return;
            case "retractAttackAction":
              store.dispatchOp(ws.id, {
                tag: "retract_attack",
                attackId: picks.attackIdx as number,
              });
              return;
            default:
              throw new Error(`Unexpected action: ${action}`);
          }
        },
        getState() {
          return store.getLedger(ws.id);
        },
      };
    },
    extractSpecState: decoded => normalizeSpecLedger(decoded.ledger),
  });

  assert.equal(report.tracesReplayed, 40);
  assert.ok(report.totalSteps >= 800);
});
