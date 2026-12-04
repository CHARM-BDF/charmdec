import { create } from "zustand";
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPostStream,
  apiPut,
} from "../lib/api.ts";
import { parseSSE } from "../lib/sse.ts";
import type {
  AnnotationStance,
  AnnotationTargetType,
  InspectorTarget,
  McpServerStatus,
  MessageToolCallRecord,
  ProviderName,
  RepairMode,
  ScriptParamSpec,
  Settings,
  WorkbenchTab,
  Workspace,
  WorkspaceSnapshot,
} from "../types.ts";

let activeEventSource: EventSource | null = null;
let globalEventSource: EventSource | null = null;

interface AppState {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  snapshot: WorkspaceSnapshot | null;

  // Live MCP/SSE connection & collapsible chat drawer
  liveConnected: boolean;
  lastLiveEvent: string | null;
  chatDrawerOpen: boolean;

  // Streaming state
  isStreaming: boolean;
  streamingText: string;
  streamingTools: MessageToolCallRecord[];
  abortController: AbortController | null;
  error: string | null;

  // Workbench UI state
  workbenchTab: WorkbenchTab;
  selectedClaimId: number | null;
  selectedEvidenceId: number | null;
  highlightSpan: { startOffset: number; endOffset: number } | null;
  inspectorTarget: InspectorTarget | null;
  inspectorHistory: InspectorTarget[];
  impactHighlightClaimIds: number[];
  showSuperseded: boolean;
  settingsOpen: boolean;

  // Settings & MCP
  settings: Settings | null;
  models: Record<ProviderName, string[]>;
  mcpServers: McpServerStatus[];
  isRunningScript: boolean;

  // Actions
  bootstrap: () => Promise<void>;
  loadWorkspaces: () => Promise<void>;
  selectWorkspace: (id: string) => Promise<void>;
  refreshActiveSnapshot: () => Promise<void>;
  createWorkspace: (name?: string, repairMode?: RepairMode) => Promise<void>;
  renameWorkspace: (name: string) => Promise<void>;
  deleteWorkspace: (id: string) => Promise<void>;
  setRepairMode: (mode: RepairMode) => Promise<void>;
  setChatDrawerOpen: (open: boolean) => void;

  sendMessage: (content: string) => Promise<void>;
  stopStreaming: () => void;

  retractEvidence: (evidenceId: number) => Promise<void>;
  retractClaim: (claimId: number) => Promise<void>;
  addAnnotation: (opts: {
    targetType: AnnotationTargetType;
    targetId: string;
    stance: AnnotationStance;
    body: string;
  }) => Promise<void>;
  deleteAnnotation: (annotationId: string) => Promise<void>;
  deleteView: (viewId: string) => Promise<void>;
  runScript: (opts: {
    scriptId?: string;
    sourceTs?: string;
    params?: Record<string, unknown>;
  }) => Promise<{ ok: boolean; error?: string }>;
  saveScript: (opts: {
    id?: string;
    name: string;
    description: string;
    params: ScriptParamSpec[];
    sourceTs: string;
  }) => Promise<void>;

  // Workbench navigation helpers (non-yanking side inspector + optional tab switch)
  setWorkbenchTab: (tab: WorkbenchTab) => void;
  focusClaim: (claimId: number, jumpToEvidence?: boolean) => void;
  focusEvidence: (
    evidenceId: number,
    span?: { startOffset: number; endOffset: number } | null
  ) => void;
  inspectView: (viewId: string) => void;
  inspectEigeniusLayer: (layerId: string) => void;
  inspectorBack: () => void;
  closeInspector: () => void;
  setImpactHighlight: (claimIds: number[]) => void;
  setShowSuperseded: (show: boolean) => void;
  setSettingsOpen: (open: boolean) => void;

  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  refreshMcp: () => Promise<void>;
  reconnectMcp: () => Promise<void>;
}

export const useWorkspaceStore = create<AppState>()((set, get) => ({
  workspaces: [],
  activeWorkspaceId: null,
  snapshot: null,

  liveConnected: false,
  lastLiveEvent: null,
  chatDrawerOpen: false,

  isStreaming: false,
  streamingText: "",
  streamingTools: [],
  abortController: null,
  error: null,

  workbenchTab: "graph",
  selectedClaimId: null,
  selectedEvidenceId: null,
  highlightSpan: null,
  inspectorTarget: null,
  inspectorHistory: [],
  impactHighlightClaimIds: [],
  showSuperseded: false,
  settingsOpen: false,

  settings: null,
  models: {
    anthropic: ["claude-sonnet-5-5"],
    bedrock: ["global.anthropic.claude-sonnet-5-5"],
    openai: ["gpt-5.4-mini"],
    gemini: ["gemini-2.5-flash"],
    vertex: ["gemini-3.8-flash"],
    ollama: ["llama3.2"],
  },
  mcpServers: [],
  isRunningScript: false,

  bootstrap: async () => {
    try {
      const [settings, models, mcpRes, workspaces] = await Promise.all([
        apiGet<Settings>("/settings"),
        apiGet<Record<ProviderName, string[]>>("/models"),
        apiGet<{ servers: McpServerStatus[] }>("/mcp/status"),
        apiGet<Workspace[]>("/workspaces"),
      ]);
      set({
        settings,
        models,
        mcpServers: mcpRes.servers,
        workspaces,
      });

      if (workspaces.length > 0) {
        await get().selectWorkspace(workspaces[0].id);
      } else {
        await get().createWorkspace("New Investigation");
      }

      // Subscribe to global workspace updates (e.g. MCP agent creating a new workspace)
      if (globalEventSource) globalEventSource.close();
      globalEventSource = new EventSource("/api/events");
      globalEventSource.addEventListener("connected", () => {
        set({ liveConnected: true });
      });
      globalEventSource.addEventListener("workspace_changed", evt => {
        try {
          const data = JSON.parse((evt as MessageEvent).data) as {
            workspaceId: string;
            reason: string;
          };
          set({ lastLiveEvent: data.reason });
          get().loadWorkspaces();
          if (data.reason === "workspace_created") {
            get().selectWorkspace(data.workspaceId);
          }
        } catch {}
      });
      globalEventSource.onerror = () => {
        set({ liveConnected: false });
      };
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadWorkspaces: async () => {
    const workspaces = await apiGet<Workspace[]>("/workspaces");
    set({ workspaces });
  },

  refreshActiveSnapshot: async () => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    const snapshot = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
    set({ snapshot });
  },

  selectWorkspace: async (id: string) => {
    const snapshot = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
    set({
      activeWorkspaceId: id,
      snapshot,
      selectedClaimId: null,
      selectedEvidenceId: null,
      highlightSpan: null,
      inspectorTarget: null,
      inspectorHistory: [],
      impactHighlightClaimIds: [],
      error: null,
    });

    if (activeEventSource) activeEventSource.close();
    activeEventSource = new EventSource(`/api/workspaces/${id}/events`);
    activeEventSource.addEventListener("connected", () => {
      set({ liveConnected: true });
    });
    activeEventSource.addEventListener("snapshot_updated", evt => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as { reason: string };
        set({ lastLiveEvent: data.reason });
      } catch {}
      get().refreshActiveSnapshot();
    });
  },

  createWorkspace: async (name = "New Investigation", repairMode = "assisted") => {
    const snapshot = await apiPost<WorkspaceSnapshot>("/workspaces", {
      name,
      repairMode,
    });
    const workspaces = await apiGet<Workspace[]>("/workspaces");
    set({ workspaces });
    await get().selectWorkspace(snapshot.workspace.id);
  },

  renameWorkspace: async (name: string) => {
    const id = get().activeWorkspaceId;
    const trimmed = name.trim();
    if (!id || !trimmed) return;
    await apiPatch(`/workspaces/${id}`, { name: trimmed });
    const [snapshot, workspaces] = await Promise.all([
      apiGet<WorkspaceSnapshot>(`/workspaces/${id}`),
      apiGet<Workspace[]>("/workspaces"),
    ]);
    set({ snapshot, workspaces });
  },

  setChatDrawerOpen: (open: boolean) => set({ chatDrawerOpen: open }),

  addAnnotation: async opts => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    await apiPost(`/workspaces/${id}/annotations`, opts);
    await get().refreshActiveSnapshot();
  },

  deleteAnnotation: async (annotationId: string) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    await apiDelete(`/workspaces/${id}/annotations/${annotationId}`);
    await get().refreshActiveSnapshot();
  },

  deleteView: async (viewId: string) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    await apiDelete(`/workspaces/${id}/views/${viewId}`);
    await get().refreshActiveSnapshot();
  },

  deleteWorkspace: async (id: string) => {
    await apiDelete(`/workspaces/${id}`);
    const workspaces = await apiGet<Workspace[]>("/workspaces");
    set({ workspaces });
    if (get().activeWorkspaceId === id) {
      if (workspaces.length > 0) {
        await get().selectWorkspace(workspaces[0].id);
      } else {
        await get().createWorkspace("New Investigation");
      }
    }
  },

  setRepairMode: async (mode: RepairMode) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    await apiPatch(`/workspaces/${id}`, { repairMode: mode });
    const snapshot = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
    set({ snapshot });
  },

  sendMessage: async (content: string) => {
    const id = get().activeWorkspaceId;
    if (!id || !content.trim() || get().isStreaming) return;

    const controller = new AbortController();
    const optimisticUser = {
      id: `pending-${Date.now()}`,
      workspaceId: id,
      turnId: "pending",
      role: "user" as const,
      content,
      createdAt: new Date().toISOString(),
    };

    const curSnap = get().snapshot;
    set({
      snapshot: curSnap
        ? { ...curSnap, messages: [...curSnap.messages, optimisticUser] }
        : curSnap,
      isStreaming: true,
      streamingText: "",
      streamingTools: [],
      abortController: controller,
      error: null,
    });

    const settings = get().settings;
    let accumulated = "";
    const liveTools: MessageToolCallRecord[] = [];

    try {
      const response = await apiPostStream(
        `/workspaces/${id}/chat`,
        {
          message: content,
          provider: settings?.provider,
          model: settings?.model,
        },
        controller.signal
      );

      for await (const ev of parseSSE(response)) {
        if (controller.signal.aborted) break;
        if (ev.event === "delta") {
          accumulated += String(ev.data.content || "");
          set({ streamingText: accumulated });
        } else if (ev.event === "tool_call") {
          liveTools.push({
            id: String(ev.data.id || liveTools.length),
            name: String(ev.data.name || ""),
            args: (ev.data.arguments as Record<string, unknown>) || {},
          });
          set({ streamingTools: [...liveTools] });
        } else if (ev.event === "tool_result") {
          const hit = liveTools.find(
            t => t.id === String(ev.data.toolCallId) || t.result === undefined
          );
          if (hit) {
            hit.result = String(ev.data.result || "");
            if (typeof ev.data.evidenceId === "number") {
              hit.evidenceId = ev.data.evidenceId;
            }
            hit.isError = Boolean(ev.data.isError);
            hit.durationMs =
              typeof ev.data.durationMs === "number"
                ? ev.data.durationMs
                : undefined;
            set({ streamingTools: [...liveTools] });
          }
        } else if (ev.event === "evidence" || ev.event === "claims" || ev.event === "ledger") {
          // Hydrate live verified workbench state during streaming!
          const fresh = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
          set(state => ({
            snapshot: state.isStreaming
              ? {
                  ...fresh,
                  messages: fresh.messages,
                }
              : fresh,
          }));
        } else if (ev.event === "error") {
          set({ error: String(ev.data.error || "Unknown error") });
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      const fresh = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
      const workspaces = await apiGet<Workspace[]>("/workspaces");
      set({
        snapshot: fresh,
        workspaces,
        isStreaming: false,
        streamingText: "",
        streamingTools: [],
        abortController: null,
      });
    }
  },

  stopStreaming: () => {
    get().abortController?.abort();
  },

  retractEvidence: async (evidenceId: number) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    const snapshot = await apiPost<WorkspaceSnapshot>(
      `/workspaces/${id}/evidence/${evidenceId}/retract`
    );
    set({ snapshot, impactHighlightClaimIds: [] });
  },

  retractClaim: async (claimId: number) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    const snapshot = await apiPost<WorkspaceSnapshot>(
      `/workspaces/${id}/claims/${claimId}/retract`
    );
    set({ snapshot, impactHighlightClaimIds: [] });
  },

  runScript: async opts => {
    const id = get().activeWorkspaceId;
    if (!id) return { ok: false, error: "No active workspace" };
    set({ isRunningScript: true, error: null });
    try {
      const res = await apiPost<{
        run: { status: "success" | "error"; error?: string };
        snapshot: WorkspaceSnapshot;
      }>(`/workspaces/${id}/scripts/run`, opts);
      set({ snapshot: res.snapshot, isRunningScript: false });
      return {
        ok: res.run.status === "success",
        error: res.run.error,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ isRunningScript: false, error: msg });
      return { ok: false, error: msg };
    }
  },

  saveScript: async opts => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    await apiPost(`/workspaces/${id}/scripts`, opts);
    const snapshot = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
    set({ snapshot });
  },

  setWorkbenchTab: tab => set({ workbenchTab: tab }),

  focusClaim: (claimId: number, jumpToEvidence = false) => {
    const state = get();
    const snap = state.snapshot;
    const claim = snap?.claims.find(c => c.id === claimId);

    const evId =
      claim && claim.evidenceId.tag === "present" ? claim.evidenceId.id : null;
    const witness = claim?.meta.witness;
    const span =
      witness?.verified &&
      typeof witness.startOffset === "number" &&
      typeof witness.endOffset === "number"
        ? { startOffset: witness.startOffset, endOffset: witness.endOffset }
        : null;

    const nextTarget: InspectorTarget =
      jumpToEvidence && evId !== null
        ? { kind: "evidence", id: evId, span }
        : { kind: "claim", id: claimId };

    const cur = state.inspectorTarget;
    const sameTarget =
      cur !== null &&
      cur.kind === nextTarget.kind &&
      cur.id === nextTarget.id;

    set({
      selectedClaimId: claimId,
      selectedEvidenceId: evId,
      highlightSpan: span,
      inspectorTarget: nextTarget,
      inspectorHistory:
        cur && !sameTarget
          ? [...state.inspectorHistory.slice(-19), cur]
          : state.inspectorHistory,
    });
  },

  focusEvidence: (evidenceId: number, span = null) => {
    const state = get();
    const nextTarget: InspectorTarget = {
      kind: "evidence",
      id: evidenceId,
      span,
    };
    const cur = state.inspectorTarget;
    const sameTarget =
      cur !== null &&
      cur.kind === nextTarget.kind &&
      cur.id === nextTarget.id;

    set({
      selectedClaimId: null,
      selectedEvidenceId: evidenceId,
      highlightSpan: span,
      inspectorTarget: nextTarget,
      inspectorHistory:
        cur && !sameTarget
          ? [...state.inspectorHistory.slice(-19), cur]
          : state.inspectorHistory,
    });
  },

  inspectView: (viewId: string) => {
    const state = get();
    const nextTarget: InspectorTarget = { kind: "view", id: viewId };
    const cur = state.inspectorTarget;
    const sameTarget =
      cur !== null && cur.kind === "view" && cur.id === viewId;
    set({
      selectedClaimId: null,
      selectedEvidenceId: null,
      inspectorTarget: nextTarget,
      inspectorHistory:
        cur && !sameTarget
          ? [...state.inspectorHistory.slice(-19), cur]
          : state.inspectorHistory,
    });
  },

  inspectEigeniusLayer: (layerId: string) => {
    const state = get();
    const nextTarget: InspectorTarget = { kind: "eigenius", layerId };
    const cur = state.inspectorTarget;
    const sameTarget =
      cur !== null && cur.kind === "eigenius" && cur.layerId === layerId;
    set({
      selectedClaimId: null,
      selectedEvidenceId: null,
      inspectorTarget: nextTarget,
      inspectorHistory:
        cur && !sameTarget
          ? [...state.inspectorHistory.slice(-19), cur]
          : state.inspectorHistory,
    });
  },

  inspectorBack: () => {
    const state = get();
    if (state.inspectorHistory.length === 0) return;
    const prev = state.inspectorHistory[state.inspectorHistory.length - 1];
    const rest = state.inspectorHistory.slice(0, -1);
    set({
      inspectorTarget: prev,
      inspectorHistory: rest,
      selectedClaimId: prev.kind === "claim" ? prev.id : null,
      selectedEvidenceId: prev.kind === "evidence" ? prev.id : null,
      highlightSpan: prev.kind === "evidence" ? prev.span ?? null : null,
    });
  },

  closeInspector: () => {
    set({
      inspectorTarget: null,
      inspectorHistory: [],
      selectedClaimId: null,
      selectedEvidenceId: null,
      highlightSpan: null,
      impactHighlightClaimIds: [],
    });
  },

  setImpactHighlight: claimIds => set({ impactHighlightClaimIds: claimIds }),
  setShowSuperseded: show => set({ showSuperseded: show }),
  setSettingsOpen: open => set({ settingsOpen: open }),

  saveSettings: async patch => {
    const cur = get().settings;
    const updated = await apiPut<Settings>("/settings", {
      ...(cur || {}),
      ...patch,
    });
    set({ settings: updated });
  },

  refreshMcp: async () => {
    const res = await apiGet<{ servers: McpServerStatus[] }>("/mcp/status");
    set({ mcpServers: res.servers });
  },

  reconnectMcp: async () => {
    const res = await apiPost<{ servers: McpServerStatus[] }>("/mcp/reconnect");
    set({ mcpServers: res.servers });
  },
}));
