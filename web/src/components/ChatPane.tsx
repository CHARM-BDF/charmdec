import React, { useState, useRef, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Send,
  Square,
  Wrench,
  Shield,
  Lock,
  Sparkles,
  Code2,
  AlertCircle,
} from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { STATUS_BADGE, statusLabel } from "../lib/epistemic-ui.ts";
import type { HydratedClaim, MessageToolCallRecord } from "../types.ts";

/**
 * Replace inline `[C1]` / `[C1, C2]` tokens inside React text children with
 * interactive clickable claim buttons wired straight into the Workbench!
 */
function renderInlineClaimBadges(
  children: React.ReactNode,
  claimsByLabel: Map<string, HydratedClaim>,
  onClickClaim: (claimId: number, jumpToEvidence: boolean) => void
): React.ReactNode {
  return React.Children.map(children, child => {
    if (typeof child !== "string") return child;
    const regex = /\[(C\d+(?:\s*,\s*C\d+)*)\]/g;
    const parts: React.ReactNode[] = [];
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(child)) !== null) {
      if (match.index > lastIdx) {
        parts.push(child.slice(lastIdx, match.index));
      }
      const labels = match[1].split(",").map(s => s.trim().toUpperCase());
      labels.forEach((lbl, idx) => {
        const claim = claimsByLabel.get(lbl);
        if (!claim) {
          parts.push(
            <span
              key={`${match!.index}-${idx}`}
              className="mx-0.5 px-1 py-0.5 rounded text-[10px] font-mono bg-zinc-200 dark:bg-zinc-800 text-zinc-500"
            >
              [{lbl}?]
            </span>
          );
          return;
        }
        const badgeCls = STATUS_BADGE[claim.status];
        parts.push(
          <button
            key={`${match!.index}-${idx}`}
            type="button"
            onClick={e => onClickClaim(claim.id, e.altKey || e.metaKey || e.shiftKey)}
            title={`[${claim.effectiveKind.toUpperCase()} · ${statusLabel(claim.status).toUpperCase()}] ${claim.meta.statement}\nClick to inspect claim · Shift/Cmd-click to jump to evidence span`}
            className={`inline-flex items-center align-baseline mx-0.5 px-1.5 py-0.2 rounded text-[10px] font-mono font-semibold cursor-pointer hover:brightness-95 transition ${badgeCls}`}
          >
            {lbl}
          </button>
        );
      });
      lastIdx = match.index + match[0].length;
    }

    if (lastIdx < child.length) {
      parts.push(child.slice(lastIdx));
    }
    return parts.length > 0 ? parts : child;
  });
}

function ToolCallStrip({
  calls,
  onClickEvidence,
}: {
  calls: MessageToolCallRecord[];
  onClickEvidence: (evidenceId: number) => void;
}) {
  if (calls.length === 0) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {calls.map(tc => {
        const shortName = tc.name.split("__").pop() || tc.name;
        const isScript = tc.name === "run_script";
        const isSubmit = tc.name === "submit_claims";
        return (
          <div
            key={tc.id}
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] border ${
              tc.isError
                ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
                : "border-zinc-200 bg-zinc-100/80 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-300"
            }`}
          >
            {isScript ? (
              <Code2 size={11} className="text-teal-500" />
            ) : isSubmit ? (
              <Sparkles size={11} className="text-emerald-500" />
            ) : (
              <Wrench size={11} className="text-zinc-400" />
            )}
            <span className="font-mono">{shortName}</span>
            {typeof tc.evidenceId === "number" && (
              <button
                type="button"
                onClick={() => onClickEvidence(tc.evidenceId!)}
                className="px-1 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-mono text-[10px] font-semibold hover:bg-emerald-500/25"
              >
                E{tc.evidenceId + 1}
              </button>
            )}
            {tc.durationMs !== undefined && (
              <span className="text-[10px] text-zinc-400">{tc.durationMs}ms</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function ChatPane() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const isStreaming = useWorkspaceStore(s => s.isStreaming);
  const streamingText = useWorkspaceStore(s => s.streamingText);
  const streamingTools = useWorkspaceStore(s => s.streamingTools);
  const error = useWorkspaceStore(s => s.error);
  const settings = useWorkspaceStore(s => s.settings);
  const models = useWorkspaceStore(s => s.models);
  const saveSettings = useWorkspaceStore(s => s.saveSettings);

  const sendMessage = useWorkspaceStore(s => s.sendMessage);
  const stopStreaming = useWorkspaceStore(s => s.stopStreaming);
  const setRepairMode = useWorkspaceStore(s => s.setRepairMode);
  const focusClaim = useWorkspaceStore(s => s.focusClaim);
  const focusEvidence = useWorkspaceStore(s => s.focusEvidence);
  const setWorkbenchTab = useWorkspaceStore(s => s.setWorkbenchTab);

  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [snapshot?.messages.length, streamingText, streamingTools.length]);

  const claimsByLabel = new Map<string, HydratedClaim>();
  for (const c of snapshot?.claims || []) {
    claimsByLabel.set(c.label.toUpperCase(), c);
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isStreaming) return;
    const msg = input.trim();
    setInput("");
    sendMessage(msg);
  };

  const repairMode = snapshot?.workspace.repairMode ?? "assisted";

  const markdownComponents = {
    p: ({ children }: { children?: React.ReactNode }) => (
      <p>{renderInlineClaimBadges(children, claimsByLabel, focusClaim)}</p>
    ),
    li: ({ children }: { children?: React.ReactNode }) => (
      <li>{renderInlineClaimBadges(children, claimsByLabel, focusClaim)}</li>
    ),
    td: ({ children }: { children?: React.ReactNode }) => (
      <td>{renderInlineClaimBadges(children, claimsByLabel, focusClaim)}</td>
    ),
  };

  return (
    <section className="flex-1 min-w-[360px] flex flex-col border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
      {/* Header bar */}
      <header className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <div className="text-sm font-semibold truncate">
            {snapshot?.workspace.name || "Loading..."}
          </div>
          {settings && (
            <div className="flex items-center gap-1 text-[11px]">
              <select
                value={settings.provider}
                onChange={e => {
                  const nextProv = e.target.value as typeof settings.provider;
                  const nextModel = (models[nextProv] || [])[0] || settings.model;
                  saveSettings({ provider: nextProv, model: nextModel });
                }}
                className="rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-1.5 py-0.5 text-[11px] font-medium"
                title="Select LLM provider"
              >
                <option value="vertex">Vertex AI</option>
                <option value="anthropic">Anthropic</option>
                <option value="bedrock">Bedrock</option>
                <option value="openai">OpenAI</option>
                <option value="gemini">Gemini</option>
                <option value="ollama">Ollama</option>
              </select>
              <select
                value={settings.model}
                onChange={e => saveSettings({ model: e.target.value })}
                className="rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-1.5 py-0.5 text-[11px] font-mono max-w-[180px]"
                title="Select model"
              >
                {(models[settings.provider] || [settings.model]).map(m => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Assisted vs Strict Audit mode toggle */}
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-0.5 text-[11px] bg-zinc-50 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => setRepairMode("assisted")}
              title="Allow up to 2 bounded supersession repairs with full audit trail"
              className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                repairMode === "assisted"
                  ? "bg-white dark:bg-zinc-800 text-emerald-700 dark:text-emerald-300 shadow-sm font-medium"
                  : "text-zinc-500"
              }`}
            >
              <Shield size={11} />
              Assisted
            </button>
            <button
              type="button"
              onClick={() => setRepairMode("strict")}
              title="Strict audit mode: 0 in-loop repairs (first claim submission is final)"
              className={`flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                repairMode === "strict"
                  ? "bg-white dark:bg-zinc-800 text-amber-700 dark:text-amber-300 shadow-sm font-medium"
                  : "text-zinc-500"
              }`}
            >
              <Lock size={11} />
              Strict Audit
            </button>
          </div>
          <button
            type="button"
            onClick={() => setWorkbenchTab("scripts")}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-teal-300 dark:border-teal-800 text-teal-700 dark:text-teal-300 bg-teal-50/70 dark:bg-teal-950/40 text-[11px] font-medium hover:bg-teal-100/70 dark:hover:bg-teal-950/70"
          >
            <Code2 size={12} />
            Script Deck
          </button>
        </div>
      </header>

      {/* Message stream */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {snapshot && snapshot.messages.length === 0 && !isStreaming && (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto text-zinc-500 space-y-2">
            <div className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
              Evidence-First Research Workspace
            </div>
            <p className="text-xs leading-relaxed">
              Ask a biomedical question or run a sandboxed{" "}
              <span className="font-mono text-teal-600 dark:text-teal-400">
                EvidenceCtx
              </span>{" "}
              script in the right-hand Script Deck. Every tool call, derivation,
              and claim persists across turns in the Dafny-verified Ledger.
            </p>
          </div>
        )}

        {snapshot?.messages.map(msg => (
          <div
            key={msg.id}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "user" ? (
              <div className="max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-xs leading-relaxed bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
                {msg.content}
              </div>
            ) : (
              <div className="max-w-[92%] w-full">
                {msg.toolCalls && (
                  <ToolCallStrip
                    calls={msg.toolCalls}
                    onClickEvidence={evId => focusEvidence(evId)}
                  />
                )}
                <div className="prose prose-sm prose-zinc dark:prose-invert max-w-none text-[13px] leading-relaxed">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={markdownComponents}
                  >
                    {msg.content}
                  </ReactMarkdown>
                </div>
              </div>
            )}
          </div>
        ))}

        {isStreaming && (
          <div className="flex justify-start">
            <div className="max-w-[92%] w-full">
              <ToolCallStrip
                calls={streamingTools}
                onClickEvidence={evId => focusEvidence(evId)}
              />
              <div className="prose prose-sm prose-zinc dark:prose-invert max-w-none text-[13px] leading-relaxed">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={markdownComponents}
                >
                  {streamingText || "_Gathering evidence..._"}
                </ReactMarkdown>
                <span className="inline-block w-2 h-3.5 bg-emerald-500 animate-pulse rounded-sm ml-0.5 align-middle" />
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40"
      >
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            rows={2}
            placeholder="Ask a question, cite [E1] or [C1] from earlier turns, or ask to run a script..."
            className="flex-1 resize-none rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
          {isStreaming ? (
            <button
              type="button"
              onClick={stopStreaming}
              className="p-2.5 rounded-xl bg-red-600 text-white hover:bg-red-700 transition-colors"
              title="Stop"
            >
              <Square size={15} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="p-2.5 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 transition-colors"
              title="Send"
            >
              <Send size={15} />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
