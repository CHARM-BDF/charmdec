import express from "express";
import cors from "cors";
import {
  previewRetractClaimImpact,
  previewRetractEvidenceImpact,
} from "../../core/src/ops.js";
import type { SqliteLedgerStore } from "./store/sqlite-store.js";
import type { MCPManager } from "./mcp/manager.js";
import { LLMService, scrubKeys } from "./llm/index.js";
import { ChatOrchestrator } from "./chat/orchestrator.js";
import { executeEpistemicScript } from "./runner/quickjs-runner.js";
import type { ProviderName, RepairMode, ScriptParamSpec } from "./types.js";

const DEFAULT_MODELS: Record<ProviderName, string[]> = {
  anthropic: ["claude-sonnet-5-5", "claude-opus-4-6", "claude-haiku-4-5"],
  bedrock: ["global.anthropic.claude-sonnet-5-5"],
  openai: ["gpt-5.4-mini", "gpt-5.4", "o3-mini"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro"],
  vertex: ["gemini-3.8-flash", "claude-sonnet-5-5"],
  ollama: ["llama3.2", "qwen2.5-coder"],
};

export interface AppDeps {
  store: SqliteLedgerStore;
  mcp: MCPManager;
  llmService?: LLMService;
}

export function createApp(deps: AppDeps): express.Express {
  const { store, mcp } = deps;
  const llmService = deps.llmService ?? new LLMService();
  const orchestrator = new ChatOrchestrator(store, mcp);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, name: "charmdec-server" });
  });

  // -------------------------------------------------------------------------
  // Workspaces & Hydrated Ledger Snapshots
  // -------------------------------------------------------------------------

  app.get("/api/workspaces", (_req, res) => {
    res.json(store.listWorkspaces());
  });

  app.post("/api/workspaces", (req, res) => {
    const { name = "Untitled Investigation", repairMode } = req.body as {
      name?: string;
      repairMode?: RepairMode;
    };
    const ws = store.createWorkspace(name, { repairMode });
    res.status(201).json(store.getWorkspaceSnapshot(ws.id));
  });

  app.get("/api/workspaces/:id", (req, res) => {
    const snap = store.getWorkspaceSnapshot(req.params.id);
    if (!snap) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    res.json(snap);
  });

  app.patch("/api/workspaces/:id", (req, res) => {
    const { name, repairMode, maxRepairRounds } = req.body as {
      name?: string;
      repairMode?: RepairMode;
      maxRepairRounds?: number;
    };
    const updated = store.updateWorkspace(req.params.id, {
      name,
      repairMode,
      maxRepairRounds,
    });
    if (!updated) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    res.json(updated);
  });

  app.delete("/api/workspaces/:id", (req, res) => {
    store.deleteWorkspace(req.params.id);
    res.status(204).end();
  });

  // -------------------------------------------------------------------------
  // Evidence & Claim Retraction + Pure Verified Impact Preview
  // -------------------------------------------------------------------------

  app.get("/api/workspaces/:id/evidence/:evidenceId/impact", (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const evId = Number.parseInt(req.params.evidenceId, 10);
    const ledger = store.getLedger(ws.id);
    const impactedClaimIds = previewRetractEvidenceImpact(ledger, evId);
    res.json({
      evidenceId: evId,
      impactedClaimIds,
      impactedLabels: impactedClaimIds.map(id => `C${id + 1}`),
    });
  });

  app.post("/api/workspaces/:id/evidence/:evidenceId/retract", (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const evId = Number.parseInt(req.params.evidenceId, 10);
    store.retractEvidence(ws.id, evId);
    res.json(store.getWorkspaceSnapshot(ws.id));
  });

  app.get("/api/workspaces/:id/claims/:claimId/impact", (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const claimId = Number.parseInt(req.params.claimId, 10);
    const ledger = store.getLedger(ws.id);
    const impactedClaimIds = previewRetractClaimImpact(ledger, claimId);
    res.json({
      claimId,
      impactedClaimIds,
      impactedLabels: impactedClaimIds.map(id => `C${id + 1}`),
    });
  });

  app.post("/api/workspaces/:id/claims/:claimId/retract", (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const claimId = Number.parseInt(req.params.claimId, 10);
    store.retractClaim(ws.id, claimId);
    res.json(store.getWorkspaceSnapshot(ws.id));
  });

  // -------------------------------------------------------------------------
  // Epistemic Code-Mode Scripts (Save & Direct Replay)
  // -------------------------------------------------------------------------

  app.post("/api/workspaces/:id/scripts", (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const { id, name, description = "", params = [], sourceTs } = req.body as {
      id?: string;
      name: string;
      description?: string;
      params?: ScriptParamSpec[];
      sourceTs: string;
    };
    if (!name || !sourceTs) {
      res.status(400).json({ error: "name and sourceTs are required" });
      return;
    }
    const saved = store.saveScript({
      id,
      workspaceId: ws.id,
      name,
      description,
      params,
      sourceTs,
    });
    res.status(201).json(saved);
  });

  app.post("/api/workspaces/:id/scripts/run", async (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }
    const { scriptId, sourceTs, params = {} } = req.body as {
      scriptId?: string;
      sourceTs?: string;
      params?: Record<string, unknown>;
    };

    let code = sourceTs;
    if (!code && scriptId) {
      const found = store.getScripts(ws.id).find(s => s.id === scriptId);
      code = found?.sourceTs;
    }
    if (!code) {
      res.status(400).json({ error: "sourceTs or valid scriptId is required" });
      return;
    }

    const execRes = await executeEpistemicScript(store, mcp, {
      workspaceId: ws.id,
      sourceTs: code,
      params,
    });

    const run = store.recordScriptRun({
      workspaceId: ws.id,
      scriptId,
      sourceTs: code,
      params,
      status: execRes.status,
      outputJson:
        execRes.output !== undefined ? JSON.stringify(execRes.output) : undefined,
      error: execRes.error,
      evidenceIds: execRes.evidenceIds,
      claimIds: execRes.claimIds,
      durationMs: execRes.durationMs,
    });

    res.json({
      run,
      snapshot: store.getWorkspaceSnapshot(ws.id),
    });
  });

  // -------------------------------------------------------------------------
  // Chat SSE Streaming (Multi-Turn Persistent Ledger)
  // -------------------------------------------------------------------------

  app.post("/api/workspaces/:id/chat", async (req, res) => {
    const ws = store.getWorkspace(req.params.id);
    if (!ws) {
      res.status(404).json({ error: "Workspace not found" });
      return;
    }

    const { message, provider, model, apiKey, blockedServers, blockedTools } =
      req.body as {
        message: string;
        provider?: ProviderName;
        model?: string;
        apiKey?: string;
        blockedServers?: string[];
        blockedTools?: string[];
      };

    if (!message || !message.trim()) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    const settings = store.loadSettings();
    const activeProvider = provider ?? settings.provider;
    const activeModel = model ?? settings.model;
    const effectiveKey = apiKey?.trim() || settings.apiKeys[activeProvider];

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    try {
      const llmProvider = llmService.createProvider(activeProvider, effectiveKey);
      const mcpTools = mcp.getTools(
        blockedServers ?? settings.blockedServers,
        blockedTools ?? settings.blockedTools
      );

      for await (const event of orchestrator.runTurn({
        workspaceId: ws.id,
        userMessage: message,
        provider: llmProvider,
        model: activeModel,
        mcpTools,
      })) {
        res.write(`event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`);
      }
      res.end();
    } catch (err) {
      const safeErr = scrubKeys(err instanceof Error ? err.message : String(err));
      res.write(`event: error\ndata: ${JSON.stringify({ error: safeErr })}\n\n`);
      res.end();
    }
  });

  // -------------------------------------------------------------------------
  // MCP Status & Settings
  // -------------------------------------------------------------------------

  app.get("/api/mcp/status", (_req, res) => {
    res.json({
      servers: mcp.getStatus(),
      tools: mcp.getTools().map(t => ({
        name: t.name,
        description: t.description,
        ...mcp.getToolMetadata(t.name),
      })),
    });
  });

  app.post("/api/mcp/reconnect", async (_req, res) => {
    await mcp.connectAll();
    res.json({ servers: mcp.getStatus() });
  });

  app.get("/api/settings", (_req, res) => {
    res.json(store.loadSettings());
  });

  app.put("/api/settings", (req, res) => {
    const merged = { ...store.loadSettings(), ...req.body };
    store.saveSettings(merged);
    res.json(merged);
  });

  app.get("/api/models", (_req, res) => {
    res.json(DEFAULT_MODELS);
  });

  return app;
}
