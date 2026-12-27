---
name: charmdec
description: >-
  Conduct evidence-first biomedical and scientific research inside CharmDec via
  its MCP server (hosted or local). Use this skill whenever the user wants to
  investigate a question in CharmDec, inspect or respond to their CharmDec
  annotations/disputes, run biomedical MCP tools or sandboxed scripts against
  the verified ledger, submit anchored claims, publish live visual views to
  the CharmDec Canvas, or promote/verify claims in Eigenius.
---

# CharmDec Research Workbench Skill

Use CharmDec as a shared, verifiable research canvas with the user rather than
dumping long walls of raw tool JSON into chat.

## Prerequisites & Target Server Selection

- Connected via MCP (`charmdec_*` tools available; optionally `eigenius_*` for
  formal promotion). If `charmdec_*` tools are not loaded yet, remind the user
  to add their CharmDec `/mcp` URL (hosted endpoint, or `http://localhost:3002/mcp`
  for local dev) in `~/.gemini/config/mcp_config.json` (or
  **Additional Options (...) > MCP Servers**).
- **Hosted vs. Local MCP Servers (Never Assume `localhost`):**
  - Users may have both hosted (`charmdec`, `eigenius`) and local
    (`charmdec-local`, `eigenius-local`) MCP servers connected simultaneously.
  - Default to the primary `charmdec` / `eigenius` pair unless the user asks
    for local, and keep pairs matched (`charmdec` ↔ `eigenius`, or
    `charmdec-local` ↔ `eigenius-local`) so recorded Eigenius layer IDs match
    the server backing the CharmDec instance.
  - **Do not hardcode `http://localhost:3002` or `http://localhost:8080` in chat
    summaries** when calling hosted `charmdec` / `eigenius` servers. Report the
    actual MCP server names used, the CharmDec workspace name/ID, and the
    Eigenius branch/layer IDs.

## Standard Operating Loop

1. **Orient & Read Human Feedback First**
   - Call `charmdec_list_workspaces` to find the active workspace (or
     `charmdec_create_workspace` for a new investigation).
   - Call `charmdec_get_workspace` and inspect:
     - `annotations` with `status: "open"` (prioritize `disputed` items and
       workspace directives).
     - Existing `evidence` (`E#`), `claims` (`C#`), `attacks` (`A#`), and
       `views` (reuse existing `slug`s when updating views rather than
       duplicating cards).
     - Ledger health (`contested`, `defeated`, `premiseFailed`, `rejected`,
       `unverified`, `error` evidence).

2. **Gather Evidence & Compute Deterministically**
   - Discover available biomedical tools with `charmdec_list_tools`.
   - Call individual read-only tools with `charmdec_call_tool` — every call is
     recorded as immutable evidence `E#` with its `toolClass` (`observation`,
     `literature`, `compute`).
   - For multi-step joins, filtering, statistics, or fan-out across multiple
     candidates, run a QuickJS-WASM script via `charmdec_run_script` (use
     `ctx.observe(...)`, `ctx.declare(...)`, and `ctx.derive(...)`).
   - **Populate reusable protocols for the user:** Whenever an investigation
     establishes a repeatable lookup/audit pattern (e.g., checking a candidate
     drug against a target gene and indication), parameterize it via
     `charmdec_run_script` with `saveAs: { name, description }` and clean
     `params`. It appears as a 1-click **Protocol Card** in the UI's `Scripts`
     tab so the user can sweep new candidates with zero LLM drift.
     - Keep `ctx.derive` callbacks strictly pure (they run in a fresh
       capability-free isolate that only sees its explicit `inputs` object — no
       outer closures over `params`).
     - Guard optional handles (`if (h.value !== null) deriveInputs.x = h`)
       because empty tool results cannot feed `ctx.derive`.
   - **Never hide failures:** If a tool returns `status: "error"` or `"empty"`,
     record it as a Coverage Gap in the Canvas brief rather than silently
     skipping it.

3. **Verify Anchors Before Submitting Claims**
   - Call `charmdec_inspect_evidence` on any `E#` you plan to cite so you use
     exact verbatim `span` quotes or verified `jsonpath` expressions from
     `prettyText`.
   - Submit claims via `charmdec_submit_claims` with accurate epistemic kinds:
     - `observed`: direct fact from an `observation` tool with exact anchor.
     - `declared`: claim from a `literature` tool (include `sourceIds` like PMIDs).
     - `derived`: result of a `compute` tool / `ctx.derive` script (with
       `premises` if built on earlier claims).
     - `marked`: synthesis/hypothesis combining `premises` (`["C1", "C2"]`).
   - If a claim lands `unverified` or `rejected`, inspect the returned witness
     reason and revise using `supersedes` (in `assisted` mode) rather than
     leaving broken claims unaddressed.

   **Model Controversies Explicitly with Defeasible Attacks (`charmdec_assert_attack`):**
   - Whenever evidence reveals conflicting trials, methodological confounders,
     broken surrogate bridges, retracted papers, or clinical safety exclusions,
     assert formal dialectical edges with `charmdec_assert_attack` (and retract
     obsolete attacks with `charmdec_retract({ workspaceId, attackId: "A#" })`):
     - **`kind: "rebuts"` (attacks the conclusion):** Counter-evidence supports
       the opposite conclusion. Marks the target **`contested`** (still standing,
       highlighted with `⚔`) and caps any downstream `derived` claim over it at
       `inferred`.
     - **`kind: "undercuts"` (attacks the inference link / warrant):** Even if
       the target's premises are true, the generalization or warrant fails here
       (e.g., enrollment-age confounder, route-of-administration difference,
       surrogate-endpoint failure, or paper retraction). Pass optional 0-based
       `targetGroupIdx` to undercut a single disjunctive `premiseGroups` path, or
       omit it to undercut the whole claim. Marks the target **`defeated`** when
       all support paths are undercut, which automatically deactivates any
       outgoing attacks from that target and **reinstates** what it attacked.
     - Note: `charmdec_prepare_promotion` automatically excludes `defeated`
       claims (always) and `contested` claims (by default unless
       `includeDisputed: true`).

4. **Publish Live Visual Views to the Canvas**
   - Use `charmdec_publish_view` with stable `slug`s so the UI updates cleanly
     in place:
     - `brief` (`slug: "summary"`): concise synthesis + explicit `gaps`.
     - `matrix` (`slug: "evidence-matrix"`): candidates/hypotheses × evidence
       dimensions (`supports` / `refutes` / `mixed` / `gap`).
     - `table` (`slug: "comparison"` or domain slug): sortable structured rows.
     - `chart` (`slug: "metrics"`): horizontal bar chart or grounded image.
     - `paper` (`slug: "paper-<pmid>"`): Tufte-style annotated Paper Reader
       with sections, inline claim `highlights`, `marginNotes`, optional
       inline `table`/`figure`/`glossary`, and live margin dispute cards from
       `snapshot.attacks`.
   - Always include `evidenceIds` (`["E1"]`) and `claimIds` (`["C1"]`) on rows,
     cells, sections, and bars so the user can click straight to raw evidence
     and so Rule 5 broken-backing warnings update automatically if anything is
     retracted.
   - See [references/view-specs.md](./references/view-specs.md) for exact JSON
     schemas of all five view kinds.
   - **Attach a clickable Markdown Walkthrough (`charmdec_set_walkthrough`):**
     For complex investigations or demos, publish a concise Markdown walkthrough
     to the workspace's toggleable **Walkthrough** pane using
     `charmdec_set_walkthrough({ workspaceId, markdown })`. Relative deep links
     like `[Paper Reader](#tab=canvas&view=summary&inspect=claim:C5)` and
     `[What-If: Retract E3](#tab=proofs&pv=disputes&wi=1&wi_e=E3)` navigate the
     workbench in-place without leaving the walkthrough, and inline `[C#]`
     tokens render as interactive claim badges.

5. **Close the Loop on User Annotations**
   - If the user disputed a claim or evidence item and you confirmed it is
     wrong, retract it via `charmdec_retract` (Rule 5 cascades automatically)
     and update affected Canvas views.
   - Call `charmdec_resolve_annotation` for every user note/dispute you
     addressed with a crisp 1-sentence resolution explaining what changed.
   - In chat with the user, summarize high-level findings and point to the
     updated Canvas views rather than repeating full tables verbatim.

6. **Programmatic Promotion to Eigenius (When Eigenius MCP Is Connected)**
   - **Check the target kernel's ontology first:** Call `eigenius_inspect` on
     `urn:eigenius:justification:Grounds` (or `eigenius_get_schema` on
     `urn:eigenius:prov:ObservationTrace` vs
     `urn:eigenius:reflection:ObservedResource`) and pass the matching
     `ontologyMode` (`"prov"` for D89 `prov` + `justification` kernels, or
     `"reflection"` for legacy reflection kernels) to
     `charmdec_prepare_promotion`.
   - Call `charmdec_prepare_promotion` to filter certified, non-disputed claims
     and emit both:
     - `eigonJsonString` conforming to Eigenius's `prov` / `reflection` and
       `reference` ontologies (load via `eigenius_load`), and
     - `formalizationDocument` (submit via `eigenius_formalize_document` to
       lift claims into kernel-checked `eigentt:proposition` terms).
   - **Formalizing `marked` synthesis claims with real typed rules (D89 `justification` kernels):**
     - **Avoid opaque `prop_C#` receipt-stamping.** Instead of flat nullary
       booleans, model the domain's real scope boundaries as `core:Class` types
       (e.g., `Patient`, `DeliveryRoute`, `TimingWindow`, `Mechanism`),
       parameterized predicates (`eigentt:Axiom` over those classes), and
       **universally quantified `∀` rules** (`Term-Pi` with named binders, plus
       empty `"Term-Pi-name": ""` for non-dependent arrows `A -> B`), anchored
       to CharmDec claims via `prov:had_primary_source` + `prov:DeclarationTrace`.
     - Instantiate universal rules for concrete cases in
       `justification:Conclusion`s using `Grounds.instantiate(val, forallG)`
       and `Grounds.app(fnG, argG)` under `urn:eigenius:eigentt:logic_kernel`.
     - **Always test ≥1 negative control (`policy: "reject"`):** Before
       committing final conclusions, attempt at least one clinically or
       scientifically illegal leap (e.g., substituting an unsafe route,
       out-of-scope cohort, or contraindicated patient) with
       `eigenius_load(autoCommit: true, policy: "reject")`. Confirm the NbE
       kernel rejects it with `TermIllTyped` (leaving the branch untouched) so
       you have proof the rule genuinely enforces its boundary.
   - Once Eigenius commits the verified layer, call `charmdec_record_promotion`
     with the returned `branch`, `layerId`, `resourceIri`s, `verdict`
     (`"loaded"` or `"holds"`), and structured `proof` (`{ proposition, tree,
     negativeControls }`). Including the kernel-rejected `negativeControls`
     (`{ id, label, attemptedClaim, violation, expected, supplied, significance,
     kernelRule, kernelError, rejected: true }`) surfaces side-by-side **Rule
     Boundary Tests** directly in CharmDec's Proofs tab and Side Inspector.
