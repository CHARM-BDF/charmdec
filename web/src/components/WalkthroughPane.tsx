import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  BookMarked,
  Check,
  ExternalLink,
  Eye,
  Link2,
  Pencil,
  Save,
  X,
} from "lucide-react";
import { useWorkspaceStore } from "../stores/workspaceStore.ts";
import { STATUS_BADGE, statusLabel } from "../lib/epistemic-ui.ts";
import {
  buildWalkthroughRelativeLink,
  isWalkthroughHashActive,
  resolveWalkthroughHref,
} from "../lib/url-state.ts";
import type { HydratedClaim } from "../types.ts";

/**
 * Replace inline `[C1]` / `[C1, C2]` tokens inside plain text children with
 * live status-colored claim buttons that open the Claim Inspector.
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
            onClick={e =>
              onClickClaim(claim.id, e.altKey || e.metaKey || e.shiftKey)
            }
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

export default function WalkthroughPane() {
  const snapshot = useWorkspaceStore(s => s.snapshot);
  const activeWorkspaceId = useWorkspaceStore(s => s.activeWorkspaceId);
  const setWalkthroughOpen = useWorkspaceStore(s => s.setWalkthroughOpen);
  const saveWalkthrough = useWorkspaceStore(s => s.saveWalkthrough);
  const navigateWalkthroughHash = useWorkspaceStore(
    s => s.navigateWalkthroughHash
  );
  const focusClaim = useWorkspaceStore(s => s.focusClaim);

  // Subscribe to shareable state slices so active link highlight stays live
  const workbenchTab = useWorkspaceStore(s => s.workbenchTab);
  const inspectorTarget = useWorkspaceStore(s => s.inspectorTarget);
  const whatIfEvidenceIds = useWorkspaceStore(s => s.whatIfEvidenceIds);
  const whatIfClaimIds = useWorkspaceStore(s => s.whatIfClaimIds);
  const whatIfAttackIds = useWorkspaceStore(s => s.whatIfAttackIds);
  const whatIfUndercuts = useWorkspaceStore(s => s.whatIfUndercuts);
  const whatIfMode = useWorkspaceStore(s => s.whatIfMode);
  const chatDrawerOpen = useWorkspaceStore(s => s.chatDrawerOpen);
  const walkthroughOpen = useWorkspaceStore(s => s.walkthroughOpen);
  const showSuperseded = useWorkspaceStore(s => s.showSuperseded);
  const canvasActiveViewId = useWorkspaceStore(s => s.canvasActiveViewId);
  const proofsView = useWorkspaceStore(s => s.proofsView);
  const proofsShowUnlinked = useWorkspaceStore(s => s.proofsShowUnlinked);
  const claimsKindFilter = useWorkspaceStore(s => s.claimsKindFilter);
  const claimsStatusFilter = useWorkspaceStore(s => s.claimsStatusFilter);
  const evidenceShowNonValid = useWorkspaceStore(s => s.evidenceShowNonValid);
  const graphShowFailedEv = useWorkspaceStore(s => s.graphShowFailedEv);
  const graphShowViewsCol = useWorkspaceStore(s => s.graphShowViewsCol);
  const graphShowEigeniusCol = useWorkspaceStore(s => s.graphShowEigeniusCol);
  const graphShowAttacks = useWorkspaceStore(s => s.graphShowAttacks);
  const graphFocusAttacksOnly = useWorkspaceStore(s => s.graphFocusAttacksOnly);

  const currentShareableState = useMemo(
    () => ({
      activeWorkspaceId,
      workbenchTab,
      inspectorTarget,
      whatIfEvidenceIds,
      whatIfClaimIds,
      whatIfAttackIds,
      whatIfUndercuts,
      whatIfMode,
      chatDrawerOpen,
      walkthroughOpen,
      showSuperseded,
      canvasActiveViewId,
      proofsView,
      proofsShowUnlinked,
      claimsKindFilter,
      claimsStatusFilter,
      evidenceShowNonValid,
      graphShowFailedEv,
      graphShowViewsCol,
      graphShowEigeniusCol,
      graphShowAttacks,
      graphFocusAttacksOnly,
    }),
    [
      activeWorkspaceId,
      workbenchTab,
      inspectorTarget,
      whatIfEvidenceIds,
      whatIfClaimIds,
      whatIfAttackIds,
      whatIfUndercuts,
      whatIfMode,
      chatDrawerOpen,
      walkthroughOpen,
      showSuperseded,
      canvasActiveViewId,
      proofsView,
      proofsShowUnlinked,
      claimsKindFilter,
      claimsStatusFilter,
      evidenceShowNonValid,
      graphShowFailedEv,
      graphShowViewsCol,
      graphShowEigeniusCol,
      graphShowAttacks,
      graphFocusAttacksOnly,
    ]
  );

  const savedMarkdown = snapshot?.workspace.walkthrough ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(savedMarkdown);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Sync draft when switching workspaces or receiving live MCP walkthrough updates
  useEffect(() => {
    setEditing(false);
    setDraft(savedMarkdown);
    setSaveError(null);
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!editing) {
      setDraft(savedMarkdown);
    }
  }, [savedMarkdown, editing]);

  const claimsByLabel = useMemo(() => {
    const map = new Map<string, HydratedClaim>();
    for (const c of snapshot?.claims || []) {
      map.set(c.label.toUpperCase(), c);
    }
    return map;
  }, [snapshot?.claims]);

  const isDirty = draft !== savedMarkdown;

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await saveWalkthrough(draft);
      setEditing(false);
      setSavedToast(true);
      window.setTimeout(() => setSavedToast(false), 1800);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleInsertCurrentViewLink = () => {
    const { hash, label } = buildWalkthroughRelativeLink(
      currentShareableState,
      snapshot
    );
    const snippet = `[${label}](${hash})`;
    const el = textareaRef.current;
    if (!el) {
      setDraft(prev => (prev ? `${prev}\n- ${snippet}` : `- ${snippet}`));
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + snippet + draft.slice(end);
    setDraft(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = start + snippet.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  return (
    <aside className="w-[340px] lg:w-[390px] flex-shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/95 flex flex-col">
      {/* Header */}
      <div className="h-13 px-3.5 py-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BookMarked size={14} className="text-indigo-500 flex-shrink-0" />
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            Walkthrough
          </span>
          {savedToast && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              <Check size={11} />
              Saved
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {editing ? (
            <>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                title="Save walkthrough"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
              >
                <Save size={11} />
                {saving ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(savedMarkdown);
                  setEditing(false);
                  setSaveError(null);
                }}
                title="Preview without saving"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                <Eye size={11} />
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraft(savedMarkdown);
                setEditing(true);
              }}
              disabled={!snapshot}
              title="Edit Markdown walkthrough"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 transition-colors"
            >
              <Pencil size={11} />
              Edit
            </button>
          )}
          <button
            type="button"
            onClick={() => setWalkthroughOpen(false)}
            title="Hide walkthrough pane"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Edit toolbar */}
      {editing && (
        <div className="px-3.5 py-2 border-b border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/60 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleInsertCurrentViewLink}
            disabled={!snapshot}
            title="Insert a relative Markdown link pointing to the current tab, view, inspector, and What-If state"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-indigo-200 dark:border-indigo-900 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium hover:bg-indigo-100/80 dark:hover:bg-indigo-950/70 transition-colors"
          >
            <Link2 size={12} />
            + Link Current View
          </button>
          <span className="text-[10px] text-zinc-400 truncate">
            {isDirty ? "Unsaved changes" : "Markdown · #tab=… links"}
          </span>
        </div>
      )}

      {saveError && (
        <div className="px-3.5 py-1.5 bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 text-[11px] text-rose-700 dark:text-rose-300">
          {saveError}
        </div>
      )}

      {/* Body */}
      {editing ? (
        <div className="flex-1 flex flex-col min-h-0 p-3">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder={`# Investigation Walkthrough\n\n- [Open Paper Reader](#tab=canvas&view=summary)\n- [Inspect C1](#tab=proofs&pv=disputes&inspect=claim:C1)\n- [What-If: Retract E1](#tab=proofs&pv=disputes&wi=1&wi_e=E1)`}
            className="flex-1 w-full resize-none rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50/60 dark:bg-zinc-950 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-indigo-400"
          />
          <p className="mt-2 text-[10px] text-zinc-400 leading-relaxed">
            Tip: Navigate anywhere in CharmDec and click{" "}
            <strong className="font-medium text-zinc-600 dark:text-zinc-300">
              + Link Current View
            </strong>{" "}
            to insert a clickable deep link. Relative links (
            <code>#tab=proofs&amp;inspect=claim:C5</code>), view slugs, and full
            share URLs all navigate in-place.
          </p>
        </div>
      ) : savedMarkdown.trim().length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3">
            <BookMarked size={18} />
          </div>
          <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 mb-1">
            No walkthrough yet
          </h3>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-[240px] leading-relaxed mb-4">
            Attach a Markdown walkthrough with clickable deep links to guide
            teammates through this investigation—or ask your MCP agent to call{" "}
            <code className="font-mono text-[10px] px-1 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800">
              charmdec_set_walkthrough
            </code>
            .
          </p>
          <button
            type="button"
            onClick={() => {
              setDraft("");
              setEditing(true);
            }}
            disabled={!snapshot}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium hover:opacity-90 transition-opacity"
          >
            <Pencil size={12} />
            Write Walkthrough
          </button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-3.5">
          <div className="prose prose-xs dark:prose-invert max-w-none prose-headings:font-semibold prose-headings:tracking-tight prose-h1:text-sm prose-h1:mb-2 prose-h2:text-[13px] prose-h2:mt-4 prose-h2:mb-1.5 prose-h3:text-xs prose-h3:mt-3 prose-h3:mb-1 prose-p:text-[12px] prose-p:leading-relaxed prose-li:text-[12px] prose-li:my-0.5 prose-blockquote:text-[11.5px] prose-blockquote:border-indigo-300 dark:prose-blockquote:border-indigo-800 prose-blockquote:text-zinc-600 dark:prose-blockquote:text-zinc-300 prose-hr:my-3 prose-code:text-[11px]">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                p: ({ children }) => (
                  <p>
                    {renderInlineClaimBadges(children, claimsByLabel, focusClaim)}
                  </p>
                ),
                li: ({ children }) => (
                  <li>
                    {renderInlineClaimBadges(children, claimsByLabel, focusClaim)}
                  </li>
                ),
                a: ({ href, children }) => {
                  const resolved = resolveWalkthroughHref(
                    href,
                    activeWorkspaceId
                  );
                  if (resolved.inApp) {
                    const active = isWalkthroughHashActive(
                      resolved.hash,
                      currentShareableState,
                      snapshot
                    );
                    return (
                      <a
                        href={resolved.hash}
                        onClick={e => {
                          e.preventDefault();
                          void navigateWalkthroughHash(resolved.hash);
                        }}
                        className={`inline no-underline font-medium rounded px-1 py-0.5 -mx-0.5 transition-colors cursor-pointer ${
                          active
                            ? "bg-indigo-100 text-indigo-900 dark:bg-indigo-900/60 dark:text-indigo-100 ring-1 ring-indigo-300/80 dark:ring-indigo-700"
                            : "text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 underline decoration-indigo-300 dark:decoration-indigo-700 underline-offset-2"
                        }`}
                      >
                        {children}
                      </a>
                    );
                  }
                  return (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      {children}
                      <ExternalLink size={10} className="inline flex-shrink-0" />
                    </a>
                  );
                },
              }}
            >
              {savedMarkdown}
            </ReactMarkdown>
          </div>
        </div>
      )}
    </aside>
  );
}
