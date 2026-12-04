import type {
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
  meta: ClaimMeta;
}

export type RepairMode = "assisted" | "strict";

export interface Workspace {
  id: string;
  name: string;
  repairMode: RepairMode;
  maxRepairRounds: number;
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

export interface WorkspaceSnapshot {
  workspace: Workspace;
  ledger: Ledger;
  summary: LedgerSummary;
  evidence: HydratedEvidence[];
  claims: HydratedClaim[];
  messages: ChatMessageRecord[];
  scripts: ScriptRecord[];
  scriptRuns: ScriptRunRecord[];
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
  blockedServers: string[];
  blockedTools: string[];
  requireScriptApproval: boolean;
  envStatus?: {
    googleCloudProject: string;
    googleCloudLocation: string;
    awsRegion: string;
    hasAnthropicKey: boolean;
    hasOpenaiKey: boolean;
    hasGeminiKey: boolean;
  };
}

export interface McpServerStatus {
  name: string;
  connected: boolean;
  toolClass: ToolClass;
  effect: "read" | "write";
  toolCount: number;
  error?: string;
}

export type WorkbenchTab = "claims" | "dag" | "evidence" | "scripts";
