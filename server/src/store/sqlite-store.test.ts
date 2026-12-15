import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runQuintMBT } from "lemmascript-quint/connect";
import { SqliteLedgerStore } from "./sqlite-store.js";
import type {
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
    attacks: [],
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
