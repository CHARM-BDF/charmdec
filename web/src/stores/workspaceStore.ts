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
  AttackKind,
  CanvasViewKind,
  CanvasViewSpec,
  ClaimKind,
  ClaimStatus,
  InspectorTarget,
  McpServerStatus,
  MessageToolCallRecord,
  ProviderName,
  RepairMode,
  ScriptParamSpec,
  ScriptRunRecord,
  Settings,
  WorkbenchTab,
  Workspace,
  WorkspaceSnapshot,
} from "../types.ts";
import type { HypotheticalUndercut } from "../lib/whatif.ts";
import type { WhatIfScenario } from "../lib/whatif-analysis.ts";
import {
  DEFAULT_SHAREABLE_VIEW_STATE,
  buildShareUrl,
  decodeHashToState,
  encodeStateToHash,
  reconcileStateWithSnapshot,
  type ProofsViewFilter,
  type ShareableViewState,
} from "../lib/url-state.ts";

const SSE_KEY = "__charmdecEventSource" as const;
const SSE_TIMER_KEY = "__charmdecSseTimer" as const;
const UNLOAD_BOUND_KEY = "__charmdecUnloadBound" as const;

type GlobalWithSse = typeof globalThis & {
  [SSE_KEY]?: EventSource | null;
  [SSE_TIMER_KEY]?: number | null;
  [UNLOAD_BOUND_KEY]?: boolean;
};

function closeGlobalEventSource() {
  const g = globalThis as GlobalWithSse;
  if (g[SSE_TIMER_KEY] != null) {
    window.clearTimeout(g[SSE_TIMER_KEY]!);
    g[SSE_TIMER_KEY] = null;
  }
  if (g[SSE_KEY]) {
    g[SSE_KEY]!.close();
    g[SSE_KEY] = null;
  }
}

if (typeof window !== "undefined") {
  const g = globalThis as GlobalWithSse;
  if (!g[UNLOAD_BOUND_KEY]) {
    g[UNLOAD_BOUND_KEY] = true;
    window.addEventListener("beforeunload", closeGlobalEventSource);
  }
}

const viteHot = (
  import.meta as unknown as { hot?: { dispose: (cb: () => void) => void } }
).hot;
if (viteHot) {
  viteHot.dispose(() => {
    closeGlobalEventSource();
  });
}

let bootstrapPromise: Promise<void> | null = null;
let refreshTimer: number | null = null;
let urlSyncReady = false;
let lastSyncedHash: string | null = null;

function extractShareableState(state: AppState): ShareableViewState {
  return {
    activeWorkspaceId: state.activeWorkspaceId,
    workbenchTab: state.workbenchTab,
    inspectorTarget: state.inspectorTarget,
    whatIfEvidenceIds: state.whatIfEvidenceIds,
    whatIfClaimIds: state.whatIfClaimIds,
    whatIfAttackIds: state.whatIfAttackIds,
    whatIfUndercuts: state.whatIfUndercuts,
    whatIfMode: state.whatIfMode,
    chatDrawerOpen: state.chatDrawerOpen,
    walkthroughOpen: state.walkthroughOpen,
    showSuperseded: state.showSuperseded,
    canvasActiveViewId: state.canvasActiveViewId,
    proofsView: state.proofsView,
    proofsShowUnlinked: state.proofsShowUnlinked,
    claimsKindFilter: state.claimsKindFilter,
    claimsStatusFilter: state.claimsStatusFilter,
    evidenceShowNonValid: state.evidenceShowNonValid,
    graphShowFailedEv: state.graphShowFailedEv,
    graphShowViewsCol: state.graphShowViewsCol,
    graphShowEigeniusCol: state.graphShowEigeniusCol,
    graphShowAttacks: state.graphShowAttacks,
    graphFocusAttacksOnly: state.graphFocusAttacksOnly,
  };
}

function syncBrowserHash(state: AppState): string {
  const nextHash = encodeStateToHash(extractShareableState(state));
  if (typeof window === "undefined" || !nextHash) return nextHash;
  if (window.location.hash !== nextHash) {
    lastSyncedHash = nextHash;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${nextHash}`
    );
  } else {
    lastSyncedHash = nextHash;
  }
  return nextHash;
}

interface AppState {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  snapshot: WorkspaceSnapshot | null;

  // Live MCP/SSE connection & collapsible drawers
  liveConnected: boolean;
  lastLiveEvent: string | null;
  sidebarOpen: boolean;
  chatDrawerOpen: boolean;
  walkthroughOpen: boolean;
  isCreatingWorkspace: boolean;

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
  whatIfEvidenceIds: number[];
  whatIfClaimIds: number[];
  whatIfAttackIds: number[];
  whatIfUndercuts: HypotheticalUndercut[];
  whatIfMode: boolean;
  showSuperseded: boolean;
  settingsOpen: boolean;

  // Per-tab view filters (shareable via URL hash)
  canvasActiveViewId: string;
  proofsView: ProofsViewFilter;
  proofsShowUnlinked: boolean;
  claimsKindFilter: ClaimKind | "all";
  claimsStatusFilter: ClaimStatus | "all";
  evidenceShowNonValid: boolean;
  graphShowFailedEv: boolean;
  graphShowViewsCol: boolean;
  graphShowEigeniusCol: boolean;
  graphShowAttacks: boolean;
  graphFocusAttacksOnly: boolean;
  shareNotice: string | null;

  // Settings & MCP
  settings: Settings | null;
  models: Record<ProviderName, string[]>;
  mcpServers: McpServerStatus[];
  isRunningScript: boolean;

  // Actions
  bootstrap: () => Promise<void>;
  connectLiveEvents: () => void;
  disconnectLiveEvents: () => void;
  loadWorkspaces: () => Promise<void>;
  selectWorkspace: (id: string) => Promise<void>;
  refreshActiveSnapshot: () => Promise<void>;
  createWorkspace: (name?: string, repairMode?: RepairMode) => Promise<void>;
  renameWorkspace: (name: string) => Promise<void>;
  deleteWorkspace: (id: string) => Promise<void>;
  setRepairMode: (mode: RepairMode) => Promise<void>;
  setSidebarOpen: (open: boolean) => void;
  setChatDrawerOpen: (open: boolean) => void;
  setWalkthroughOpen: (open: boolean) => void;
  saveWalkthrough: (markdown: string) => Promise<void>;
  navigateWalkthroughHash: (rawHash: string) => Promise<void>;
  getShareableState: () => ShareableViewState;

  sendMessage: (content: string) => Promise<void>;
  stopStreaming: () => void;

  retractEvidence: (evidenceId: number) => Promise<void>;
  retractClaim: (claimId: number) => Promise<void>;
  assertAttack: (opts: {
    attackerClaimId: number;
    targetClaimId: number;
    kind: AttackKind;
    targetGroupIdx?: number | null;
    reasoning?: string;
  }) => Promise<void>;
  retractAttack: (attackId: number) => Promise<void>;
  addAnnotation: (opts: {
    targetType: AnnotationTargetType;
    targetId: string;
    stance: AnnotationStance;
    body: string;
  }) => Promise<void>;
  deleteAnnotation: (annotationId: string) => Promise<void>;
  deleteView: (viewId: string) => Promise<void>;
  publishView: (opts: {
    slug?: string;
    kind: CanvasViewKind;
    title: string;
    description?: string;
    spec: CanvasViewSpec;
  }) => Promise<void>;
  runScript: (opts: {
    scriptId?: string;
    sourceTs?: string;
    params?: Record<string, unknown>;
  }) => Promise<{ ok: boolean; error?: string; run?: ScriptRunRecord }>;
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
  inspectInference: (claimId: number) => void;
  inspectView: (viewId: string) => void;
  inspectEigeniusLayer: (layerId: string) => void;
  inspectorBack: () => void;
  closeInspector: () => void;
  setImpactHighlight: (claimIds: number[]) => void;
  toggleWhatIfEvidence: (evidenceId: number) => void;
  toggleWhatIfClaim: (claimId: number) => void;
  toggleWhatIfAttack: (attackId: number) => void;
  toggleWhatIfUndercut: (targetClaimId: number, targetGroupIdx?: number | null) => void;
  applyWhatIfScenario: (scenario: WhatIfScenario) => void;
  setWhatIfMode: (on: boolean) => void;
  clearWhatIf: () => void;
  setShowSuperseded: (show: boolean) => void;
  setSettingsOpen: (open: boolean) => void;

  // Per-tab view filter actions
  setCanvasActiveViewId: (viewId: string) => void;
  setProofsView: (view: ProofsViewFilter) => void;
  setProofsShowUnlinked: (show: boolean) => void;
  setClaimsKindFilter: (kind: ClaimKind | "all") => void;
  setClaimsStatusFilter: (status: ClaimStatus | "all") => void;
  setEvidenceShowNonValid: (show: boolean) => void;
  setGraphShowFailedEv: (show: boolean) => void;
  setGraphShowViewsCol: (show: boolean) => void;
  setGraphShowEigeniusCol: (show: boolean) => void;
  setGraphShowAttacks: (show: boolean) => void;
  setGraphFocusAttacksOnly: (focus: boolean) => void;
  dismissShareNotice: () => void;

  // Shareable URL hash sync
  applyLocationHash: () => Promise<void>;
  getShareUrl: () => string;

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
  sidebarOpen:
    typeof window !== "undefined"
      ? window.localStorage.getItem("charmdec.sidebarOpen") !== "false"
      : true,
  chatDrawerOpen: false,
  walkthroughOpen: false,
  isCreatingWorkspace: false,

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
  whatIfEvidenceIds: [],
  whatIfClaimIds: [],
  whatIfAttackIds: [],
  whatIfUndercuts: [],
  whatIfMode: false,
  showSuperseded: false,
  settingsOpen: false,

  canvasActiveViewId: DEFAULT_SHAREABLE_VIEW_STATE.canvasActiveViewId,
  proofsView: DEFAULT_SHAREABLE_VIEW_STATE.proofsView,
  proofsShowUnlinked: DEFAULT_SHAREABLE_VIEW_STATE.proofsShowUnlinked,
  claimsKindFilter: DEFAULT_SHAREABLE_VIEW_STATE.claimsKindFilter,
  claimsStatusFilter: DEFAULT_SHAREABLE_VIEW_STATE.claimsStatusFilter,
  evidenceShowNonValid: DEFAULT_SHAREABLE_VIEW_STATE.evidenceShowNonValid,
  graphShowFailedEv: DEFAULT_SHAREABLE_VIEW_STATE.graphShowFailedEv,
  graphShowViewsCol: DEFAULT_SHAREABLE_VIEW_STATE.graphShowViewsCol,
  graphShowEigeniusCol: DEFAULT_SHAREABLE_VIEW_STATE.graphShowEigeniusCol,
  graphShowAttacks: DEFAULT_SHAREABLE_VIEW_STATE.graphShowAttacks,
  graphFocusAttacksOnly: DEFAULT_SHAREABLE_VIEW_STATE.graphFocusAttacksOnly,
  shareNotice: null,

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

  connectLiveEvents: () => {
    closeGlobalEventSource();
    const g = globalThis as GlobalWithSse;

    const open = () => {
      // Close again in case a racing timer fired
      if (g[SSE_KEY]) {
        g[SSE_KEY]!.close();
        g[SSE_KEY] = null;
      }
      const es = new EventSource("/api/events");
      g[SSE_KEY] = es;

      es.addEventListener("connected", () => {
        set({ liveConnected: true });
      });

      es.addEventListener("workspace_changed", evt => {
        try {
          const data = JSON.parse((evt as MessageEvent).data) as {
            workspaceId: string;
            reason: string;
          };
          set({ lastLiveEvent: data.reason });

          // Auto-switch when an external MCP agent creates a new workspace
          if (
            data.reason === "workspace_created" &&
            !get().isCreatingWorkspace &&
            data.workspaceId !== get().activeWorkspaceId
          ) {
            void get().loadWorkspaces();
            void get().selectWorkspace(data.workspaceId);
            return;
          }

          // Coalesce bursts of live updates into a single clean refresh
          if (refreshTimer !== null) window.clearTimeout(refreshTimer);
          refreshTimer = window.setTimeout(() => {
            refreshTimer = null;
            void get().loadWorkspaces();
            if (data.workspaceId === get().activeWorkspaceId) {
              void get().refreshActiveSnapshot();
            }
          }, 60);
        } catch {}
      });

      es.onerror = () => {
        set({ liveConnected: false });
      };
    };

    // Wait until initial document load completes so the browser tab spinner
    // finishes cleanly and never circles indefinitely on the SSE stream.
    const scheduleOpen = () => {
      g[SSE_TIMER_KEY] = window.setTimeout(() => {
        g[SSE_TIMER_KEY] = null;
        open();
      }, 50);
    };

    if (document.readyState === "complete") {
      scheduleOpen();
    } else {
      window.addEventListener("load", scheduleOpen, { once: true });
    }
  },

  disconnectLiveEvents: () => {
    if (refreshTimer !== null) {
      window.clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    closeGlobalEventSource();
    set({ liveConnected: false });
  },

  bootstrap: async () => {
    if (bootstrapPromise) {
      await bootstrapPromise;
      get().connectLiveEvents();
      return;
    }

    bootstrapPromise = (async () => {
      try {
        const initialHash =
          typeof window !== "undefined" ? window.location.hash : "";
        const parsedHash = decodeHashToState(initialHash);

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

        let workspaceMissingNotice: string | null = null;
        let targetWorkspaceId: string | null = null;
        let applyParsedState = false;

        if (parsedHash?.workspaceId) {
          if (workspaces.some(w => w.id === parsedHash.workspaceId)) {
            targetWorkspaceId = parsedHash.workspaceId;
            applyParsedState = true;
          } else {
            workspaceMissingNotice =
              "Shared workspace was not found — opened the latest workspace instead.";
          }
        } else if (parsedHash) {
          applyParsedState = true;
        }

        if (targetWorkspaceId) {
          await get().selectWorkspace(targetWorkspaceId);
        } else if (workspaces.length > 0) {
          await get().selectWorkspace(workspaces[0].id);
        } else {
          await get().createWorkspace("New Investigation");
        }

        const loadedSnapshot = get().snapshot;
        if (applyParsedState && parsedHash && loadedSnapshot) {
          const reconciled = reconcileStateWithSnapshot(
            parsedHash.state,
            loadedSnapshot
          );
          set({
            ...reconciled.state,
            ...(reconciled.state.walkthroughOpen ? { sidebarOpen: false } : {}),
            selectedClaimId: reconciled.selectedClaimId,
            selectedEvidenceId: reconciled.selectedEvidenceId,
            highlightSpan: reconciled.highlightSpan,
            inspectorHistory: [],
            impactHighlightClaimIds: [],
            shareNotice:
              reconciled.warnings.length > 0
                ? reconciled.warnings.join(" ")
                : null,
          });
        } else if (workspaceMissingNotice) {
          set({ shareNotice: workspaceMissingNotice });
        }

        urlSyncReady = true;
        syncBrowserHash(get());

        get().connectLiveEvents();
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        bootstrapPromise = null;
      }
    })();

    await bootstrapPromise;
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
      whatIfEvidenceIds: [],
      whatIfClaimIds: [],
      whatIfAttackIds: [],
      whatIfUndercuts: [],
      whatIfMode: false,
      canvasActiveViewId: "all",
      shareNotice: null,
      error: null,
    });
  },

  createWorkspace: async (name = "New Investigation", repairMode = "assisted") => {
    if (get().isCreatingWorkspace) return;
    set({ isCreatingWorkspace: true, error: null });
    try {
      const snapshot = await apiPost<WorkspaceSnapshot>("/workspaces", {
        name,
        repairMode,
      });
      const workspaces = await apiGet<Workspace[]>("/workspaces");
      set({
        workspaces,
        activeWorkspaceId: snapshot.workspace.id,
        snapshot,
        selectedClaimId: null,
        selectedEvidenceId: null,
        highlightSpan: null,
        inspectorTarget: null,
        inspectorHistory: [],
        impactHighlightClaimIds: [],
        whatIfEvidenceIds: [],
        whatIfClaimIds: [],
        whatIfAttackIds: [],
        whatIfUndercuts: [],
        whatIfMode: false,
        canvasActiveViewId: "all",
        shareNotice: null,
        error: null,
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ isCreatingWorkspace: false });
    }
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

  setSidebarOpen: (open: boolean) => {
    try {
      window.localStorage.setItem("charmdec.sidebarOpen", String(open));
    } catch {}
    set({ sidebarOpen: open });
  },

  setChatDrawerOpen: (open: boolean) => set({ chatDrawerOpen: open }),

  setWalkthroughOpen: (open: boolean) =>
    set(s => ({
      walkthroughOpen: open,
      sidebarOpen: open ? false : s.sidebarOpen,
    })),

  saveWalkthrough: async (markdown: string) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    const snapshot = await apiPut<WorkspaceSnapshot>(
      `/workspaces/${id}/walkthrough`,
      { markdown }
    );
    set(s => ({
      snapshot,
      workspaces: s.workspaces.map(w =>
        w.id === snapshot.workspace.id ? snapshot.workspace : w
      ),
    }));
  },

  navigateWalkthroughHash: async (rawHash: string) => {
    const parsed = decodeHashToState(rawHash);
    if (!parsed) return;

    const currentWorkspaceId = get().activeWorkspaceId;
    const keepChat = get().chatDrawerOpen;

    if (parsed.workspaceId && parsed.workspaceId !== currentWorkspaceId) {
      try {
        const snapshot = await apiGet<WorkspaceSnapshot>(
          `/workspaces/${parsed.workspaceId}`
        );
        const reconciled = reconcileStateWithSnapshot(parsed.state, snapshot);
        set({
          activeWorkspaceId: parsed.workspaceId,
          snapshot,
          ...reconciled.state,
          walkthroughOpen: true,
          chatDrawerOpen: parsed.state.chatDrawerOpen || keepChat,
          selectedClaimId: reconciled.selectedClaimId,
          selectedEvidenceId: reconciled.selectedEvidenceId,
          highlightSpan: reconciled.highlightSpan,
          inspectorHistory: [],
          impactHighlightClaimIds: [],
          shareNotice:
            reconciled.warnings.length > 0
              ? reconciled.warnings.join(" ")
              : null,
          error: null,
        });
        syncBrowserHash(get());
      } catch {
        set({ shareNotice: "Linked workspace was not found." });
      }
      return;
    }

    const snap = get().snapshot;
    if (!snap) return;
    const reconciled = reconcileStateWithSnapshot(parsed.state, snap);
    set({
      ...reconciled.state,
      walkthroughOpen: true,
      chatDrawerOpen: parsed.state.chatDrawerOpen || keepChat,
      selectedClaimId: reconciled.selectedClaimId,
      selectedEvidenceId: reconciled.selectedEvidenceId,
      highlightSpan: reconciled.highlightSpan,
      inspectorHistory: [],
      impactHighlightClaimIds: [],
      shareNotice:
        reconciled.warnings.length > 0 ? reconciled.warnings.join(" ") : null,
    });
    syncBrowserHash(get());
  },

  getShareableState: () => extractShareableState(get()),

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

  assertAttack: async opts => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    const res = await apiPost<{ snapshot: WorkspaceSnapshot }>(
      `/workspaces/${id}/attacks`,
      opts
    );
    set({ snapshot: res.snapshot, impactHighlightClaimIds: [] });
  },

  retractAttack: async (attackId: number) => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    const snapshot = await apiPost<WorkspaceSnapshot>(
      `/workspaces/${id}/attacks/${attackId}/retract`
    );
    set({ snapshot, impactHighlightClaimIds: [] });
  },

  publishView: async opts => {
    const id = get().activeWorkspaceId;
    if (!id) return;
    await apiPost(`/workspaces/${id}/views`, opts);
    const snapshot = await apiGet<WorkspaceSnapshot>(`/workspaces/${id}`);
    set({ snapshot });
  },

  runScript: async opts => {
    const id = get().activeWorkspaceId;
    if (!id) return { ok: false, error: "No active workspace" };
    set({ isRunningScript: true, error: null });
    try {
      const res = await apiPost<{
        run: ScriptRunRecord;
        snapshot: WorkspaceSnapshot;
      }>(`/workspaces/${id}/scripts/run`, opts);
      set({ snapshot: res.snapshot, isRunningScript: false });
      return {
        ok: res.run.status === "success",
        error: res.run.error,
        run: res.run,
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
      impactHighlightClaimIds: [],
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
      impactHighlightClaimIds: [],
      inspectorTarget: nextTarget,
      inspectorHistory:
        cur && !sameTarget
          ? [...state.inspectorHistory.slice(-19), cur]
          : state.inspectorHistory,
    });
  },

  inspectInference: (claimId: number) => {
    const state = get();
    const nextTarget: InspectorTarget = { kind: "inference", claimId };
    const cur = state.inspectorTarget;
    const sameTarget =
      cur !== null && cur.kind === "inference" && cur.claimId === claimId;
    set({
      selectedClaimId: claimId,
      selectedEvidenceId: null,
      impactHighlightClaimIds: [],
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
      impactHighlightClaimIds: [],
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
      impactHighlightClaimIds: [],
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
      selectedClaimId:
        prev.kind === "claim"
          ? prev.id
          : prev.kind === "inference"
            ? prev.claimId
            : null,
      selectedEvidenceId: prev.kind === "evidence" ? prev.id : null,
      highlightSpan: prev.kind === "evidence" ? prev.span ?? null : null,
      impactHighlightClaimIds: [],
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
  toggleWhatIfEvidence: evidenceId =>
    set(s => ({
      whatIfEvidenceIds: s.whatIfEvidenceIds.includes(evidenceId)
        ? s.whatIfEvidenceIds.filter(id => id !== evidenceId)
        : [...s.whatIfEvidenceIds, evidenceId],
      impactHighlightClaimIds: [],
    })),
  toggleWhatIfClaim: claimId =>
    set(s => ({
      whatIfClaimIds: s.whatIfClaimIds.includes(claimId)
        ? s.whatIfClaimIds.filter(id => id !== claimId)
        : [...s.whatIfClaimIds, claimId],
      impactHighlightClaimIds: [],
    })),
  toggleWhatIfAttack: attackId =>
    set(s => ({
      whatIfAttackIds: s.whatIfAttackIds.includes(attackId)
        ? s.whatIfAttackIds.filter(id => id !== attackId)
        : [...s.whatIfAttackIds, attackId],
      impactHighlightClaimIds: [],
    })),
  toggleWhatIfUndercut: (targetClaimId, targetGroupIdx = null) =>
    set(s => {
      const exists = s.whatIfUndercuts.some(
        u =>
          u.targetClaimId === targetClaimId &&
          (u.targetGroupIdx ?? null) === (targetGroupIdx ?? null)
      );
      return {
        whatIfUndercuts: exists
          ? s.whatIfUndercuts.filter(
              u =>
                !(
                  u.targetClaimId === targetClaimId &&
                  (u.targetGroupIdx ?? null) === (targetGroupIdx ?? null)
                )
            )
          : [...s.whatIfUndercuts, { targetClaimId, targetGroupIdx }],
        impactHighlightClaimIds: [],
      };
    }),
  applyWhatIfScenario: scenario =>
    set({
      whatIfEvidenceIds: Array.from(new Set(scenario.evidenceIds)).sort(
        (a, b) => a - b
      ),
      whatIfClaimIds: Array.from(new Set(scenario.claimIds)).sort(
        (a, b) => a - b
      ),
      whatIfAttackIds: Array.from(new Set(scenario.attackIds)).sort(
        (a, b) => a - b
      ),
      whatIfUndercuts: scenario.undercuts.map(u => ({
        targetClaimId: u.targetClaimId,
        targetGroupIdx: u.targetGroupIdx ?? null,
      })),
      whatIfMode: true,
      impactHighlightClaimIds: [],
    }),
  setWhatIfMode: on => set({ whatIfMode: on }),
  clearWhatIf: () =>
    set({
      whatIfEvidenceIds: [],
      whatIfClaimIds: [],
      whatIfAttackIds: [],
      whatIfUndercuts: [],
      whatIfMode: false,
      impactHighlightClaimIds: [],
    }),
  setShowSuperseded: show => set({ showSuperseded: show }),
  setSettingsOpen: open => set({ settingsOpen: open }),

  setCanvasActiveViewId: viewId => set({ canvasActiveViewId: viewId }),
  setProofsView: view => set({ proofsView: view }),
  setProofsShowUnlinked: show => set({ proofsShowUnlinked: show }),
  setClaimsKindFilter: kind => set({ claimsKindFilter: kind }),
  setClaimsStatusFilter: status => set({ claimsStatusFilter: status }),
  setEvidenceShowNonValid: show => set({ evidenceShowNonValid: show }),
  setGraphShowFailedEv: show => set({ graphShowFailedEv: show }),
  setGraphShowViewsCol: show => set({ graphShowViewsCol: show }),
  setGraphShowEigeniusCol: show => set({ graphShowEigeniusCol: show }),
  setGraphShowAttacks: show =>
    set(s => ({
      graphShowAttacks: show,
      graphFocusAttacksOnly: show ? s.graphFocusAttacksOnly : false,
    })),
  setGraphFocusAttacksOnly: focus =>
    set(s => ({
      graphFocusAttacksOnly: s.graphShowAttacks ? focus : false,
    })),
  dismissShareNotice: () => set({ shareNotice: null }),

  applyLocationHash: async () => {
    if (!urlSyncReady || typeof window === "undefined") return;
    const rawHash = window.location.hash;
    if (rawHash === lastSyncedHash) return;
    const parsed = decodeHashToState(rawHash);
    if (!parsed) return;

    const currentWorkspaceId = get().activeWorkspaceId;
    if (parsed.workspaceId && parsed.workspaceId !== currentWorkspaceId) {
      try {
        const snapshot = await apiGet<WorkspaceSnapshot>(
          `/workspaces/${parsed.workspaceId}`
        );
        const reconciled = reconcileStateWithSnapshot(parsed.state, snapshot);
        set({
          activeWorkspaceId: parsed.workspaceId,
          snapshot,
          ...reconciled.state,
          selectedClaimId: reconciled.selectedClaimId,
          selectedEvidenceId: reconciled.selectedEvidenceId,
          highlightSpan: reconciled.highlightSpan,
          inspectorHistory: [],
          impactHighlightClaimIds: [],
          shareNotice:
            reconciled.warnings.length > 0
              ? reconciled.warnings.join(" ")
              : null,
          error: null,
        });
        syncBrowserHash(get());
        if (!get().workspaces.some(w => w.id === parsed.workspaceId)) {
          void get().loadWorkspaces();
        }
      } catch {
        set({
          shareNotice: "Shared workspace was not found.",
        });
        syncBrowserHash(get());
      }
      return;
    }

    const snap = get().snapshot;
    if (!snap) return;
    const reconciled = reconcileStateWithSnapshot(parsed.state, snap);
    set({
      ...reconciled.state,
      selectedClaimId: reconciled.selectedClaimId,
      selectedEvidenceId: reconciled.selectedEvidenceId,
      highlightSpan: reconciled.highlightSpan,
      inspectorHistory: [],
      impactHighlightClaimIds: [],
      shareNotice:
        reconciled.warnings.length > 0 ? reconciled.warnings.join(" ") : null,
    });
    syncBrowserHash(get());
  },

  getShareUrl: () => {
    const state = get();
    if (urlSyncReady) {
      syncBrowserHash(state);
    }
    if (typeof window === "undefined") {
      return encodeStateToHash(extractShareableState(state));
    }
    return buildShareUrl(extractShareableState(state), window.location);
  },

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

if (typeof window !== "undefined") {
  useWorkspaceStore.subscribe(state => {
    if (!urlSyncReady) return;
    syncBrowserHash(state);
  });
}
