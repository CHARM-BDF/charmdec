import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runQuintMBT } from "lemmascript-quint/connect";
import {
  apply,
  emptyLedger,
  type Ledger,
  type LedgerOp,
} from "../core/src/ops.js";
import type {
  AttackKind,
  ClaimKind,
  EvidenceStatus,
  OptId,
  ToolClass,
} from "../core/src/ledger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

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

/**
 * Event-sourced LedgerStore mirroring the server architecture:
 * stores append-only LedgerOps and materializes state strictly via verified `apply()`.
 */
class EventSourcedLedgerStore {
  private ops: LedgerOp[] = [];
  private state: Ledger = emptyLedger();

  dispatch(op: LedgerOp): void {
    this.ops.push(op);
    this.state = apply(this.state, op);
  }

  getSnapshot(): Ledger {
    return this.state;
  }

  replayFromLog(): Ledger {
    let cur = emptyLedger();
    for (const op of this.ops) {
      cur = apply(cur, op);
    }
    return cur;
  }
}

test("quint-connect MBT: real TypeScript LedgerStore matches Quint protocol across all actions", async () => {
  const report = await runQuintMBT<Ledger>({
    spec: path.join(REPO_ROOT, "specs/protocol.qnt"),
    nTraces: 60,
    maxSteps: 25,
    seed: "0xc4a1d",
    invariant: "Safety",
    backend: "typescript",
    decode: { bigint: "number", sets: "set", maps: "map" },
    requiredActions: [
      "startToolCall",
      "completeToolCall",
      "cancelToolCall",
      "retractEvidenceAction",
      "assertClaimAction",
      "supersedeClaimAction",
      "retractClaimAction",
      "assertAttackAction",
      "retractAttackAction",
      "nextTurn",
    ],
    createDriver: () => {
      const store = new EventSourcedLedgerStore();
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
              const st = picks.st as EvidenceStatus;
              store.dispatch({
                tag: "record_evidence",
                toolClass: call.toolClass,
                status: st,
                derivedFrom: call.derivedFrom,
              });
              return;
            }
            case "retractEvidenceAction": {
              store.dispatch({
                tag: "retract_evidence",
                evidenceId: picks.evIdx as number,
              });
              return;
            }
            case "assertClaimAction": {
              store.dispatch({
                tag: "assert_claim",
                claimedKind: picks.kind as ClaimKind,
                evidenceId: decodeOptId(picks.evOpt),
                anchorVerified: picks.anchorOk as boolean,
                hasLocator: picks.hasLoc as boolean,
                premiseGroups: picks.premiseGroups as number[][],
              });
              return;
            }
            case "supersedeClaimAction": {
              store.dispatch({
                tag: "supersede_claim",
                oldClaimId: picks.oldId as number,
                claimedKind: picks.kind as ClaimKind,
                evidenceId: decodeOptId(picks.evOpt),
                anchorVerified: picks.anchorOk as boolean,
                hasLocator: picks.hasLoc as boolean,
                premiseGroups: picks.premiseGroups as number[][],
              });
              return;
            }
            case "retractClaimAction": {
              store.dispatch({
                tag: "retract_claim",
                claimId: picks.targetId as number,
              });
              return;
            }
            case "assertAttackAction": {
              store.dispatch({
                tag: "assert_attack",
                attackerId: picks.attackerId as number,
                targetClaimId: picks.targetClaimId as number,
                targetGroupIdx: decodeOptId(picks.targetGroupIdx),
                kind: picks.attackKind as AttackKind,
              });
              return;
            }
            case "retractAttackAction": {
              store.dispatch({
                tag: "retract_attack",
                attackId: picks.attackIdx as number,
              });
              return;
            }
            default:
              throw new Error(`Unexpected MBT action: ${action}`);
          }
        },
        getState() {
          const snap = store.getSnapshot();
          // Also verify append-only log replay determinism on every step
          assert.deepEqual(snap, store.replayFromLog());
          return snap;
        },
      };
    },
    extractSpecState: decoded => normalizeSpecLedger(decoded.ledger),
  });

  assert.equal(report.tracesReplayed, 60);
  assert.ok(report.totalSteps >= 1200, `expected >= 1200 replayed steps, got ${report.totalSteps}`);
});
