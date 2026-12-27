import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { SqliteLedgerStore } from "../store/sqlite-store.js";
import type { MCPManager } from "../mcp/manager.js";
import type { WorkspaceEventBus } from "../events/bus.js";
import {
  hasSourceLocator,
  parseJsonPath,
  resolveJsonPath,
  verifyAnchor,
} from "../anchors/verify.js";
import {
  executeEpistemicScript,
  isEmptyToolOutput,
} from "../runner/quickjs-runner.js";
import { serializeScriptParamDefault } from "../runner/param-utils.js";
import {
  previewRetractEvidenceImpact,
  summarizeLedger,
} from "../../../core/src/ops.js";
import { buildEigeniusPromotionBundle } from "../eigenius/export.js";
import type {
  AnchorSpec,
  CanvasViewKind,
  CanvasViewSpec,
  PaperHighlightSpec,
  PaperMarginNoteSpec,
  PaperNoteKind,
  PaperSectionSpec,
  PaperViewSpec,
  ClaimKind,
  EvidenceStatus,
  OptId,
  PromotionTargetType,
  RepairMode,
} from "../types.js";

function parseIndex(raw: unknown, prefix: "E" | "C" | "A"): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^\[|\]$/g, "");
  const m = new RegExp(`^${prefix}(\\d+)$`, "i").exec(trimmed);
  if (m) {
    const n = Number.parseInt(m[1], 10);
    return n >= 1 ? n - 1 : null;
  }
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  return null;
}

function normalizeIdList(raw: unknown, prefix: "E" | "C"): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: number[] = [];
  for (const item of raw) {
    const idx = parseIndex(item, prefix);
    if (idx !== null) out.push(idx);
  }
  return out;
}

/**
 * Normalize human-friendly `E1`/`C1` strings inside view specs into 0-based
 * numeric indices so agents can pass either `["E1", "E2"]` or `[0, 1]`.
 */
function normalizeViewSpec(kind: CanvasViewKind, spec: unknown): CanvasViewSpec {
  const s = (spec || {}) as Record<string, unknown>;
  if (kind === "table" && Array.isArray(s.rows)) {
    return {
      columns: Array.isArray(s.columns) ? s.columns : [],
      rows: s.rows.map((r: Record<string, unknown>) => ({
        ...(r.id ? { id: String(r.id) } : {}),
        cells: (r.cells as Record<string, string | number | boolean | null>) || {},
        ...(r.evidenceIds
          ? { evidenceIds: normalizeIdList(r.evidenceIds, "E") }
          : {}),
        ...(r.claimIds ? { claimIds: normalizeIdList(r.claimIds, "C") } : {}),
        ...(r.note ? { note: String(r.note) } : {}),
      })),
    };
  }
  if (kind === "matrix" && Array.isArray(s.rows)) {
    return {
      columns: Array.isArray(s.columns) ? s.columns.map(String) : [],
      rows: s.rows.map((r: Record<string, unknown>) => {
        const rawCells = (r.cells as Record<string, Record<string, unknown>>) || {};
        const normCells: Record<
          string,
          {
            polarity: "supports" | "refutes" | "mixed" | "gap";
            summary: string;
            evidenceIds?: number[];
            claimIds?: number[];
          }
        > = {};
        for (const [rawKey, cell] of Object.entries(rawCells)) {
          const k = rawKey.replace(/^"(.*)"$/, "$1");
          normCells[k] = {
            polarity:
              (cell.polarity as "supports" | "refutes" | "mixed" | "gap") || "gap",
            summary: String(cell.summary || ""),
            ...(cell.evidenceIds
              ? { evidenceIds: normalizeIdList(cell.evidenceIds, "E") }
              : {}),
            ...(cell.claimIds
              ? { claimIds: normalizeIdList(cell.claimIds, "C") }
              : {}),
          };
        }
        return {
          label: String(r.label || ""),
          ...(r.subtitle ? { subtitle: String(r.subtitle) } : {}),
          cells: normCells,
        };
      }),
    };
  }
  if (kind === "brief") {
    const sections = Array.isArray(s.sections)
      ? s.sections.map((sec: Record<string, unknown>) => ({
          heading: String(sec.heading || ""),
          body: String(sec.body || ""),
          ...(sec.evidenceIds
            ? { evidenceIds: normalizeIdList(sec.evidenceIds, "E") }
            : {}),
          ...(sec.claimIds
            ? { claimIds: normalizeIdList(sec.claimIds, "C") }
            : {}),
        }))
      : [];
    const gaps = Array.isArray(s.gaps)
      ? s.gaps.map((g: Record<string, unknown>) => {
          const evIdx = parseIndex(g.evidenceId, "E");
          return {
            title: String(g.title || ""),
            detail: String(g.detail || ""),
            ...(evIdx !== null ? { evidenceId: evIdx } : {}),
          };
        })
      : undefined;
    return { sections, ...(gaps ? { gaps } : {}) };
  }
  if (kind === "paper") {
    const rawCit =
      s.citation && typeof s.citation === "object"
        ? (s.citation as Record<string, unknown>)
        : undefined;
    const citation = rawCit
      ? {
          ...(rawCit.authors ? { authors: String(rawCit.authors) } : {}),
          ...(rawCit.journal ? { journal: String(rawCit.journal) } : {}),
          ...(rawCit.year !== undefined && rawCit.year !== null && rawCit.year !== ""
            ? { year: typeof rawCit.year === "number" ? rawCit.year : String(rawCit.year) }
            : {}),
          ...(rawCit.pmid ? { pmid: String(rawCit.pmid) } : {}),
          ...(rawCit.pmcid ? { pmcid: String(rawCit.pmcid) } : {}),
          ...(rawCit.doi ? { doi: String(rawCit.doi) } : {}),
          ...(rawCit.url ? { url: String(rawCit.url) } : {}),
        }
      : undefined;

    const glossary = Array.isArray(s.glossary)
      ? s.glossary
          .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === "object"))
          .map(g => ({
            term: String(g.term || ""),
            definition: String(g.definition || ""),
            ...(g.evidenceIds
              ? { evidenceIds: normalizeIdList(g.evidenceIds, "E") }
              : {}),
          }))
          .filter(g => g.term && g.definition)
      : undefined;

    const sections: PaperSectionSpec[] = Array.isArray(s.sections)
      ? s.sections
          .filter((sec): sec is Record<string, unknown> => Boolean(sec && typeof sec === "object"))
          .map((sec, idx) => {
            const highlights: PaperHighlightSpec[] | undefined = Array.isArray(sec.highlights)
              ? sec.highlights
                  .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === "object"))
                  .map(h => {
                    const clIdx = parseIndex(h.claimId, "C");
                    const role: PaperHighlightSpec["role"] =
                      h.role === "measured" ||
                      h.role === "cited" ||
                      h.role === "inference" ||
                      h.role === "caveat"
                        ? h.role
                        : undefined;
                    return {
                      quote: String(h.quote || ""),
                      ...(clIdx !== null ? { claimId: clIdx } : {}),
                      ...(role ? { role } : {}),
                      ...(h.note ? { note: String(h.note) } : {}),
                    };
                  })
                  .filter(h => h.quote.length > 0)
              : undefined;

            const marginNotes: PaperMarginNoteSpec[] | undefined = Array.isArray(sec.marginNotes)
              ? sec.marginNotes
                  .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === "object"))
                  .map(n => {
                    const noteKind: PaperNoteKind | undefined =
                      n.kind === "gloss" ||
                      n.kind === "caveat" ||
                      n.kind === "check" ||
                      n.kind === "context"
                        ? n.kind
                        : undefined;
                    return {
                      label: String(n.label || ""),
                      ...(noteKind ? { kind: noteKind } : {}),
                      body: String(n.body || ""),
                      ...(n.claimIds ? { claimIds: normalizeIdList(n.claimIds, "C") } : {}),
                      ...(n.evidenceIds
                        ? { evidenceIds: normalizeIdList(n.evidenceIds, "E") }
                        : {}),
                    };
                  })
                  .filter(n => n.label || n.body)
              : undefined;

            const rawTable =
              sec.table && typeof sec.table === "object"
                ? (sec.table as Record<string, unknown>)
                : undefined;
            const table =
              rawTable && Array.isArray(rawTable.columns) && Array.isArray(rawTable.rows)
                ? {
                    ...(rawTable.caption ? { caption: String(rawTable.caption) } : {}),
                    columns: rawTable.columns.map(String),
                    rows: rawTable.rows.map((r: unknown) =>
                      Array.isArray(r)
                        ? r.map(v =>
                            v === null ||
                            typeof v === "string" ||
                            typeof v === "number" ||
                            typeof v === "boolean"
                              ? v
                              : String(v ?? "")
                          )
                        : []
                    ),
                  }
                : undefined;

            const rawFig =
              sec.figure && typeof sec.figure === "object"
                ? (sec.figure as Record<string, unknown>)
                : undefined;
            const figure =
              rawFig && typeof rawFig.imageDataUrl === "string" && rawFig.imageDataUrl
                ? {
                    imageDataUrl: rawFig.imageDataUrl,
                    ...(rawFig.caption ? { caption: String(rawFig.caption) } : {}),
                  }
                : undefined;

            const role =
              sec.role === "abstract" ||
              sec.role === "background" ||
              sec.role === "methods" ||
              sec.role === "results" ||
              sec.role === "discussion" ||
              sec.role === "limitations"
                ? sec.role
                : undefined;

            return {
              id: sec.id ? String(sec.id) : `sec-${idx + 1}`,
              heading: String(sec.heading || ""),
              ...(role ? { role } : {}),
              body: String(sec.body || ""),
              ...(sec.excerpt ? { excerpt: String(sec.excerpt) } : {}),
              ...(highlights && highlights.length > 0 ? { highlights } : {}),
              ...(table ? { table } : {}),
              ...(figure ? { figure } : {}),
              ...(marginNotes && marginNotes.length > 0 ? { marginNotes } : {}),
              ...(sec.claimIds ? { claimIds: normalizeIdList(sec.claimIds, "C") } : {}),
              ...(sec.evidenceIds
                ? { evidenceIds: normalizeIdList(sec.evidenceIds, "E") }
                : {}),
            };
          })
      : [];

    const paperSpec: PaperViewSpec = {
      ...(citation && Object.keys(citation).length > 0 ? { citation } : {}),
      ...(s.takeaway ? { takeaway: String(s.takeaway) } : {}),
      ...(glossary && glossary.length > 0 ? { glossary } : {}),
      sections,
      ...(s.evidenceIds ? { evidenceIds: normalizeIdList(s.evidenceIds, "E") } : {}),
      ...(s.claimIds ? { claimIds: normalizeIdList(s.claimIds, "C") } : {}),
    };
    return paperSpec;
  }
  // chart
  const data = Array.isArray(s.data)
    ? s.data.map((d: Record<string, unknown>) => {
        const evIdx = parseIndex(d.evidenceId, "E");
        const clIdx = parseIndex(d.claimId, "C");
        return {
          label: String(d.label || ""),
          value: Number(d.value || 0),
          ...(d.group ? { group: String(d.group) } : {}),
          ...(evIdx !== null ? { evidenceId: evIdx } : {}),
          ...(clIdx !== null ? { claimId: clIdx } : {}),
        };
      })
    : undefined;
  return {
    chartType: (s.chartType as "bar" | "image") || (s.imageDataUrl ? "image" : "bar"),
    ...(s.xLabel ? { xLabel: String(s.xLabel) } : {}),
    ...(s.yLabel ? { yLabel: String(s.yLabel) } : {}),
    ...(s.evidenceIds ? { evidenceIds: normalizeIdList(s.evidenceIds, "E") } : {}),
    ...(s.claimIds ? { claimIds: normalizeIdList(s.claimIds, "C") } : {}),
    ...(data ? { data } : {}),
    ...(s.imageDataUrl ? { imageDataUrl: String(s.imageDataUrl) } : {}),
  };
}

export interface CharmDecMcpDeps {
  store: SqliteLedgerStore;
  mcp: MCPManager;
  bus: WorkspaceEventBus;
}

export const CHARMDEC_MCP_TOOL_LIST = [
  {
    name: "charmdec_list_workspaces",
    description:
      "List all CharmDec investigation workspaces with evidence/claim counts and count of open user notes/disputes.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "charmdec_create_workspace",
    description: "Create a new CharmDec investigation workspace.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        repairMode: { type: "string", enum: ["assisted", "strict"] },
      },
      required: ["name"],
    },
  },
  {
    name: "charmdec_get_workspace",
    description:
      "Inspect the full programmatic state of a workspace: Dafny-verified ledger summary, evidence inventory (including failed/empty gaps), active claims, published Canvas views, and open user annotations/disputes.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: {
          type: "string",
          description: "Workspace ID (omit to inspect the most recently updated workspace)",
        },
        includeSuperseded: { type: "boolean" },
      },
    },
  },
  {
    name: "charmdec_list_tools",
    description:
      "List connected biomedical/scientific MCP servers and tools with their declared epistemic toolClass (`observation`, `literature`, `compute`) and `effect`.",
    inputSchema: {
      type: "object",
      properties: {
        server: { type: "string", description: "Optional server name filter" },
      },
    },
  },
  {
    name: "charmdec_call_tool",
    description:
      "Execute a connected biomedical MCP tool and record the result directly in the workspace's verified Ledger as E1, E2, ... (with automatic error/empty detection and live UI broadcast).",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        toolName: {
          type: "string",
          description: "Qualified tool name like 'medik__get-everything' or 'pubmed__search'",
        },
        args: { type: "object" },
        derivedFrom: {
          type: "array",
          items: { type: "string" },
          description: "Optional upstream evidence labels like ['E1']",
        },
      },
      required: ["workspaceId", "toolName"],
    },
  },
  {
    name: "charmdec_inspect_evidence",
    description:
      "Inspect a stored evidence record (E1, E2, ...) by exact JSONPath or character slice, including derivation code and retract impact preview.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        evidenceId: { type: "string", description: "e.g. 'E1' or 0" },
        jsonpath: { type: "string", description: "Optional JSONPath like '$.results[0]'" },
        offset: { type: "number" },
        limit: { type: "number" },
      },
      required: ["workspaceId", "evidenceId"],
    },
  },
  {
    name: "charmdec_run_script",
    description:
      "Run a sandboxed TypeScript Epistemic Code-Mode script in QuickJS-WASM (`export async function run(ctx, params)`) with ctx.observe, ctx.declare, ctx.derive, ctx.derivePython, and ctx.claim. Updates the live UI automatically.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        sourceTs: { type: "string" },
        params: { type: "object" },
        saveAs: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
          },
        },
      },
      required: ["workspaceId", "sourceTs"],
    },
  },
  {
    name: "charmdec_submit_claims",
    description:
      "Submit or supersede structured claims anchored to workspace evidence (E#) and/or prior claims (C#). Mechanically verified by the Dafny-proven ledger core and broadcast live to the UI.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        claims: {
          type: "array",
          items: {
            type: "object",
            properties: {
              localId: { type: "string" },
              kind: { type: "string", enum: ["observed", "declared", "derived", "marked"] },
              statement: { type: "string" },
              evidenceId: { type: "string" },
              anchor: {
                type: "object",
                properties: {
                  type: { type: "string", enum: ["span", "jsonpath", "whole"] },
                  quote: { type: "string" },
                  path: { type: "string" },
                  expected: { type: "string" },
                },
                required: ["type"],
              },
              premises: {
                type: "array",
                items: { type: "string" },
                description:
                  "Conjunctive upstream premises (all required; shorthand for premiseGroups: [premises]).",
              },
              premiseGroups: {
                type: "array",
                items: { type: "array", items: { type: "string" } },
                description:
                  "Optional disjunctive normal form (DNF) support groups: [['C1'], ['C2']] means C1 ∨ C2; [['C1', 'C3'], ['C2', 'C3']] means (C1 ∨ C2) ∧ C3. Each group must be non-empty.",
              },
              reasoning: { type: "string" },
              sourceIds: { type: "array", items: { type: "string" } },
              supersedes: { type: "string" },
            },
            required: ["kind", "statement"],
          },
        },
      },
      required: ["workspaceId", "claims"],
    },
  },
  {
    name: "charmdec_publish_view",
    description:
      "Publish or update (via `slug`) a rich interactive visual view on the workspace Canvas: `table` (sortable evidence-linked rows), `matrix` (hypotheses × evidence dimensions with supports/refutes/mixed/gap), `brief` (structured synthesis + explicit coverage gaps), or `chart` (grounded bar chart or image). Broadcasts live to the user's browser!",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        slug: {
          type: "string",
          description: "Optional stable slug (e.g. 'drug-candidates') to update an existing view in place",
        },
        kind: { type: "string", enum: ["table", "matrix", "brief", "chart", "paper"] },
        title: { type: "string" },
        description: { type: "string" },
        spec: {
          type: "object",
          description:
            "View spec matching `kind`. Evidence/claim refs accept either ['E1','E2']/['C1'] or 0-based indices.",
        },
      },
      required: ["workspaceId", "kind", "title", "spec"],
    },
  },
  {
    name: "charmdec_assert_attack",
    description:
      "Assert a defeasible attack edge (`rebuts` a claim -> contested, or `undercuts` a claim / specific premiseGroup -> defeated with automatic grounded-extension reinstatement). Broadcasts live to the UI.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        attackerId: {
          type: "string",
          description: "Claim launching the attack (e.g. 'C2')",
        },
        targetClaimId: {
          type: "string",
          description: "Claim being attacked (e.g. 'C1')",
        },
        kind: {
          type: "string",
          enum: ["rebuts", "undercuts"],
          description: "'rebuts' contests the target claim; 'undercuts' defeats its inference (or a specific premiseGroup).",
        },
        targetGroupIdx: {
          type: "number",
          description: "Optional 0-based premiseGroup index on targetClaimId (for targeted undercuts; omit to target the whole claim).",
        },
        reasoning: {
          type: "string",
          description: "Concise scientific/clinical explanation of the conflict or undercutting condition.",
        },
      },
      required: ["workspaceId", "attackerId", "targetClaimId", "kind"],
    },
  },
  {
    name: "charmdec_retract",
    description:
      "Retract an evidence item (`E#`), claim (`C#`), or attack (`A#`), cascading Rule 5 and defeasible reinstatement across the verified ledger and updating the live UI.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        evidenceId: { type: "string" },
        claimId: { type: "string" },
        attackId: { type: "string" },
      },
      required: ["workspaceId"],
    },
  },
  {
    name: "charmdec_resolve_annotation",
    description:
      "Mark a user's note, question, or dispute annotation as addressed after responding to or acting on it.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        annotationId: { type: "string" },
        resolution: { type: "string" },
      },
      required: ["workspaceId", "annotationId"],
    },
  },
  {
    name: "charmdec_prepare_promotion",
    description:
      "Prepare a programmatic Eigenius promotion bundle from verified CharmDec claims and their backing evidence. Emits strict Eigon-JSON conforming to Eigenius's bootstrap `prov` and `reference` ontologies (ready for `eigenius_load`), plus a clean prose document ready for `eigenius_formalize_document`, plus a manifest mapping `E#`/`C#` to minted IRIs.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: {
          type: "string",
          description: "Workspace ID (omit to use the most recently updated workspace)",
        },
        claimIds: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of claims to promote (e.g. ['C1', 'C5', 'C7']). Omit to promote all certified non-disputed claims.",
        },
        includeInferred: {
          type: "boolean",
          description: "Include `inferred` claims in addition to `certified` (default: false)",
        },
        includeDisputed: {
          type: "boolean",
          description:
            "Include claims with an open `disputed` reviewer annotation (default: false)",
        },
        namespace: {
          type: "string",
          description: "Optional Eigenius IRI prefix (default: urn:eigenius:charmdec:<wsSlug>)",
        },
        docId: {
          type: "string",
          description: "Optional docId for `eigenius_formalize_document`",
        },
        ontologyMode: {
          type: "string",
          enum: ["reflection", "prov"],
          description:
            "Target Eigenius bootstrap ontology ('reflection' for ObservedResource/DeclaredResource, 'prov' for prov:Agent/Activity/Source). Default: 'reflection'.",
        },
      },
    },
  },
  {
    name: "charmdec_record_promotion",
    description:
      "Record Eigenius kernel commit/formalization provenance (`branch`, `layerId`, `resourceIri`, optional `verdict`/`taskId`) back onto CharmDec claims/evidence so they display an Eigenius badge live on the Evidence Graph and Side Inspector.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        branch: {
          type: "string",
          description: "Eigenius branch name (e.g. 'main' or 'doc-tmprss2')",
        },
        layerId: {
          type: "string",
          description: "Content-addressed Eigenius LayerId returned by eigenius_load / task",
        },
        entries: {
          type: "array",
          items: {
            type: "object",
            properties: {
              targetType: {
                type: "string",
                enum: ["evidence", "claim", "workspace"],
              },
              targetId: {
                type: "string",
                description: "'E1'/'C1', 0-based index string, or 'workspace'",
              },
              resourceIri: { type: "string" },
              verdict: {
                type: "string",
                description: "e.g. 'loaded', 'formalized', 'verified', 'cut'",
              },
              taskId: { type: "string" },
              notes: { type: "string" },
              proof: {
                type: "object",
                description:
                  "Optional structured Eigenius ReasoningSentence / JustificationTerm proof tree ({ proposition, propositionIri, queryClass, verdictIri, sentenceLayerId, tree, negativeControls?: [{ id, label, attemptedClaim, violation?, kernelRule?, kernelError, resourceIri?, rejected: true }] }).",
              },
            },
            required: ["targetType", "targetId", "resourceIri"],
          },
        },
      },
      required: ["workspaceId", "branch", "layerId", "entries"],
    },
  },
  {
    name: "charmdec_set_walkthrough",
    description:
      "Attach or update a Markdown walkthrough guide for an investigation workspace, displayed in the UI's toggleable Walkthrough pane. Supports relative in-app deep links (e.g. '#tab=canvas&view=summary&inspect=claim:C5', '#tab=proofs&pv=disputes&wi=1&wi_e=E3'), full share URLs, and inline [C#] claim badges. Pass an empty string to clear.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: {
          type: "string",
          description: "Target workspace ID (defaults to latest workspace if omitted).",
        },
        markdown: {
          type: "string",
          description: "Markdown walkthrough content (empty string clears the walkthrough).",
        },
      },
      required: ["markdown"],
    },
  },
] as const;

export function createCharmDecMcpServer(deps: CharmDecMcpDeps): Server {
  const { store, mcp, bus } = deps;

  const server = new Server(
    { name: "charmdec", version: "0.1.0" },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...CHARMDEC_MCP_TOOL_LIST],
  }));

  server.setRequestHandler(CallToolRequestSchema, async request => {
    const { name, arguments: rawArgs } = request.params;
    const args = (rawArgs || {}) as Record<string, unknown>;

    const ok = (payload: unknown) => ({
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    });
    const fail = (message: string) => ({
      isError: true,
      content: [{ type: "text", text: message }],
    });

    const resolveWorkspaceId = (): string | null => {
      if (typeof args.workspaceId === "string" && args.workspaceId.trim()) {
        return args.workspaceId.trim();
      }
      const list = store.listWorkspaces();
      return list.length > 0 ? list[0].id : null;
    };

    try {
      switch (name) {
        case "charmdec_list_workspaces": {
          const list = store.listWorkspaces().map(ws => {
            const snap = store.getWorkspaceSnapshot(ws.id);
            const openAnnotations =
              snap?.annotations.filter(a => a.status === "open").length ?? 0;
            return {
              ...ws,
              evidenceCount: snap?.evidence.length ?? 0,
              activeClaimCount: snap?.summary.totalActive ?? 0,
              viewCount: snap?.views.length ?? 0,
              openAnnotations,
            };
          });
          return ok({ workspaces: list });
        }

        case "charmdec_create_workspace": {
          const ws = store.createWorkspace(String(args.name || "Untitled"), {
            repairMode: (args.repairMode as RepairMode) || "assisted",
          });
          bus.emitChange(ws.id, "workspace_created");
          return ok({ workspace: ws });
        }

        case "charmdec_get_workspace": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("No workspaces exist yet.");
          const snap = store.getWorkspaceSnapshot(wsId);
          if (!snap) return fail(`Workspace not found: ${wsId}`);

          const includeSup = Boolean(args.includeSuperseded);
          const evidence = snap.evidence.map(e => ({
            label: e.label,
            id: e.id,
            toolName: e.meta.toolName,
            toolClass: e.toolClass,
            status: e.status,
            runtime: e.meta.runtime,
            derivedFrom: e.derivedFrom.map(d => `E${d + 1}`),
            contentLength: e.meta.prettyText.length,
            preview: e.meta.prettyText.slice(0, 240),
          }));
          const claims = snap.claims
            .filter(c => includeSup || c.status !== "superseded")
            .map(c => ({
              label: c.label,
              id: c.id,
              effectiveKind: c.effectiveKind,
              claimedKind: c.claimedKind,
              status: c.status,
              statement: c.meta.statement,
              evidence:
                c.evidenceId.tag === "present" ? `E${c.evidenceId.id + 1}` : null,
              premises: c.premises.map(p => `C${p + 1}`),
              ...(c.premiseGroups.length > 0
                ? {
                    premiseGroups: c.premiseGroups.map(g =>
                      g.map(p => `C${p + 1}`)
                    ),
                  }
                : {}),
              anchorVerified: c.anchorVerified,
              anchorReason: c.meta.witness?.reason,
              sourceIds: c.meta.sourceIds,
            }));

          const failedOrEmptyEvidence = evidence.filter(
            e => e.status === "error" || e.status === "empty" || e.status === "retracted"
          );
          const openAnnotations = snap.annotations.filter(a => a.status === "open");

          const attacks = snap.attacks.map(a => ({
            label: a.label,
            id: a.id,
            attacker: a.attackerLabel,
            target: a.targetLabel,
            targetGroupIdx: a.targetGroupIdx.tag === "present" ? a.targetGroupIdx.id : null,
            kind: a.kind,
            active: a.active,
            retracted: a.retracted,
            reasoning: a.meta.reasoning,
          }));

          return ok({
            workspace: snap.workspace,
            summary: snap.summary,
            evidence,
            failedOrEmptyEvidence,
            claims,
            attacks,
            views: snap.views.map(v => ({
              id: v.id,
              slug: v.slug,
              kind: v.kind,
              title: v.title,
              updatedAt: v.updatedAt,
            })),
            openAnnotations,
            allAnnotationsCount: snap.annotations.length,
            promotions: snap.promotions,
          });
        }

        case "charmdec_list_tools": {
          const filter = typeof args.server === "string" ? args.server.trim() : "";
          const servers = mcp
            .getStatus()
            .filter(s => !filter || s.name === filter);
          const tools = mcp
            .getTools()
            .filter(t => !filter || t.name.startsWith(`${filter}__`))
            .map(t => ({
              name: t.name,
              description: t.description,
              ...mcp.getToolMetadata(t.name),
            }));
          return ok({ servers, tools });
        }

        case "charmdec_call_tool": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const toolName = String(args.toolName || "");
          const toolArgs = (args.args as Record<string, unknown>) || {};
          const derivedFrom = normalizeIdList(args.derivedFrom, "E") || [];

          const settings = store.loadSettings();
          const sepIdx = toolName.indexOf("__");
          const serverName = sepIdx === -1 ? "" : toolName.slice(0, sepIdx);
          if (
            settings.blockedTools.includes(toolName) ||
            (serverName && settings.blockedServers.includes(serverName))
          ) {
            return fail(`Tool "${toolName}" is blocked in settings.`);
          }

          const meta = mcp.getToolMetadata(toolName);
          const res = await mcp.callTool(toolName, toolArgs);
          const status: EvidenceStatus = res.isError
            ? "error"
            : res.isEmpty || isEmptyToolOutput(res.text)
              ? "empty"
              : "valid";

          const rec = store.recordEvidence(wsId, {
            toolClass: meta.toolClass,
            status,
            derivedFrom,
            toolName,
            args: toolArgs,
            contentText: res.text,
            runtime: "mcp",
            artifacts: res.artifacts,
          });
          bus.emitChange(wsId, `evidence_recorded:E${rec.evidenceId + 1}`);

          return ok({
            evidenceId: rec.evidenceId,
            label: `E${rec.evidenceId + 1}`,
            toolName,
            toolClass: meta.toolClass,
            status,
            contentLength: rec.meta.prettyText.length,
            preview: rec.meta.prettyText.slice(0, 2000),
          });
        }

        case "charmdec_inspect_evidence": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const evIdx = parseIndex(args.evidenceId, "E");
          if (evIdx === null) return fail(`Invalid evidenceId: ${String(args.evidenceId)}`);
          const meta = store.getEvidenceMeta(wsId, evIdx);
          const ledger = store.getLedger(wsId);
          if (!meta || evIdx >= ledger.evidence.length) {
            return fail(`Evidence E${evIdx + 1} not found`);
          }
          const evRec = ledger.evidence[evIdx];

          let jsonpathValue: unknown = undefined;
          let jsonpathFound: boolean | undefined = undefined;
          if (typeof args.jsonpath === "string" && args.jsonpath.trim()) {
            const segs = parseJsonPath(args.jsonpath);
            if (!segs) return fail(`Invalid jsonpath: ${args.jsonpath}`);
            const parsed = JSON.parse(meta.contentText);
            const resolved = resolveJsonPath(parsed, segs);
            jsonpathFound = resolved.found;
            jsonpathValue = resolved.value;
          }

          const offset = Math.max(0, Number(args.offset || 0));
          const limit = Math.min(20_000, Math.max(100, Number(args.limit || 4000)));
          const slice = meta.prettyText.slice(offset, offset + limit);

          return ok({
            label: `E${evIdx + 1}`,
            id: evIdx,
            toolName: meta.toolName,
            toolClass: evRec.toolClass,
            status: evRec.status,
            runtime: meta.runtime,
            derivedFrom: evRec.derivedFrom.map(d => `E${d + 1}`),
            contentHash: meta.contentHash,
            codeText: meta.codeText,
            retractImpactClaims: previewRetractEvidenceImpact(ledger, evIdx).map(
              id => `C${id + 1}`
            ),
            ...(jsonpathFound !== undefined
              ? { jsonpathFound, jsonpathValue }
              : {
                  offset,
                  totalLength: meta.prettyText.length,
                  slice,
                }),
          });
        }

        case "charmdec_run_script": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const sourceTs = String(args.sourceTs || "");
          const params = (args.params as Record<string, unknown>) || {};
          const saveAs = args.saveAs as
            | { name?: string; description?: string }
            | undefined;

          const execRes = await executeEpistemicScript(store, mcp, {
            workspaceId: wsId,
            sourceTs,
            params,
          });

          let scriptId: string | undefined;
          if (saveAs?.name) {
            const saved = store.saveScript({
              workspaceId: wsId,
              name: saveAs.name,
              description: saveAs.description || "",
              params: Object.keys(params).map(k => ({
                name: k,
                description: k,
                defaultValue: serializeScriptParamDefault(params[k]),
              })),
              sourceTs,
            });
            scriptId = saved.id;
          }

          const run = store.recordScriptRun({
            workspaceId: wsId,
            scriptId,
            sourceTs,
            params,
            status: execRes.status,
            outputJson:
              execRes.output !== undefined
                ? JSON.stringify(execRes.output)
                : undefined,
            error: execRes.error,
            evidenceIds: execRes.evidenceIds,
            claimIds: execRes.claimIds,
            durationMs: execRes.durationMs,
          });
          bus.emitChange(wsId, `script_run:${run.id}`);

          return ok({
            runId: run.id,
            status: execRes.status,
            evidenceCreated: execRes.evidenceIds.map(id => `E${id + 1}`),
            claimsCreated: execRes.claimIds.map(id => `C${id + 1}`),
            output: execRes.output,
            error: execRes.error,
            durationMs: execRes.durationMs,
          });
        }

        case "charmdec_submit_claims": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const rawClaims = Array.isArray(args.claims)
            ? (args.claims as Array<Record<string, unknown>>)
            : [];

          const ws = store.getWorkspace(wsId);
          const hasSupersede = rawClaims.some(
            item =>
              item.supersedes !== undefined &&
              item.supersedes !== null &&
              String(item.supersedes).trim() !== ""
          );
          if (hasSupersede && ws && (ws.repairMode === "strict" || ws.maxRepairRounds <= 0)) {
            return fail(
              "Superseding claim repairs are forbidden in Strict Audit mode (maxRepairRounds = 0)."
            );
          }

          if (hasSupersede) {
            const currentLedger = store.getLedger(wsId);
            const supersededInBatch = new Set<number>();
            for (const item of rawClaims) {
              if (
                item.supersedes === undefined ||
                item.supersedes === null ||
                String(item.supersedes).trim() === ""
              ) {
                continue;
              }
              const oldIdx = parseIndex(item.supersedes, "C");
              if (oldIdx === null || oldIdx < 0 || oldIdx >= currentLedger.claims.length) {
                return fail(
                  `Cannot supersede non-existent claim: ${String(item.supersedes)}`
                );
              }
              const existing = currentLedger.claims[oldIdx];
              if (existing.supersededBy.tag === "present") {
                const replacementLabel = `C${existing.supersededBy.id + 1}`;
                return fail(
                  `Claim C${oldIdx + 1} was already superseded by ${replacementLabel}; supersede ${replacementLabel} instead.`
                );
              }
              if (supersededInBatch.has(oldIdx)) {
                return fail(
                  `Claim C${oldIdx + 1} cannot be superseded more than once in the same batch.`
                );
              }
              supersededInBatch.add(oldIdx);
            }
          }

          const localMap = new Map<string, number>();
          const submitted: Array<Record<string, unknown>> = [];

          for (const item of rawClaims) {
            const evIdx = parseIndex(item.evidenceId, "E");
            const evOpt: OptId =
              evIdx !== null ? { tag: "present", id: evIdx } : { tag: "absent" };

            let anchorVerified = false;
            let witness = undefined;
            let matchedText = "";

            if (evOpt.tag === "present") {
              const evMeta = store.getEvidenceMeta(wsId, evOpt.id);
              if (evMeta) {
                const anchorSpec = (item.anchor as AnchorSpec) || { type: "whole" };
                witness = verifyAnchor(
                  evMeta.contentText,
                  evMeta.prettyText,
                  anchorSpec
                );
                anchorVerified = witness.verified;
                matchedText = witness.matchedText || "";
              }
            }

            const resolvePremiseRef = (p: unknown): number => {
              if (typeof p === "string" && localMap.has(p)) {
                return localMap.get(p)!;
              }
              const idx = parseIndex(p, "C");
              return idx !== null ? idx : -1;
            };

            let premiseGroups: number[][] | undefined;
            if (Array.isArray(item.premiseGroups)) {
              premiseGroups = (item.premiseGroups as unknown[]).map(grp =>
                Array.isArray(grp) ? grp.map(resolvePremiseRef) : []
              );
            }
            const premises: number[] = Array.isArray(item.premises)
              ? (item.premises as unknown[]).map(resolvePremiseRef)
              : [];

            const sourceIds = Array.isArray(item.sourceIds)
              ? item.sourceIds.map(String)
              : undefined;
            const locatorOk = hasSourceLocator(
              sourceIds,
              matchedText,
              String(item.statement || "")
            );
            const oldIdx = parseIndex(item.supersedes, "C");

            const saved =
              oldIdx !== null
                ? store.supersedeClaim(wsId, {
                    oldClaimId: oldIdx,
                    claimedKind: item.kind as ClaimKind,
                    evidenceId: evOpt,
                    anchorVerified,
                    hasLocator: locatorOk,
                    premises,
                    ...(premiseGroups !== undefined ? { premiseGroups } : {}),
                    statement: String(item.statement || ""),
                    reasoning: item.reasoning ? String(item.reasoning) : undefined,
                    anchor: item.anchor as AnchorSpec | undefined,
                    witness,
                    sourceIds,
                  })
                : store.assertClaim(wsId, {
                    claimedKind: item.kind as ClaimKind,
                    evidenceId: evOpt,
                    anchorVerified,
                    hasLocator: locatorOk,
                    premises,
                    ...(premiseGroups !== undefined ? { premiseGroups } : {}),
                    statement: String(item.statement || ""),
                    reasoning: item.reasoning ? String(item.reasoning) : undefined,
                    anchor: item.anchor as AnchorSpec | undefined,
                    witness,
                    sourceIds,
                  });

            if (typeof item.localId === "string" && item.localId) {
              localMap.set(item.localId, saved.claimId);
            }
            const rec = saved.ledger.claims[saved.claimId];
            submitted.push({
              label: `C${saved.claimId + 1}`,
              claimId: saved.claimId,
              claimedKind: rec.claimedKind,
              effectiveKind: rec.effectiveKind,
              status: rec.status,
              anchorReason: witness && !witness.verified ? witness.reason : undefined,
            });
          }

          bus.emitChange(wsId, "claims_submitted");
          const summary = summarizeLedger(store.getLedger(wsId).claims);
          return ok({ claims: submitted, summary });
        }

        case "charmdec_publish_view": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const kind = args.kind as CanvasViewKind;
          const title = String(args.title || "Untitled View");
          const description = args.description ? String(args.description) : undefined;
          const slug = args.slug ? String(args.slug) : undefined;
          const spec = normalizeViewSpec(kind, args.spec);

          const view = store.publishView({
            workspaceId: wsId,
            slug,
            kind,
            title,
            description,
            spec,
          });
          bus.emitChange(wsId, `view_published:${view.id}`);
          return ok({ view });
        }

        case "charmdec_assert_attack": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const attackerId = parseIndex(args.attackerId, "C");
          const targetClaimId = parseIndex(args.targetClaimId, "C");
          const kind = args.kind as "rebuts" | "undercuts";
          if (attackerId === null || targetClaimId === null || attackerId === targetClaimId) {
            return fail("Provide distinct attackerId and targetClaimId (e.g. 'C2', 'C1').");
          }
          if (kind !== "rebuts" && kind !== "undercuts") {
            return fail("kind must be 'rebuts' or 'undercuts'.");
          }
          const targetGroupIdx =
            typeof args.targetGroupIdx === "number" && Number.isInteger(args.targetGroupIdx)
              ? args.targetGroupIdx
              : null;
          const saved = store.assertAttack(wsId, {
            attackerId,
            targetClaimId,
            targetGroupIdx,
            kind,
            reasoning: args.reasoning ? String(args.reasoning) : undefined,
          });
          bus.emitChange(wsId, `attack_asserted:A${saved.attackId + 1}`);
          const targetRec = saved.ledger.claims[targetClaimId];
          return ok({
            attack: {
              label: `A${saved.attackId + 1}`,
              attackId: saved.attackId,
              attacker: `C${attackerId + 1}`,
              target: `C${targetClaimId + 1}`,
              targetGroupIdx,
              kind,
            },
            targetStatus: targetRec?.status,
            summary: summarizeLedger(saved.ledger.claims),
          });
        }

        case "charmdec_retract": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const evIdx = parseIndex(args.evidenceId, "E");
          const clIdx = parseIndex(args.claimId, "C");
          const atkIdx = parseIndex(args.attackId, "A");
          if (evIdx === null && clIdx === null && atkIdx === null) {
            return fail("Provide evidenceId ('E1'), claimId ('C1'), or attackId ('A1').");
          }
          if (evIdx !== null) store.retractEvidence(wsId, evIdx);
          if (clIdx !== null) store.retractClaim(wsId, clIdx);
          if (atkIdx !== null) store.retractAttack(wsId, atkIdx);
          bus.emitChange(wsId, "retracted");
          return ok({ summary: summarizeLedger(store.getLedger(wsId).claims) });
        }

        case "charmdec_resolve_annotation": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const ann = store.resolveAnnotation(
            wsId,
            String(args.annotationId || ""),
            args.resolution ? String(args.resolution) : undefined
          );
          if (!ann) return fail("Annotation not found.");
          bus.emitChange(wsId, `annotation_resolved:${ann.id}`);
          return ok({ annotation: ann });
        }

        case "charmdec_prepare_promotion": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const snap = store.getWorkspaceSnapshot(wsId);
          if (!snap) return fail(`Workspace ${wsId} not found.`);

          const claimIds = args.claimIds
            ? normalizeIdList(args.claimIds, "C")
            : undefined;
          const bundle = buildEigeniusPromotionBundle(snap, {
            claimIds,
            includeInferred: Boolean(args.includeInferred),
            includeDisputed: Boolean(args.includeDisputed),
            namespace:
              typeof args.namespace === "string" && args.namespace.trim()
                ? args.namespace.trim()
                : undefined,
            docId:
              typeof args.docId === "string" && args.docId.trim()
                ? args.docId.trim()
                : undefined,
            ontologyMode:
              args.ontologyMode === "prov" || args.ontologyMode === "reflection"
                ? args.ontologyMode
                : undefined,
          });
          return ok(bundle);
        }

        case "charmdec_record_promotion": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          const branch = String(args.branch || "main").trim() || "main";
          const layerId = String(args.layerId || "").trim();
          const entries = Array.isArray(args.entries)
            ? (args.entries as Array<Record<string, unknown>>)
            : [];
          if (!layerId || entries.length === 0) {
            return fail("layerId and non-empty entries array are required.");
          }

          const ledger = store.getLedger(wsId);
          const validatedEntries: Array<{
            targetType: PromotionTargetType;
            targetId: string;
            resourceIri: string;
            taskId?: string;
            verdict?: string;
            notes?: string;
            proof?: import("../types.js").EigeniusProofSpec;
          }> = [];

          for (const entry of entries) {
            const targetType = String(entry.targetType || "claim") as PromotionTargetType;
            const resourceIri = String(entry.resourceIri || "").trim();
            if (!resourceIri) {
              return fail("Each promotion entry requires a non-empty resourceIri.");
            }

            let normalizedTargetId = String(entry.targetId ?? "").trim();
            if (targetType === "claim") {
              const idx = parseIndex(normalizedTargetId, "C");
              if (idx === null || idx < 0 || idx >= ledger.claims.length) {
                return fail(`Promotion target claim does not exist: ${normalizedTargetId}`);
              }
              normalizedTargetId = String(idx);
            } else if (targetType === "evidence") {
              const idx = parseIndex(normalizedTargetId, "E");
              if (idx === null || idx < 0 || idx >= ledger.evidence.length) {
                return fail(`Promotion target evidence does not exist: ${normalizedTargetId}`);
              }
              normalizedTargetId = String(idx);
            } else if (targetType === "workspace") {
              normalizedTargetId = normalizedTargetId || "workspace";
            } else {
              return fail(`Invalid promotion targetType: ${String(entry.targetType)}`);
            }

            let normalizedProof: import("../types.js").EigeniusProofSpec | undefined;
            if (entry.proof && typeof entry.proof === "object") {
              const rawProof = entry.proof as Record<string, unknown>;
              if (rawProof.negativeControls !== undefined) {
                if (!Array.isArray(rawProof.negativeControls)) {
                  return fail("proof.negativeControls must be an array when provided.");
                }
                const sanitizedControls: import("../types.js").EigeniusNegativeControl[] = [];
                for (let ncIdx = 0; ncIdx < rawProof.negativeControls.length; ncIdx++) {
                  const rawNc = rawProof.negativeControls[ncIdx] as Record<string, unknown> | null;
                  if (!rawNc || typeof rawNc !== "object") {
                    return fail(`proof.negativeControls[${ncIdx}] must be an object.`);
                  }
                  if (rawNc.rejected !== true) {
                    return fail(
                      `proof.negativeControls[${ncIdx}] must have rejected: true (only kernel-rejected counterexamples may be recorded as guardrails).`
                    );
                  }
                  const label = String(rawNc.label ?? "").trim();
                  const attemptedClaim = String(rawNc.attemptedClaim ?? "").trim();
                  const kernelError = String(rawNc.kernelError ?? "").trim();
                  if (!label || !attemptedClaim || !kernelError) {
                    return fail(
                      `proof.negativeControls[${ncIdx}] requires non-empty label, attemptedClaim, and kernelError.`
                    );
                  }
                  sanitizedControls.push({
                    id: String(rawNc.id ?? "").trim() || `NEG${ncIdx + 1}`,
                    label,
                    attemptedClaim,
                    violation: rawNc.violation ? String(rawNc.violation).trim() : undefined,
                    expected: rawNc.expected ? String(rawNc.expected).trim() : undefined,
                    supplied: rawNc.supplied ? String(rawNc.supplied).trim() : undefined,
                    significance: rawNc.significance
                      ? String(rawNc.significance).trim()
                      : undefined,
                    kernelRule: rawNc.kernelRule ? String(rawNc.kernelRule).trim() : undefined,
                    kernelError,
                    resourceIri: rawNc.resourceIri ? String(rawNc.resourceIri).trim() : undefined,
                    rejected: true,
                  });
                }
                normalizedProof = {
                  ...(rawProof as unknown as import("../types.js").EigeniusProofSpec),
                  negativeControls: sanitizedControls,
                };
              } else {
                normalizedProof = rawProof as unknown as import("../types.js").EigeniusProofSpec;
              }
            }

            validatedEntries.push({
              targetType,
              targetId: normalizedTargetId,
              resourceIri,
              taskId: entry.taskId ? String(entry.taskId) : undefined,
              verdict: entry.verdict ? String(entry.verdict) : undefined,
              notes: entry.notes ? String(entry.notes) : undefined,
              proof: normalizedProof,
            });
          }

          const recorded = validatedEntries.map(entry =>
            store.recordPromotion(wsId, {
              targetType: entry.targetType,
              targetId: entry.targetId,
              branch,
              layerId,
              resourceIri: entry.resourceIri,
              taskId: entry.taskId,
              verdict: entry.verdict,
              notes: entry.notes,
              proof: entry.proof,
            })
          );

          bus.emitChange(wsId, `eigenius_promoted:${layerId.slice(0, 12)}`);
          return ok({ recordedCount: recorded.length, promotions: recorded });
        }

        case "charmdec_set_walkthrough": {
          const wsId = resolveWorkspaceId();
          if (!wsId) return fail("Workspace ID is required.");
          if (typeof args.markdown !== "string") {
            return fail("markdown must be a string.");
          }
          const updated = store.setWalkthrough(wsId, args.markdown);
          if (!updated) return fail(`Workspace not found: ${wsId}`);
          bus.emitChange(wsId, "walkthrough_updated");
          return ok({
            workspaceId: updated.id,
            hasWalkthrough: Boolean(updated.walkthrough),
            length: updated.walkthrough?.length ?? 0,
            updatedAt: updated.updatedAt,
          });
        }

        default:
          return fail(`Unknown CharmDec MCP tool: ${name}`);
      }
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  });

  return server;
}
