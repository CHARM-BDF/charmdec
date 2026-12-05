# CharmDec — Architecture & Verification Design

**CharmDec** is a standalone, evidence-first, MCP-connected visual research workbench built around a **LemmaScript** epistemic ledger (Dafny backend), a **Quint**-checked multi-turn protocol (`lemmascript-quint`), and live **Eigenius** formal-reasoning integration.

It evolves the ideas behind `charmchat` from a chat app with post-hoc provenance metadata into a workspace where **evidence, derivations, anchored claims, interactive Canvas views, and formal kernel verdicts are the primary persistent data model** — shared across external MCP agents (Antigravity, Claude Code, Cursor), built-in chat turns, scriptable pipelines, and an interactive Evidence Workbench UI.

---

## 1. Design Principles

1. **Evidence & claims outlive single turns.** Every workspace maintains a server-owned, append-only **Epistemic Ledger** (`E0, E1, …` and `C0, C1, …`). Turn 3 can ground claims in turn 1's tool outputs, turn 2's derived tables, or supersede an earlier claim with full audit history.
2. **One epistemic engine for chat and pipelines.** Interactive chat tool calls and reusable **Epistemic Code-Mode** scripts both execute through the same `EvidenceCtx` primitives (`observe`, `declare`, `derive`, `derivePython`, `claim`) and emit the exact same `LedgerOp` events.
3. **Verify the epistemic core, isolate the shell.** All epistemic classification, anti-laundering, ceiling enforcement, DAG integrity, Rule 5 failure propagation, supersession, and summary projections live in a pure, total TypeScript core verified in **Dafny** via `LemmaScript` and checked end-to-end as a multi-turn protocol via **`lemmascript-quint`**.
4. **Defense in depth for LLM-authored code.** LLM/user orchestration scripts run in **QuickJS-WASM** (zero ambient host authority, strict memory/CPU caps, fresh pure isolate per `ctx.derive`), while heavy scientific Python runs in **hardened, networkless Docker** (`ctx.derivePython`) with read-only JSON inputs.
5. **Live bridge to Eigenius.** Standalone by default (Node/TS + SQLite + MCP), with a 1-to-1 epistemic vocabulary (`observed`, `declared`, `derived`, `marked`) plus programmatic Eigon-JSON export (`reflection` or `prov` ontologies), formal `ReasoningSentence` → `Verdict: Holds` tracking, and first-class visual integration on the Evidence Graph, Side Inspector, and `Eigenius` tab.

---

## 2. System Architecture

```
       External Coding / Research Agents                        Upstream Biomedical MCP Servers
     (Antigravity, Claude Code, Cursor, …)                      (CHARM-BDF/charm-mcp-servers +
        │  Streamable HTTP (:3002/mcp)                           registry.json tool classes)
        │  or stdio (`npm run mcp`)                                          │
        ▼                                                                    │ stdio MCP (parallel)
┌────────────────────────────────────────────────────────────────────────────▼──────────────┐
│                                     charmdec/server                                       │
│  ┌──────────────────────┐  ┌─────────────────────────┐  ┌──────────────────────────────┐  │
│  │ CharmDec MCP Server  │  │ Epistemic Code-Mode     │  │ Exact Anchor Verifier +      │  │
│  │ (13 tools: ledger,   │  │ QuickJS-WASM + Docker   │  │ Eigenius Promotion Exporter  │  │
│  │  canvas, annotations,│  │ Python (`EvidenceCtx`)  │  │ (`reflection` / `prov` JSON) │  │
│  │  Eigenius promotion) │  └────────────┬────────────┘  └──────────────┬───────────────┘  │
│  └──────────┬───────────┘               │ LedgerOp                     │                  │
│             │  + built-in LLM chat      ▼                              ▼                  │
│             └────────▶┌────────────────────────────────────────────────────────┐          │
│                       │   charmdec/core (LemmaScript -> Dafny verified core)   │          │
│                       │   apply(ledger, op) · recompute() · summarizeLedger()  │          │
│                       └──────────────────────────┬─────────────────────────────┘          │
│                                                  │ authoritative ops + blobs              │
│                                                  ▼                                        │
│    SQLite (`node:sqlite`: ledger_ops, evidence_blobs, claim_meta, canvas_views,           │
│            user_annotations, eigenius_promotions, scripts, script_runs, messages)         │
│                                                  │                                        │
│             WorkspaceEventBus ──▶ Single multiplexed SSE (`/api/events`)                  │
└──────────────────────────────────────────────────┬────────────────────────────────────────┘
                                                   │ REST + live SSE
┌──────────────────────────────────────────────────▼────────────────────────────────────────┐
│                                      charmdec/web                                         │
│  Imports charmdec/core directly for projections (zero status drift with server!)          │
│  ┌────────────────┐  ┌─────────────────────────────────────┐  ┌────────────────────────┐  │
│  │ Left Sidebar   │  │ Center: Full-Width Workbench        │  │ Right Drawers          │  │
│  │ - Workspaces   │  │ - Graph (E# -> C# -> Views ->       │  │ - Side Peek Inspector  │  │
│  │ - MCP tools    │  │          Eigenius Kernel column)    │  │   (claim/ev/view/layer)│  │
│  │   status       │  │ - Notebook (table/matrix/brief/img) │  │ - Collapsible Built-in │  │
│  │ - Settings     │  │ - Eigenius (layers, verdicts, QL)   │  │   Chat Drawer          │  │
│  │                │  │ - Claims · Evidence · Scripts       │  │                        │  │
│  └────────────────┘  └─────────────────────────────────────┘  └────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────────────────────┘
                                                   │ MCP (`http://localhost:8080/mcp`)
                                                   ▼
                                         Eigenius Kernel &
                                       Reasoning Institution
```

### Repository Layout

```
charmdec/
├── DESIGN.md                        # This document
├── README.md                        # Quick start, MCP setup, Eigenius workflow, verification
├── HOSTING.md                       # Single-port macOS + PM2 + reverse-proxy hosting guide
├── package.json                     # Workspace root (`lemmascript`, `lemmascript-quint`, core/specs/server/web)
├── LemmaScript-files.txt            # CI + local `lsc check` manifest
├── .github/workflows/verify.yml     # CI: Dafny + Quint TLC + MBT + server tests + web build
├── .agents/skills/charmdec/         # On-demand agent skill + Canvas view spec reference
├── core/                            # Verified pure TypeScript core (LemmaScript -> Dafny)
│   ├── src/
│   │   ├── ledger.ts                # Types, epistemic rules, apply(), recompute(), summary()
│   │   ├── ops.ts                   # Replay, projections, and retract impact preview helpers
│   │   ├── ledger.dfy.gen           # Generated by `lsc check --backend=dafny`
│   │   └── ledger.dfy               # Hand-discharged inductive proofs (additions-only)
│   └── test/
│       └── ledger.test.ts           # Unit tests (positive + negative controls)
├── specs/                           # Quint protocol specs + mutation + MBT
│   ├── ledger.contracts.qnt         # Emitted strictly by `lemmascript-quint check`
│   ├── contracts.manifest.json      # Contract emission manifest
│   ├── protocol.qnt                 # Multi-turn, parallel tools, script reruns, retraction/supersession
│   ├── protocol_exhaustive.qnt      # Small finite instance for exhaustive TLC verification
│   └── mbt.test.ts                  # `lemmascript-quint/connect` MBT driving the real LedgerStore
├── server/                          # Trusted shell: Express + `node:sqlite` + QuickJS-WASM + MCP
│   └── src/
│       ├── index.ts                 # CLI entry (`HOST`, `PORT`, `CHARMDEC_WEB_DIST`, `CHARMDEC_MCP_TOKEN`)
│       ├── app.ts                   # REST API, `/api/events` SSE bus, stateless `/mcp` (405 non-POST), `web/dist` SPA serving
│       ├── store/                   # SQLite event-sourced LedgerStore (`WAL` + `busy_timeout`), blobs, views, annotations, promotions
│       ├── anchors/                 # Exact substring span + JSONPath verifier
│       ├── runner/                  # QuickJS-WASM EvidenceCtx + hardened Docker derivePython
│       ├── mcp/                     # Parallel MCP manager reading `registry.json` + error-envelope detection
│       ├── mcp-server/              # CharmDec's own 13-tool MCP server (HTTP + stdio)
│       ├── eigenius/                # Eigon-JSON exporter (`reflection` / `prov`) + promotion manifest
│       ├── events/                  # `WorkspaceEventBus` for live browser sync
│       ├── llm/                     # Multi-provider streaming (Anthropic, OpenAI, Gemini, Vertex, Bedrock, Ollama)
│       └── chat/                    # Turn orchestrator, `submit_claims` + bounded repair loop
├── web/                             # Full-width Evidence-First React SPA (Vite + Tailwind + Zustand)
│   └── src/
│       ├── stores/workspaceStore.ts # Single HMR-safe SSE stream, workspace state, What-If state, inspector history
│       ├── lib/                     # Epistemic UI, Eigenius UI + EigenQL builder, pure Dafny `whatif.ts` simulator
│       └── components/              # Retractable Sidebar, WorkbenchPane, InspectorDrawer, ChatPane, Graph/Proofs/Canvas/Eigenius/Claims/Evidence/Scripts tabs
└── mcp-servers/                     # Git submodule (`CHARM-BDF/charm-mcp-servers`)
```

---

## 3. Epistemic Data Model & Verified Core (`core/ledger.ts`)

### 3.1 Verification Boundary

| Verified in `core/` (LemmaScript → Dafny) | Checked in `specs/` (`lemmascript-quint`) | Trusted Shell (`server/`, `web/`) |
|---|---|---|
| Disjoint `kind` vs. `status` semantics | Multi-turn interleaving & parallel tool completions | LLM API streaming & SSE transport |
| Tool-class anti-laundering (`compute` ≠ `observed`) | Out-of-order arrivals, retries, mid-turn cancellation | MCP subprocess I/O & `registry.json` loading |
| Epistemic ceiling (`derived` over `inferred` → `inferred`) | Cross-turn citation, retraction, & supersession cascades | Exact span / JSONPath matching → `AnchorWitness` |
| Grounding soundness (valid, non-retracted evidence + verified anchor) | Script re-run generations invalidating stale downstream claims | QuickJS-WASM & Docker sandbox isolation |
| DAG acyclicity & Rule 5 transitive failure propagation | Contract adequacy via `lemmascript-quint mutate` | SQLite durability & blob storage |
| Exact summary & warrant-ratio counts | Zero runtime drift via `lemmascript-quint/connect` MBT | React UI rendering & syntax/span highlighting |

### 3.2 LemmaScript + Quint-Friendly Types

To ensure strict, fail-closed emission into both Dafny and `.contracts.qnt`, `core/ledger.ts` uses only `boolean`, integer `number` (`int`/`nat`), string literal unions, records, discriminated unions, arrays, `Set`, and `Map`. **No floats, no `T | undefined`, no regexes, no `JSON.parse`.**

```ts
//@ backend dafny

// Sequential 0-based indices into Ledger arrays (formatted as E1, C1 at UI edge)
export type EvidenceId = number;
export type ClaimId = number;

export type OptId =
  | { tag: "absent" }
  | { tag: "present"; id: number };

export type ToolClass =
  | "observation"   // Database / structured API (MediKanren, ChEMBL, ClinVar, HPA, ...)
  | "literature"    // Published text / abstracts (PubMed, guidelines)
  | "compute"       // Pure JS/TS derive or sandboxed Python compute
  | "unclassified"; // Third-party / undeclared server (fail-closed: cannot certify `observed`)

export type EvidenceStatus =
  | "valid"         // Non-empty result from tool or compute
  | "empty"         // Tool returned no data (cannot ground any claim)
  | "error"         // Tool or compute failed (cannot ground any claim)
  | "retracted";    // Explicitly retracted by user or invalidated by upstream retraction

export interface EvidenceRecord {
  id: EvidenceId;
  toolClass: ToolClass;
  status: EvidenceStatus;
  derivedFrom: EvidenceId[]; // Mechanical upstream evidence handles (non-empty for ctx.derive / chained ctx.observe)
  supersededBy: OptId;       // Set when a pipeline re-run replaces this evidence generation
}

export type ClaimKind =
  | "observed"
  | "declared"
  | "derived"
  | "marked";

export type ClaimStatus =
  | "certified"       // Mechanically grounded + all premises certified
  | "inferred"        // Explicit `marked` inference (or capped `derived`) on grounded premises
  | "unverified"      // Valid evidence ID, but anchor/excerpt check failed
  | "premise_failed"  // Own local check ok, but >=1 direct/transitive premise or input evidence failed
  | "rejected"        // Invalid/empty/retracted evidence, missing premises, unknown ID, self-loop, or cycle
  | "superseded"      // Replaced by a newer ClaimId (kept permanently for audit trail!)
  | "retracted";      // Explicitly retracted by user

export interface ClaimRecord {
  id: ClaimId;
  claimedKind: ClaimKind;     // What the LLM / author asked for
  effectiveKind: ClaimKind;   // Server-enforced kind (anti-laundering may downgrade observed -> derived)
  evidenceId: OptId;          // Optional backing EvidenceId
  anchorVerified: boolean;    // Witness produced by trusted exact span / JSONPath verifier
  hasLocator: boolean;        // Witness for declared claims (PMID / DOI / NCT / URL)
  premises: ClaimId[];        // Referenced upstream claims (cross-turn allowed!)
  supersedes: OptId;          // Prior ClaimId this revision replaces (for bounded repair / updates)
  supersededBy: OptId;        // Newer ClaimId if superseded
  retracted: boolean;         // User-level retraction flag
  status: ClaimStatus;        // Mechanically computed — never trusted from caller
}

export interface Ledger {
  evidence: EvidenceRecord[];
  claims: ClaimRecord[];
}

export type LedgerOp =
  | { tag: "record_evidence"; toolClass: ToolClass; status: EvidenceStatus; derivedFrom: EvidenceId[] }
  | { tag: "retract_evidence"; evidenceId: EvidenceId }
  | { tag: "assert_claim"; claimedKind: ClaimKind; evidenceId: OptId; anchorVerified: boolean; hasLocator: boolean; premises: ClaimId[] }
  | { tag: "supersede_claim"; oldClaimId: ClaimId; claimedKind: ClaimKind; evidenceId: OptId; anchorVerified: boolean; hasLocator: boolean; premises: ClaimId[] }
  | { tag: "retract_claim"; claimId: ClaimId };
```

> **Note on human-readable payloads:** Raw tool text, JSON blobs, exact anchor spans/JSONPaths, claim prose, `reasoning`, `sourceIds`, and `code` live in SQLite keyed by `(workspaceId, evidenceId)` / `(workspaceId, claimId)`. The verified core operates solely on the crisp structural skeleton above, so Dafny proofs stay fast and Quint models stay finite and clean.

### 3.3 Core Epistemic Rules & Dafny Invariants

Every `LedgerOp` runs through `apply(ledger, op)` which updates the append-only arrays and runs deterministic propagation (`recompute`):

1. **Append-only audit trail (Monotonicity):**
   - `evidence.length` and `claims.length` never shrink.
   - `evidence[i].id === i` and `claims[j].id === j` for all valid indices.
   - Retracting or superseding *never* deletes a record; it only flips status/links so full history remains auditable.
2. **Tool-class anti-laundering (`resolveEffectiveKind`):**
   - If `claimedKind === "observed"` and backing evidence has `toolClass === "compute"`, `effectiveKind` is forced to `"derived"`.
   - If `claimedKind === "observed"` and backing evidence has `toolClass === "unclassified"`, it cannot certify as `"observed"` (downgraded / rejected unless explicitly classified).
   - If `claimedKind === "observed"` and backing evidence has `toolClass === "literature"`, `effectiveKind` is reclassified to `"declared"`.
3. **No self-certified inferences (`computeLocalStatus`):**
   - `marked` claims require `premises.length > 0` and can **never** exceed `status === "inferred"`.
   - `derived` claims without a valid `compute` evidence handle (premise-only derivations) are capped at `"inferred"`.
   - `observed` and `declared` claims require an existing `evidenceId` with `evidence.status === "valid"` (never `empty`, `error`, or `retracted`) and `anchorVerified === true` to reach `"certified"`; valid evidence with `!anchorVerified` becomes `"unverified"`.
4. **DAG integrity & cycle rejection:**
   - Any claim referencing an out-of-range premise ID (`p < 0 || p >= claims.length`), referencing itself (`p === id`), or participating in any directed premise cycle is unconditionally `"rejected"`.
   - Any claim whose `evidenceId` is `derivedFrom` a retracted/errored upstream evidence record propagates that failure even if the claim didn't manually list an upstream claim!
5. **Rule 5 — Asymmetric transitive failure propagation + Epistemic ceiling:**
   - Failing statuses are `rejected | unverified | premise-failed | retracted`.
   - If any direct or transitive premise has a failing status (or if any transitive `derivedFrom` evidence is `retracted`/`error`), every active dependent (`certified` or `inferred`) flips to `"premise-failed"`.
   - If a `derived` claim reached `"certified"` locally, but *any* direct or transitive premise has status `"inferred"`, its status is capped at `"inferred"`.
   - **Superseded claims** stay `"superseded"` (distinct from failing, so revising `C1 → C4` does not break unaffected history, while any downstream claim still pointing directly at `C1` gets flagged as stale / redirected in the UI — we will make the exact `superseded` propagation rule explicit in `ledger.ts` and check it in Quint!).
6. **Idempotence & Exact Summary Partition:**
   - `recompute(recompute(L)) === recompute(L)`.
   - `summary(L)` tallies active (non-superseded) claims by `effectiveKind` and `status`, proven to sum exactly to the count of active claims.

### 3.4 `lemmascript-quint` Protocol, Mutation & MBT Plan (`specs/`)

1. **Strict contract emission:**
   `lemmascript-quint check core/src/ledger.ts` compiles `core/src/ledger.ts` contracts into `specs/ledger.contracts.qnt` (failing closed on any unsupported construct).
2. **Protocol state machine (`specs/protocol.qnt`):**
   Models realistic multi-turn execution with non-deterministic interleavings:
   - Multiple concurrent in-flight MCP tool calls (`Pending → CompletedValid | CompletedEmpty | Failed | Cancelled`).
   - Script runs creating chained `observe → derive` evidence handles (`derivedFrom` edges).
   - Multi-turn `submit_claims` with bounded repair (`AssertClaim` fails → `SupersedeClaim` repairs within retry cap `K`).
   - User-initiated `RetractEvidence` or script re-run invalidating an earlier evidence generation.
   - **Protocol safety invariants:**
     - `NoLaunderedCertification`: no active `certified` claim has `effectiveKind == "marked"`, or `effectiveKind == "observed"` backed by `compute` evidence.
     - `GroundingSoundness`: every active `certified` `observed`/`declared` claim points to an existing `valid` evidence entry with `anchorVerified == true` and all transitive `derivedFrom` ancestors `valid`.
     - `CeilingHolds`: no active `certified` claim depends (directly or transitively) on an `inferred` premise.
     - `Rule5Soundness`: no active `certified` or `inferred` claim depends on a `rejected`, `unverified`, `premise-failed`, or `retracted` premise.
     - `AuditMonotonicity`: evidence/claim counts only grow; prior IDs are immutable.
3. **Contract adequacy (`lemmascript-quint mutate`):**
   Mutates every `//@ ensures` clause (and boolean sub-conjunct) on `resolveEffectiveKind`, `computeLocalStatus`, `propagateStep`, and `apply` against `specs/protocol.qnt` invariants to confirm no contract clause is redundant or too weak.
4. **Exhaustive TLC verification (`specs/protocol_exhaustive.qnt`):**
   Runs `lemmascript-quint verify --verifier=tlc` on a small finite bound (e.g. 3 evidence entries, 4 claims, 1 retraction, 1 supersession) to exhaustively check all reachable states.
5. **Lossless MBT (`specs/mbt.test.ts`):**
   Uses `runQuintMBT` from `lemmascript-quint/connect` to replay Quint ITF traces directly against the real SQLite-backed `LedgerStore` and assert canonical state equality at every step.

---

## 4. Programmability: Epistemic Code-Mode (`EvidenceCtx`)

### 4.1 The `EvidenceCtx` Surface

Both ad-hoc LLM scripts (`run_script` tool) and saved/parameterized user scripts execute against a single typed capability object `ctx`:

```ts
export interface EvidenceHandle<T = unknown> {
  readonly id: EvidenceId;        // Server-minted sequential ID (E1, E2, ...)
  readonly kind: "observed" | "declared" | "derived";
  readonly value: T;              // Parsed JSON or text value (deep-frozen inside sandbox)
}

export interface EvidenceCtx {
  // Call an `observation` MCP tool (read-only). Parallelizable via Promise.all!
  observe<T = unknown>(
    tool: string,
    args: Record<string, unknown>,
    opts?: { from?: EvidenceHandle[] }
  ): Promise<EvidenceHandle<T>>;

  // Call a `literature` MCP tool (read-only). Extracts/records source locators.
  declare<T = unknown>(
    tool: string,
    args: Record<string, unknown>,
    opts?: { from?: EvidenceHandle[] }
  ): Promise<EvidenceHandle<T>>;

  // Pure JS/TS transform executed in a FRESH pure QuickJS isolate receiving ONLY `inputs`.
  derive<Inputs extends Record<string, EvidenceHandle>, R = unknown>(
    label: string,
    inputs: Inputs,
    fn: (values: { [K in keyof Inputs]: Inputs[K]["value"] }) => R
  ): Promise<EvidenceHandle<R>>;

  // Scientific Python transform executed in hardened, networkless Docker receiving ONLY `inputs`.
  derivePython<Inputs extends Record<string, EvidenceHandle>, R = unknown>(
    label: string,
    inputs: Inputs,
    pythonCode: string
  ): Promise<EvidenceHandle<R>>;

  // Emit structured claims directly from a script (optional — chat can also call submit_claims)
  claim(spec: ClaimInput): Promise<ClaimId>;
}
```

### 4.2 Unifying Chat & Scripts

- **Direct tool call in chat**: When the LLM calls `medik__get-everything` directly in chat, the orchestrator routes it through the exact same `ctx.observe(...)` handler (parallelized with `Promise.all` across all tool calls in a turn!).
- **Script cell in chat (`run_script` tool)**: When a task involves filtering large responses, batching across 15 genes, joining ChEMBL + PubMed, or running statistical tests, the LLM emits a concise TypeScript script. The raw 60KB tool outputs stay in the server Evidence Store (`E1, E2`), while only the concise derived result (`E3`) and handle IDs enter the LLM's context window.
- **Zero-LLM workflow export**: Any chat turn's sequence of `observe`/`declare`/`derive` calls can be deterministically serialized into a clean, parameterized TypeScript script — replacing `charmchat`'s fragile LLM-based `{{mustache}}` extraction.

### 4.3 Sandbox & Security Model

| Layer | Threat | Mechanism |
|---|---|---|
| **Orchestration scripts (`TS/JS`)** | RCE, host `fs`/`env`/API key access, infinite loops, OOM | **QuickJS-WASM** (`quickjs-emscripten`): zero ambient authority (no `process`, `fs`, `fetch`, `env`), 64MB memory limit, hard CPU interrupt timeout, max tool-call budget (e.g. 30 calls/script). Host exposes *only* `ctx.*` callbacks. |
| **Pure transforms (`ctx.derive`)** | Hidden closure state, unlogged data smuggling | Each `ctx.derive` serializes `fn.toString()` + declared `inputs` values into a **fresh, capability-free QuickJS isolate** (not even `ctx.observe` is present). Exact source + SHA-256 hash stored on the evidence node. |
| **Python compute (`ctx.derivePython`)** | Container escape, data exfiltration, lingering processes, quote injection | Hardened Docker invocation: `--rm --network=none --read-only --tmpfs /tmp:rw,noexec,size=64m --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=64 --memory=256m --cpus=1.0 --user nobody`. Inputs mounted read-only at `/app/inputs/inputs.json:ro` (no string interpolation). Named container + `docker kill` on timeout. |
| **Prompt injection from MCP outputs** | Untrusted paper/DB text hijacking tools | Autonomous execution restricted to tools tagged `effect: "read"` in `registry.json`. Any `effect: "write"` or unclassified tool requires explicit user approval. Optional workspace-level **"Approve scripts before running"** gate. |

---

## 5. Exact Anchoring, Structured Claim Submission & Bounded Repair

### 5.1 Replacing Fuzzy Regex Excerpts with Exact Anchors

In `charmchat`, excerpt verification relies on an 80% regex token-overlap heuristic against raw text, and `<provenance>` is regex-scraped from free-form markdown. In `charmdec`:

1. **Structured `submit_claims` tool** (no `<provenance>` XML blocks in prose):
   During a chat turn, the LLM calls `submit_claims({ claims: [...] })` (and references returned IDs `[C1], [C2]` in its prose). Nothing raw leaks into the text stream.
2. **Exact Anchor Formats** verified deterministically by `server/src/anchors/`:
   - `jsonpath`: e.g. `{ type: "jsonpath", path: "$.results[2].ic50_nm", expected: "14.2" }` — resolves the JSON path in the stored evidence payload and verifies exact value match, recording exact character offsets in the pretty-printed JSON for UI highlighting.
   - `span`: e.g. `{ type: "span", quote: "p.Leu44Pro reduces binding sites to below 4% of wild-type" }` — exact case-normalized verbatim substring search returning `[startOffset, endOffset)` against the stored text (no partial 80% token fuzzy pass!).
   - `whole`: for small scalar compute outputs (e.g., `ctx.derivePython` returning `{ u: 12, p_value: 0.003 }`), anchors to the full structured output.
   - The verifier produces a deterministic `AnchorWitness { verified: boolean, startOffset?: number, endOffset?: number, resolvedPath?: string }` and passes `anchorVerified: witness.verified` into the verified `core/ledger.ts`.

### 5.2 Bounded In-Loop Repair with Zero Silent Erasure

Every workspace supports two verification modes (default: **Assisted**):

- **Assisted Mode (`maxRepairRounds = 2`)**:
  - When `submit_claims` runs through `apply()`, every claim is appended permanently to the Ledger.
  - If any claim fails mechanical verification (`unverified` bad anchor, `rejected` missing premise/cycle, or anti-laundering downgrade), `submit_claims` returns exact per-claim diagnostics to the LLM.
  - The LLM may call `submit_claims` again using `supersedes: "C2"` (`SupersedeClaim`) to fix clerical/anchoring errors.
  - The UI displays the latest active claim cleanly with a subtle **`1 revision`** pill that expands to reveal the prior rejected attempt — **nothing is ever erased from the audit trail**.
- **Strict Audit / Eval Mode (`maxRepairRounds = 0`)**:
  - First submission is final and graded immediately (ideal for CureBench and hallucination benchmarks).

---

## 6. Shared MCP Submodule (`charm-mcp-servers`)

Refactor the 11 app-agnostic MCP servers out of `charmchat/mcp-servers/` into a shared git submodule consumed by both `charmchat` and `charmdec` (leaving `workflow-mcp` inside `charmchat`):

- `chembl-mcp`, `clinicalTrialGov-mcp`, `dgidb-mcp`, `hpa-mcp`, `id-finder-mcp`, `medik-mcp`, `pubmed-mcp`, `python-mcp`, `string-db-mcp`, `tooluniverse-mcp`, `variant-domain-mcp`.

Add a declarative **`registry.json`** at the submodule root so neither app relies on fragile tool-name string prefixes:

```json
{
  "servers": {
    "medik":           { "toolClass": "observation", "effect": "read" },
    "id-finder":       { "toolClass": "observation", "effect": "read" },
    "chembl":          { "toolClass": "observation", "effect": "read" },
    "clinical-trials": { "toolClass": "observation", "effect": "read" },
    "hpa":             { "toolClass": "observation", "effect": "read" },
    "dgidb":           { "toolClass": "observation", "effect": "read" },
    "string-db":       { "toolClass": "observation", "effect": "read" },
    "variant-domain":  { "toolClass": "observation", "effect": "read" },
    "pubmed":          { "toolClass": "literature",  "effect": "read" },
    "python":          { "toolClass": "compute",     "effect": "read" },
    "tooluniverse":    {
      "toolClass": "observation",
      "effect": "read",
      "toolOverrides": {
        "pubmed_*":   { "toolClass": "literature" },
        "europepmc_*":{ "toolClass": "literature" }
      }
    }
  }
}
```

Unlisted/third-party servers default to `{ "toolClass": "unclassified", "effect": "read" }` (fail-closed for `observed` certification until explicitly classified by the user).

---

## 7. Persistence, MCP Live Canvas, Eigenius Integration & UI

### 7.1 Server-Owned SQLite Store (`node:sqlite`)

`charmdec/server` is the single source of truth via Node's built-in `node:sqlite` (`WAL` mode, `busy_timeout = 5000`, foreign keys enforced):
- `workspaces` (`id`, `name`, `repair_mode`, `max_repair_rounds`, `created_at`, `updated_at`)
- `ledger_ops` (`workspace_id`, `seq`, `op_json`, `created_at`) — authoritative append-only log replayed through verified `apply()`
- `evidence_blobs` (`workspace_id`, `evidence_id`, `tool_name`, `args_json`, `content_text`, `pretty_text`, `content_hash`, `is_json`, `code_text`, `runtime`, `artifacts_json`, `created_at`)
- `claim_meta` (`workspace_id`, `claim_id`, `statement`, `reasoning`, `anchor_json`, `witness_json`, `source_ids_json`, `turn_id`, `created_at`)
- `messages` (`id`, `workspace_id`, `turn_id`, `role`, `content`, `tool_calls_json`, `claim_ids_json`, `script_run_id`, `created_at`)
- `scripts` & `script_runs` — saved parameterized protocols (`params` specs + TypeScript source) and execution history linked by `script_id`
- `canvas_views` (`id`, `workspace_id`, `slug`, `kind`, `title`, `description`, `spec_json`, `created_at`, `updated_at`) — structured `table`, `matrix`, `brief`, and `chart` views with unique `(workspace_id, slug)` upsert
- `user_annotations` (`id`, `workspace_id`, `target_type`, `target_id`, `stance`, `body`, `status`, `resolution`, `created_at`, `updated_at`) — two-way human ↔ agent review loop (`approved` / `disputed` / `note`)
- `eigenius_promotions` (`id`, `workspace_id`, `target_type`, `target_id`, `branch`, `layer_id`, `resource_iri`, `task_id`, `verdict`, `notes`, `proof_json`, `created_at`) — recorded Eigenius kernel commits, verdicts, and optional structured proof ASTs (`EigeniusProofSpec`)

### 7.2 MCP-Connected Live Canvas, Single-Port Serving & Two-Way Annotations

CharmDec exposes itself as a 13-tool MCP server over **stateless Streamable HTTP** (`/mcp`, returning clean `405 Method Not Allowed` with `Allow: POST` on non-`POST` requests and supporting optional Bearer auth via `CHARMDEC_MCP_TOKEN`) and **stdio** (`npm run mcp`):
- External agents (Antigravity, Claude Code, Cursor) query biomedical tools (`charmdec_call_tool`), inspect exact offsets (`charmdec_inspect_evidence`), run & save reusable QuickJS protocols (`charmdec_run_script`), submit anchored claims (`charmdec_submit_claims`), publish live visual views (`charmdec_publish_view`), and resolve human reviewer notes (`charmdec_resolve_annotation`).
- Every server mutation publishes a `{ workspaceId, reason }` event over `WorkspaceEventBus` to a **single multiplexed SSE stream** (`/api/events`) in the browser (deferred until after `window.load` and deduplicated across Vite HMR / React `StrictMode` so the HTTP/1.1 connection pool is never exhausted).
- In production (`npm run build && npm run start`), Express serves the built React SPA (`web/dist`), `/api/*`, `/api/events`, and `/mcp` from a single configurable `HOST`/`PORT` (see `HOSTING.md`).

### 7.3 Programmatic Eigenius Kernel Integration (`server/src/eigenius/`)

CharmDec acts as the **epistemic staging & review workbench** upstream of [Eigenius](https://github.com/eigenius/eigenius):
- `charmdec_prepare_promotion` exports curated verified claims, backing evidence, and PubMed/DOI citations as ontology-compliant Eigon-JSON (supporting both `ontologyMode: "reflection"` for `urn:eigenius:reflection:*`-seeded kernels and `"prov"` for `urn:eigenius:prov:*`), automatically skipping disputed, unverified, or explicitly excluded artifact claims.
- Agents load the bundle into Eigenius via `eigenius_load`, optionally formalize multi-premise synthesis claims as `urn:eigenius:reasoning:ReasoningSentence` resources carrying EigenTT `JustifiedBy` certificates (checked by Eigenius's AutoOnLoad `qc_validate_justification` gate) or Measurements institution plans (`qc_validate_analysis_plan`), and record committed layer provenance plus optional structured `proof` ASTs back onto CharmDec via `charmdec_record_promotion`.

### 7.4 Full-Width Evidence-First Workbench UI (`charmdec/web`)

Full-width workbench importing `charmdec/core` directly for status, summary, and counterfactual impact projections — with a **retractable left workspace sidebar** (`⌘B`/`Ctrl+B`, persisted in `localStorage`), calm segmented top bar, collapsible right-hand built-in Chat drawer, and non-yanking right-hand **Side Peek `InspectorDrawer`** (with back-history stack, sticky What-If toggle, 2-step permanent retract confirmation, and `Esc` close):

- **Graph Tab (`EvidenceGraph.tsx`):** Interactive pan/zoom SVG provenance DAG laid out in columns: raw `Evidence Sources` → `Derived Computations` → `Verified Claims` → `Synthesis Layer` → `Notebook Views` → **`Eigenius Kernel`** layers (indigo for `Loaded`, emerald for `Verified · Holds`). Hovering any node traces its full transitive upstream + downstream lineage; toggling **What-If** lets you click any `E#` or `C#` to simulate retraction without mutating the ledger.
- **Proofs Tab (`ProofsTab.tsx`):** Minimalist Gentzen natural-deduction renderer displaying recursive derivation trees with horizontal inference bars (double emerald bar + rule label + `✓ Holds` for Eigenius-verified derivations and statistical `InstitutionVerdict` leaves; single bar for CharmDec syntheses), verbatim anchor quote footnote on hover, scrollable wide-tree layout, and inline **What-If Mode**. Defensively parses n-ary `and`/`or`/`children`, curried binary `App` (`left`/`right`), and `InstitutionVerdict` proof ASTs.
- **Notebook Tab (`CanvasTab.tsx`):** Live rendered `brief`, `matrix`, `table`, and `chart` views with clickable `C#`/`E#` pills, inline human annotation bars, and live Rule 5 broken-backing indicators (while keeping intentional `gap` matrix cells neutral).
- **Eigenius Tab (`EigeniusTab.tsx`):** Committed kernel layers, KPI strip (layers, promoted claims/evidence, verified verdicts), clickable promoted resources with Eigenius URNs, ready-to-copy **EigenQL** queries, and a **Not Yet Promoted / Excluded** panel distinguishing filtered artifacts from synthesis claims ready for formalization.
- **Claims & Evidence Tabs (`ClaimsTab.tsx`, `EvidenceTab.tsx`):** Filterable claim ledger (Assisted vs. Strict Audit toggle, revision trail) and raw payload inspector with exact verified span highlighting, default-filtered error/empty evidence pills (with `Hidden errors/empty (N)` toggle and distinct error badges/callouts), and What-If / confirmed retract controls.
- **Scripts Tab — Protocol Runner (`ScriptsTab.tsx`):** Leads with AI-authored **Protocol Cards** featuring labeled parameter inputs, hidden-by-default code disclosure, per-protocol run history strips, and **Batch Sweep mode** that runs a protocol deterministically across a comma/newline-separated candidate list and auto-publishes a sortable, provenance-backed **Notebook Table** (`slug: sweep-<protocol>`) with zero LLM tokens. Includes a collapsible QuickJS-WASM custom scratchpad with **Generate from Workspace**.
- **Non-Destructive What-If Retract Simulator (`web/src/lib/whatif.ts`):** Applies the Dafny-verified `retractEvidence` / `retractClaim` transitions purely in memory across one or multiple toggled `E#`/`C#` targets, surfacing a persistent amber preview banner with blast-radius counts (broken claims + invalidated Eigenius layers) synchronized live across `Proofs`, `Graph`, `Evidence`, and `InspectorDrawer`.

---

## 8. Implementation & Verification Status

| Phase | Deliverable | Status |
|---|---|---|
| **Phase 0** | `charmdec/DESIGN.md` | Complete |
| **Phase 1** | `charmdec/core` + `charmdec/specs` (LemmaScript Dafny proofs, Quint contract emit, exhaustive TLC `Safety` proof, mutation adequacy, `quint-connect` MBT using published `lemmascript` / `lemmascript-quint` packages) | **Shipped & CI-verified** |
| **Phase 2** | Shared `CHARM-BDF/charm-mcp-servers` submodule + declarative `registry.json` | **Shipped** |
| **Phase 3** | `charmdec/server` (SQLite event-sourced store, exact `span`/`jsonpath` anchors, QuickJS-WASM + Docker Python runner, parallel MCP client, multi-provider chat + bounded repair, single-port `web/dist` + `/mcp` hardening) | **Shipped** |
| **Phase 4** | Full-width Workbench UI (retractable sidebar, SVG Evidence Graph, Gentzen `Proofs` tab, What-If Retract simulator, Side Peek Inspector, Claims, error-filtered Evidence, Protocol Runner + Batch Sweeps, collapsible Chat drawer) | **Shipped** |
| **Phase 5** | MCP-Connected Live Canvas (`/mcp` stateless HTTP + stdio, live `table`/`matrix`/`brief`/`chart` views, two-way human ↔ agent annotations, on-demand `.agents/skills/charmdec` skill) | **Shipped** |
| **Phase 6** | Eigenius Kernel Integration (`charmdec_prepare_promotion`, `charmdec_record_promotion` with `proof_json`, `ReasoningSentence` & `InstitutionVerdict` → `Verdict: Holds` workflow, Graph/Proofs/Inspector/`Eigenius` tab UI) | **Shipped** |
| **Phase 7** | GitHub Actions CI (`.github/workflows/verify.yml` running `npm run verify:all`: Dafny, Quint emit + TLC, core/MBT/server tests, web build, and generated-file drift check) & macOS single-port hosting (`HOSTING.md`) | **Shipped** |
