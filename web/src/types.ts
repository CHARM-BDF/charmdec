import type {
  AttackKind,
  AttackRecord,
  ClaimKind,
  ClaimRecord,
  ClaimStatus,
  EvidenceRecord,
  EvidenceStatus,
  Ledger,
  LedgerSummary,
  OptId,
  ToolClass,
} from "../../core/src/ledger.ts";

export type {
  AttackKind,
  AttackRecord,
  ClaimKind,
  ClaimRecord,
  ClaimStatus,
  EvidenceRecord,
  EvidenceStatus,
  Ledger,
  LedgerSummary,
  OptId,
  ToolClass,
};

export type AnchorSpec =
  | { type: "span"; quote: string }
  | { type: "jsonpath"; path: string; expected?: string }
  | { type: "whole" };

export interface AnchorWitness {
  verified: boolean;
  reason?: string;
  startOffset?: number;
  endOffset?: number;
  resolvedPath?: string;
  matchedText?: string;
}

export interface ArtifactRecord {
  id: string;
  type: string;
  title: string;
  content: string;
  language?: string;
}

export interface EvidenceMeta {
  evidenceId: number;
  toolName: string;
  args: Record<string, unknown>;
  contentText: string;
  prettyText: string;
  contentHash: string;
  isJson: boolean;
  codeText?: string;
  runtime?: "mcp" | "quickjs" | "python-docker";
  artifacts?: ArtifactRecord[];
  createdAt: string;
}

export interface ClaimMeta {
  claimId: number;
  statement: string;
  reasoning?: string;
  anchor?: AnchorSpec;
  witness?: AnchorWitness;
  sourceIds?: string[];
  turnId?: string;
  createdAt: string;
}

export interface HydratedEvidence extends EvidenceRecord {
  label: string;
  meta: EvidenceMeta;
}

export interface HydratedClaim extends ClaimRecord {
  label: string;
  /** Flattened unique union of all claim IDs across `premiseGroups`. */
  premises: number[];
  meta: ClaimMeta;
}

export interface AttackMeta {
  attackId: number;
  reasoning?: string;
  createdAt: string;
}

export interface HydratedAttack extends AttackRecord {
  label: string;
  attackerLabel: string;
  targetLabel: string;
  active: boolean;
  meta: AttackMeta;
}

export type RepairMode = "assisted" | "strict";

export interface Workspace {
  id: string;
  name: string;
  repairMode: RepairMode;
  maxRepairRounds: number;
  walkthrough?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageToolCallRecord {
  id: string;
  name: string;
  args: Record<string, unknown>;
  result?: string;
  evidenceId?: number;
  isError?: boolean;
  durationMs?: number;
}

export interface ChatMessageRecord {
  id: string;
  workspaceId: string;
  turnId: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: MessageToolCallRecord[];
  claimIds?: number[];
  scriptRunId?: string;
  createdAt: string;
}

export interface ScriptParamSpec {
  name: string;
  description: string;
  defaultValue?: string;
}

export interface ScriptRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  params: ScriptParamSpec[];
  sourceTs: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptRunRecord {
  id: string;
  workspaceId: string;
  scriptId?: string;
  sourceTs: string;
  params: Record<string, unknown>;
  status: "success" | "error";
  outputJson?: string;
  error?: string;
  evidenceIds: number[];
  claimIds: number[];
  durationMs: number;
  createdAt: string;
}

export type CanvasViewKind = "table" | "matrix" | "brief" | "chart" | "paper";

export interface TableViewSpec {
  columns: Array<{ key: string; label: string; numeric?: boolean }>;
  rows: Array<{
    id?: string;
    cells: Record<string, string | number | boolean | null>;
    evidenceIds?: number[];
    claimIds?: number[];
    note?: string;
  }>;
}

export interface MatrixCellSpec {
  polarity: "supports" | "refutes" | "mixed" | "gap";
  summary: string;
  evidenceIds?: number[];
  claimIds?: number[];
}

export interface MatrixViewSpec {
  columns: string[];
  rows: Array<{
    label: string;
    subtitle?: string;
    cells: Record<string, MatrixCellSpec>;
  }>;
}

export interface BriefViewSpec {
  sections: Array<{
    heading: string;
    body: string;
    claimIds?: number[];
    evidenceIds?: number[];
  }>;
  gaps?: Array<{
    title: string;
    detail: string;
    evidenceId?: number;
  }>;
}

export interface ChartViewSpec {
  chartType: "bar" | "image";
  xLabel?: string;
  yLabel?: string;
  evidenceIds?: number[];
  claimIds?: number[];
  data?: Array<{
    label: string;
    value: number;
    group?: string;
    evidenceId?: number;
    claimId?: number;
  }>;
  imageDataUrl?: string;
}

export type PaperNoteKind = "gloss" | "caveat" | "check" | "context";

export interface PaperMarginNoteSpec {
  label: string;
  kind?: PaperNoteKind;
  body: string;
  claimIds?: number[];
  evidenceIds?: number[];
}

export interface PaperHighlightSpec {
  quote: string;
  claimId?: number;
  role?: "measured" | "cited" | "inference" | "caveat";
  note?: string;
}

export interface PaperInlineTableSpec {
  caption?: string;
  columns: string[];
  rows: Array<Array<string | number | boolean | null>>;
}

export interface PaperSectionSpec {
  id?: string;
  heading: string;
  role?: "abstract" | "background" | "methods" | "results" | "discussion" | "limitations";
  body: string;
  excerpt?: string;
  highlights?: PaperHighlightSpec[];
  table?: PaperInlineTableSpec;
  figure?: {
    imageDataUrl: string;
    caption?: string;
  };
  marginNotes?: PaperMarginNoteSpec[];
  claimIds?: number[];
  evidenceIds?: number[];
}

export interface PaperViewSpec {
  citation?: {
    authors?: string;
    journal?: string;
    year?: string | number;
    pmid?: string;
    pmcid?: string;
    doi?: string;
    url?: string;
  };
  takeaway?: string;
  glossary?: Array<{
    term: string;
    definition: string;
    evidenceIds?: number[];
  }>;
  sections: PaperSectionSpec[];
  evidenceIds?: number[];
  claimIds?: number[];
}

export type CanvasViewSpec =
  | TableViewSpec
  | MatrixViewSpec
  | BriefViewSpec
  | ChartViewSpec
  | PaperViewSpec;

export interface CanvasViewRecord {
  id: string;
  workspaceId: string;
  slug?: string;
  kind: CanvasViewKind;
  title: string;
  description?: string;
  spec: CanvasViewSpec;
  createdAt: string;
  updatedAt: string;
}

export type AnnotationTargetType = "evidence" | "claim" | "view" | "workspace";
export type AnnotationStance = "approved" | "disputed" | "note";

export interface UserAnnotationRecord {
  id: string;
  workspaceId: string;
  targetType: AnnotationTargetType;
  targetId: string;
  stance: AnnotationStance;
  body: string;
  status: "open" | "addressed";
  resolution?: string;
  createdAt: string;
  updatedAt: string;
}

export type PromotionTargetType = "evidence" | "claim" | "workspace";

export type JustificationNode =
  | {
      kind: "and" | "or";
      operatorLabel?: string;
      children: JustificationNode[];
    }
  | {
      kind: "claim";
      claimId?: number;
      label: string;
      resourceIri?: string;
      epistemic?: "declared" | "observed" | "derived" | "verified" | "inferred";
    }
  | {
      kind: "rule";
      id: string;
      label: string;
      formula?: string;
      description?: string;
      resourceIri?: string;
    };

export interface EigeniusNegativeControl {
  id: string;
  label: string;
  attemptedClaim: string;
  violation?: string;
  /** Human-readable expected predicate required by the rule */
  expected?: string;
  /** Human-readable predicate supplied by the mismatched evidence */
  supplied?: string;
  /** One-sentence explanation of why blocking this leap matters scientifically/clinically */
  significance?: string;
  kernelRule?: string;
  kernelError: string;
  resourceIri?: string;
  rejected: true;
}

export interface EigeniusProofSpec {
  proposition?: string;
  propositionIri?: string;
  queryClass?: string;
  verdictIri?: string;
  sentenceLayerId?: string;
  tree: JustificationNode;
  negativeControls?: EigeniusNegativeControl[];
}

export interface EigeniusPromotionRecord {
  id: string;
  workspaceId: string;
  targetType: PromotionTargetType;
  targetId: string;
  branch: string;
  layerId: string;
  resourceIri: string;
  taskId?: string;
  verdict?: string;
  notes?: string;
  proof?: EigeniusProofSpec;
  createdAt: string;
}

export interface WorkspaceSnapshot {
  workspace: Workspace;
  ledger: Ledger;
  summary: LedgerSummary;
  evidence: HydratedEvidence[];
  claims: HydratedClaim[];
  attacks: HydratedAttack[];
  messages: ChatMessageRecord[];
  scripts: ScriptRecord[];
  scriptRuns: ScriptRunRecord[];
  views: CanvasViewRecord[];
  annotations: UserAnnotationRecord[];
  promotions: EigeniusPromotionRecord[];
}

export type ProviderName =
  | "anthropic"
  | "bedrock"
  | "openai"
  | "gemini"
  | "vertex"
  | "ollama";

export interface Settings {
  provider: ProviderName;
  model: string;
  theme: "light" | "dark" | "system";
  apiKeys: Partial<Record<ProviderName, string>>;
  googleCloudProject?: string;
  googleCloudLocation?: string;
  eigeniusMcpUrl?: string;
  eigeniusMcpToken?: string;
  blockedServers: string[];
  blockedTools: string[];
  requireScriptApproval: boolean;
  envStatus?: {
    googleCloudProject: string;
    googleCloudLocation: string;
    awsRegion: string;
    eigeniusMcpUrl?: string;
    hasEigeniusToken?: boolean;
    hasAnthropicKey: boolean;
    hasOpenaiKey: boolean;
    hasGeminiKey: boolean;
  };
}

export interface EigeniusRuleParamOption {
  iri: string;
  label: string;
  description?: string;
}

export interface EigeniusRuleParam {
  name: string;
  domainIri: string;
  domainLabel: string;
  baselineArgIri: string;
  options: EigeniusRuleParamOption[];
}

export interface EigeniusRuleProbeSchema {
  probeable: boolean;
  reason?: string;
  promotionId: string;
  branch: string;
  ruleIri?: string;
  ruleLabel?: string;
  formula?: string;
  conclusionPredicate?: string;
  params: EigeniusRuleParam[];
  premises: Array<{ index: number; formula: string }>;
}

export interface EigeniusPremiseCheck {
  index: number;
  expected: string;
  matched: boolean;
  witnessIri?: string;
  supplied?: string;
}

export interface EigeniusRuleProbeResult {
  verdict: "holds" | "blocked";
  attemptedClaim: string;
  ruleIri: string;
  ruleLabel: string;
  branch: string;
  args: Record<string, string>;
  premiseChecks: EigeniusPremiseCheck[];
  kernelRule?: string;
  kernelError?: string;
  expected?: string;
  supplied?: string;
  suggestedGuardrail?: EigeniusNegativeControl;
}

export interface McpServerStatus {
  name: string;
  connected: boolean;
  toolClass: ToolClass;
  effect: "read" | "write";
  toolCount: number;
  error?: string;
}

export type WorkbenchTab =
  | "graph"
  | "proofs"
  | "canvas"
  | "eigenius"
  | "claims"
  | "evidence"
  | "scripts";

export type InspectorTarget =
  | { kind: "claim"; id: number }
  | { kind: "inference"; claimId: number }
  | {
      kind: "evidence";
      id: number;
      span?: { startOffset: number; endOffset: number } | null;
    }
  | { kind: "view"; id: string }
  | { kind: "eigenius"; layerId: string };
