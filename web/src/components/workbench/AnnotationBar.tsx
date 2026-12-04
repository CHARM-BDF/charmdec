import { useState } from "react";
import {
  Check,
  AlertTriangle,
  MessageSquarePlus,
  Trash2,
  CheckCheck,
  Send,
} from "lucide-react";
import { useWorkspaceStore } from "../../stores/workspaceStore.ts";
import type {
  AnnotationStance,
  AnnotationTargetType,
  UserAnnotationRecord,
} from "../../types.ts";

const STANCE_STYLE: Record<AnnotationStance, string> = {
  approved:
    "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  disputed:
    "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
  note:
    "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
};

interface AnnotationBarProps {
  targetType: AnnotationTargetType;
  targetId: string;
  annotations: UserAnnotationRecord[];
  compact?: boolean;
  placeholder?: string;
}

export default function AnnotationBar({
  targetType,
  targetId,
  annotations,
  compact = false,
  placeholder = "Leave a note, question, or dispute for the agent...",
}: AnnotationBarProps) {
  const addAnnotation = useWorkspaceStore(s => s.addAnnotation);
  const deleteAnnotation = useWorkspaceStore(s => s.deleteAnnotation);

  const [composerOpen, setComposerOpen] = useState(false);
  const [stance, setStance] = useState<AnnotationStance>("note");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() || submitting) return;
    setSubmitting(true);
    try {
      await addAnnotation({
        targetType,
        targetId,
        stance,
        body: body.trim(),
      });
      setBody("");
      setComposerOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const quickApprove = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (submitting) return;
    setSubmitting(true);
    try {
      await addAnnotation({
        targetType,
        targetId,
        stance: "approved",
        body: "Approved by reviewer.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={compact ? "mt-2 space-y-1.5" : "space-y-2"}
      onClick={e => e.stopPropagation()}
    >
      {/* Existing annotations for this target */}
      {annotations.length > 0 && (
        <div className="space-y-1.5">
          {annotations.map(ann => (
            <div
              key={ann.id}
              className={`rounded-md border px-2.5 py-1.5 text-[11px] flex items-start justify-between gap-2 ${
                ann.status === "addressed"
                  ? "border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 opacity-75"
                  : "border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900/80"
              }`}
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`text-[9px] font-semibold uppercase px-1.5 py-0.2 rounded border ${STANCE_STYLE[ann.stance]}`}
                  >
                    {ann.stance}
                  </span>
                  {ann.status === "addressed" ? (
                    <span className="inline-flex items-center gap-0.5 text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCheck size={10} />
                      addressed
                    </span>
                  ) : (
                    <span className="text-[9px] font-medium text-amber-600 dark:text-amber-400">
                      open for agent
                    </span>
                  )}
                </div>
                <div className="text-zinc-700 dark:text-zinc-200 leading-snug">
                  {ann.body}
                </div>
                {ann.resolution && (
                  <div className="text-[10px] text-zinc-500 dark:text-zinc-400 italic">
                    Agent response: {ann.resolution}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => deleteAnnotation(ann.id)}
                title="Remove annotation"
                className="p-0.5 text-zinc-400 hover:text-rose-500 flex-shrink-0"
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Action buttons or inline composer */}
      {!composerOpen ? (
        <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
          <button
            type="button"
            onClick={quickApprove}
            disabled={submitting}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
            title="Mark as approved for the agent"
          >
            <Check size={10} />
            Approve
          </button>
          <button
            type="button"
            onClick={() => {
              setStance("disputed");
              setComposerOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-rose-400 hover:text-rose-700 dark:hover:text-rose-300 transition-colors"
            title="Dispute this item so the agent investigates"
          >
            <AlertTriangle size={10} />
            Dispute
          </button>
          <button
            type="button"
            onClick={() => {
              setStance("note");
              setComposerOpen(true);
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-300 transition-colors"
            title="Leave a note for the agent"
          >
            <MessageSquarePlus size={10} />
            Note
          </button>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 p-2 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 text-[10px]">
              {(["note", "disputed", "approved"] as const).map(s => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStance(s)}
                  className={`px-1.5 py-0.5 rounded border uppercase font-semibold transition-colors ${
                    stance === s
                      ? STANCE_STYLE[s]
                      : "border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="text-[10px] text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            >
              Cancel
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={body}
              onChange={e => setBody(e.target.value)}
              placeholder={placeholder}
              autoFocus
              className="flex-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2 py-1 text-[11px] focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <button
              type="submit"
              disabled={!body.trim() || submitting}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 disabled:opacity-40"
            >
              <Send size={11} />
              Send
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
