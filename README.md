# CharmDec

An evidence-first, programmable AI research workbench built around a **Dafny-verified epistemic ledger** ([LemmaScript](https://github.com/midspiral/LemmaScript)) and a **model-checked multi-turn protocol** ([lemmascript-quint](https://github.com/midspiral/lemmascript-quint)).

See [DESIGN.md](DESIGN.md) for the full architecture and verification boundary.

## Key Capabilities

- **Persistent Cross-Turn Epistemic Ledger (`core/`, `server/src/store/`):** Server-authoritative event-sourced SQLite store (`node:sqlite`) where every evidence record (`E1, E2, …`) and claim (`C1, C2, …`) passes through the Dafny-verified `apply()` state machine.
- **Epistemic Code-Mode (`server/src/runner/`):** Run TypeScript scripts in **QuickJS-WASM** (zero ambient authority, 64 MB memory cap, CPU interrupt guard, fresh capability-free isolate per `ctx.derive`) plus hardened networkless Docker Python (`ctx.derivePython`) with read-only JSON inputs.
- **Exact Anchor Verification & Bounded Repair (`server/src/anchors/`, `server/src/chat/`):** Structured `submit_claims` tool with deterministic `span`, `jsonpath`, and `whole` anchors. Switch per workspace between **Assisted** mode (bounded `SupersedeClaim` repairs with full audit trail) and **Strict Audit** mode (0 retries).
- **Shared MCP Submodule (`mcp-servers/`):** Consumes [`CHARM-BDF/charm-mcp-servers`](https://github.com/CHARM-BDF/charm-mcp-servers) with declarative `registry.json` tool classes (`observation`, `literature`, `compute`, fail-closed `unclassified`) and `effect: "read"`.
- **Two-Pane Evidence Workbench UI (`web/`):** Clickable inline `[C1]` badges jump straight to highlighted raw evidence spans/JSONPaths, interactive cross-turn Evidence + Claim DAG, live "what breaks if retracted?" impact preview powered directly by the verified core, and an interactive Script Deck.

## Quick Start

```bash
# 1. Initialize shared MCP servers submodule (if not cloned with --recursive)
git submodule update --init

# 2. Install server & web dependencies
npm run install:all

# 3. Configure API keys (copy and edit server/.env)
#    ANTHROPIC_API_KEY=...
#    OPENAI_API_KEY=...
#    GOOGLE_API_KEY=...

# 4. Run server (:3002) and web UI (:5174)
npm run dev
```

Open http://localhost:5174.

## Verification & Testing

```bash
# Dafny verification (59 VCs, 0 errors)
dafny verify --unicode-char:true core/src/ledger.dfy

# Quint contract emission + exhaustive TLC proof (196,426 states, 0 violations)
npm run verify:quint:emit
npm run verify:quint:tlc

# Contract mutation adequacy
npm run verify:quint:mutate

# Unit tests, Quint MBT (in-memory & SQLite), QuickJS-WASM security tests, and web build
npm run test:core
npm run test:mbt
npm run typecheck:server
npm run test:server
npm run build:web
```
