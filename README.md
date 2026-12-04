# CharmDec

An evidence-first, MCP-connected visual research workbench backed by a **Dafny-verified epistemic ledger** ([LemmaScript](https://github.com/midspiral/LemmaScript)) and a **model-checked multi-turn protocol** ([lemmascript-quint](https://github.com/midspiral/lemmascript-quint)).

Connect your external coding/research agent (Antigravity, Claude Code, Cursor, etc.) to CharmDec via **MCP** so the agent can programmatically query biomedical tools, run sandboxed derivations, submit verified claims, read/resolve your annotations, and push live interactive views (**Tables, Evidence Matrices, Research Briefs, and Charts**) directly to your browser canvas.

See [DESIGN.md](DESIGN.md) for the full architecture and verification boundary.

## Key Capabilities

- **MCP-Connected Live Canvas (`server/src/mcp-server/`, `web/src/components/workbench/CanvasTab.tsx`):** Exposes CharmDec itself as an MCP server over **Streamable HTTP** (`http://localhost:3002/mcp`) and **stdio** (`npm run mcp`). Agents publish structured `table`, `matrix`, `brief`, and `chart` views that stream to the browser in real time over SSE, with live Rule 5 broken-backing detection whenever an underlying `E#` or `C#` fails or is retracted.
- **Two-Way Human ↔ Agent Annotations:** Approve, dispute, or leave notes on any evidence item, claim, canvas view, or workspace directly in the UI. The connected agent sees open annotations via `charmdec_get_workspace` and resolves them via `charmdec_resolve_annotation`.
- **Persistent Cross-Turn Epistemic Ledger (`core/`, `server/src/store/`):** Server-authoritative event-sourced SQLite store (`node:sqlite`) where every evidence record (`E1, E2, …`) and claim (`C1, C2, …`) passes through the Dafny-verified `apply()` state machine.
- **Epistemic Code-Mode (`server/src/runner/`):** Run TypeScript scripts in **QuickJS-WASM** (zero ambient authority, 64 MB memory cap, CPU interrupt guard, fresh capability-free isolate per `ctx.derive`) plus hardened networkless Docker Python (`ctx.derivePython`) with read-only JSON inputs.
- **Exact Anchor Verification & Bounded Repair (`server/src/anchors/`, `server/src/chat/`):** Structured `submit_claims` tool with deterministic `span`, `jsonpath`, and `whole` anchors. Switch per workspace between **Assisted** mode (bounded `SupersedeClaim` repairs with full audit trail) and **Strict Audit** mode (0 retries).
- **Shared MCP Submodule (`mcp-servers/`):** Consumes [`CHARM-BDF/charm-mcp-servers`](https://github.com/CHARM-BDF/charm-mcp-servers) with declarative `registry.json` tool classes (`observation`, `literature`, `compute`, fail-closed `unclassified`) and `effect: "read"`.
- **Full-Width Visual Workbench + Collapsible Chat Drawer (`web/`):** Canvas-first workbench with Claims, interactive DAG, Evidence Inspector with exact span highlighting, Script Deck, and an optional collapsible right-hand built-in chat drawer (supports Vertex AI including `claude-sonnet-5-5`, Anthropic, Bedrock, OpenAI, Gemini, and Ollama).

## Quick Start

```bash
# 1. Initialize shared MCP servers submodule (if not cloned with --recursive)
git submodule update --init

# 2. Install server & web dependencies
npm run install:all

# 3. (Optional) Configure built-in chat provider credentials in server/.env
#    For Google Vertex AI: run `gcloud auth application-default login` and set GOOGLE_CLOUD_PROJECT
#    Or set ANTHROPIC_API_KEY / OPENAI_API_KEY / GOOGLE_API_KEY

# 4. Run server (:3002, REST + SSE + Streamable HTTP MCP) and web UI (:5174)
npm run dev
```

Open http://localhost:5174.

## Connecting an External AI Agent via MCP

### Option A: Streamable HTTP (Recommended — live updates straight into the open browser)

While `npm run dev` (or `npm run dev:server`) is running, CharmDec serves its MCP endpoint at:

```text
http://localhost:3002/mcp
```

**Claude Code:**
```bash
claude mcp add --transport http charmdec http://localhost:3002/mcp
```

**JSON MCP config (Antigravity / Cursor / Claude Desktop):**
```json
{
  "mcpServers": {
    "charmdec": {
      "url": "http://localhost:3002/mcp"
    }
  }
}
```

### Option B: Stdio MCP (Direct SQLite access without running the HTTP server)

```bash
npm run mcp
```

### Exposed CharmDec MCP Tools

| Tool | Purpose |
| --- | --- |
| `charmdec_list_workspaces` | List workspaces with ledger health & open annotation counts |
| `charmdec_create_workspace` | Create a new workspace (auto-switches connected browser) |
| `charmdec_get_workspace` | Read full verified ledger summary, claims, evidence, views, and open human annotations |
| `charmdec_list_tools` | Inspect connected biomedical MCP servers & available tools |
| `charmdec_call_tool` | Run any biomedical MCP tool and record verified `E#` evidence |
| `charmdec_inspect_evidence` | Read exact pretty payload & offsets of `E#` for exact anchor verification |
| `charmdec_run_script` | Execute sandboxed QuickJS-WASM `EvidenceCtx` TypeScript script |
| `charmdec_submit_claims` | Submit structured claims with `span`/`jsonpath`/`whole` anchors into the Dafny-verified ledger |
| `charmdec_publish_view` | Publish or upsert (`slug`) a live `table`, `matrix`, `brief`, or `chart` view on the Canvas |
| `charmdec_retract` | Retract an evidence record or claim (cascading Rule 5 across the ledger & live views) |
| `charmdec_resolve_annotation` | Mark a human reviewer note/dispute as addressed with an explanation |

## Verification & Testing

```bash
# Dafny verification (59 VCs, 0 errors)
dafny verify --unicode-char:true core/src/ledger.dfy

# Quint contract emission + exhaustive TLC proof (196,426 states, 0 violations)
npm run verify:quint:emit
npm run verify:quint:tlc

# Contract mutation adequacy
npm run verify:quint:mutate

# Unit tests, Quint MBT (in-memory & SQLite), QuickJS-WASM security tests, MCP server tests, and web build
npm run test:core
npm run test:mbt
npm run typecheck:server
npm run test:server
npm run build:web
```
