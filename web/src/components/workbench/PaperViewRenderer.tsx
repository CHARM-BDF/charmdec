import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Info,
  PanelRight,
  Quote,
  Sparkles,
  Swords,
  Zap,
} from "lucide-react";
import { STATUS_BADGE } from "../../lib/epistemic-ui.ts";
import { segmentHighlightedText } from "../../lib/paper-ui.ts";
import { formatCompactValue } from "../../lib/script-params.ts";
import type { WhatIfSimulation } from "../../lib/whatif.ts";
import type {
  ClaimStatus,
  HydratedAttack,
  HydratedClaim,
  HydratedEvidence,
  PaperHighlightSpec,
  PaperNoteKind,
  PaperSectionSpec,
  PaperViewSpec,
} from "../../types.ts";

interface Props {
  spec: PaperViewSpec;
  evById: Map<number, HydratedEvidence>;
  claimById: Map<number, HydratedClaim>;
  attacks: HydratedAttack[];
  whatIfSim: WhatIfSimulation | null;
  whatIfMode: boolean;
  onFocusEvidence: (id: number) => void;
  onFocusClaim: (id: number) => void;
  onToggleWhatIfClaim: (id: number) => void;
  onToggleWhatIfAttack: (id: number) => void;
}

const ROLE_LABEL: Record<NonNullable<PaperSectionSpec["role"]>, string> = {
  abstract: "Abstract",
  background: "Background",
  methods: "Methods",
  results: "Results",
  discussion: "Discussion",
  limitations: "Limitations",
};

const NOTE_KIND_STYLE: Record<
  PaperNoteKind,
  { border: string; badge: string; label: string; icon: React.ReactNode }
> = {
  gloss: {
    border: "border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50",
    badge: "text-zinc-600 dark:text-zinc-300",
    label: "Term",
    icon: <BookOpen size={10} className="text-indigo-500" />,
  },
  caveat: {
    border: "border-amber-200/90 dark:border-amber-900/70 bg-amber-50/55 dark:bg-amber-950/25",
    badge: "text-amber-800 dark:text-amber-300",
    label: "Caveat",
    icon: <AlertTriangle size={10} className="text-amber-600 dark:text-amber-400" />,
  },
  check: {
    border: "border-teal-200/90 dark:border-teal-900/70 bg-teal-50/50 dark:bg-teal-950/25",
    badge: "text-teal-800 dark:text-teal-300",
    label: "Check",
    icon: <CheckCircle2 size={10} className="text-teal-600 dark:text-teal-400" />,
  },
  context: {
    border: "border-sky-200/90 dark:border-sky-900/70 bg-sky-50/50 dark:bg-sky-950/25",
    badge: "text-sky-800 dark:text-sky-300",
    label: "Context",
    icon: <Info size={10} className="text-sky-600 dark:text-sky-400" />,
  },
};

function pmidUrl(pmid: string): string {
  const digits = pmid.replace(/^PMID[:\s]*/i, "").trim();
  return `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(digits)}/`;
}

function pmcidUrl(pmcid: string): string {
  const id = pmcid.replace(/^PMCID[:\s]*/i, "").trim();
  const norm = /^PMC/i.test(id) ? id : `PMC${id}`;
  return `https://pmc.ncbi.nlm.nih.gov/articles/${encodeURIComponent(norm)}/`;
}

function doiUrl(doi: string): string {
  const clean = doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
  return `https://doi.org/${clean}`;
}

function effectiveClaimStatus(
  cid: number,
  claimById: Map<number, HydratedClaim>,
  whatIfSim: WhatIfSimulation | null
): ClaimStatus | undefined {
  const c = claimById.get(cid);
  if (!c) return undefined;
  return whatIfSim?.isActive
    ? whatIfSim.simulatedClaimStatus.get(cid) ?? c.status
    : c.status;
}

function isBrokenStatus(s: ClaimStatus | undefined): boolean {
  return (
    !s ||
    s === "rejected" ||
    s === "premise_failed" ||
    s === "retracted" ||
    s === "defeated"
  );
}

function highlightUnderlineClass(
  status: ClaimStatus | undefined,
  role: PaperHighlightSpec["role"],
  simBroken: boolean,
  simReinstated: boolean
): string {
  if (simReinstated) {
    return "border-b-2 border-emerald-500 bg-emerald-100/70 dark:bg-emerald-950/50 hover:bg-emerald-100";
  }
  if (simBroken || isBrokenStatus(status)) {
    return "border-b-2 border-dashed border-rose-500 bg-rose-50/70 dark:bg-rose-950/35 hover:bg-rose-100/70";
  }
  if (status === "contested") {
    return "border-b-2 border-amber-500 bg-amber-50/55 dark:bg-amber-950/30 hover:bg-amber-100/70";
  }
  if (status === "inferred" || role === "inference") {
    return "border-b-2 border-sky-400/80 hover:bg-sky-50/80 dark:hover:bg-sky-950/35";
  }
  if (role === "caveat") {
    return "border-b-2 border-amber-400/80 hover:bg-amber-50/80 dark:hover:bg-amber-950/35";
  }
  return "border-b-2 border-emerald-400/80 hover:bg-emerald-50/80 dark:hover:bg-emerald-950/35";
}

function MiniChips({
  claimIds,
  evidenceIds,
  claimById,
  evById,
  whatIfSim,
  whatIfMode,
  onFocusClaim,
  onFocusEvidence,
  onToggleWhatIfClaim,
}: {
  claimIds?: number[];
  evidenceIds?: number[];
  claimById: Map<number, HydratedClaim>;
  evById: Map<number, HydratedEvidence>;
  whatIfSim: WhatIfSimulation | null;
  whatIfMode: boolean;
  onFocusClaim: (id: number) => void;
  onFocusEvidence: (id: number) => void;
  onToggleWhatIfClaim: (id: number) => void;
}) {
  if ((!claimIds || claimIds.length === 0) && (!evidenceIds || evidenceIds.length === 0)) {
    return null;
  }
  return (
    <div className="flex items-center gap-1 flex-wrap">
      {(claimIds || []).map(cid => {
        const c = claimById.get(cid);
        const st = effectiveClaimStatus(cid, claimById, whatIfSim);
        const simBroken = Boolean(whatIfSim?.isActive && whatIfSim.brokenClaimIds.has(cid));
        const simReinstated = Boolean(
          whatIfSim?.isActive && whatIfSim.reinstatedClaimIds.has(cid)
        );
        const cls = st
          ? STATUS_BADGE[st]
          : "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300";
        return (
          <button
            key={`mc-${cid}`}
            type="button"
            onClick={() =>
              whatIfMode ? onToggleWhatIfClaim(cid) : onFocusClaim(cid)
            }
            title={
              c
                ? `${c.label} (${st}): ${c.meta.statement}${whatIfMode ? " — click to toggle in What-If" : ""}`
                : `C${cid + 1}`
            }
            className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold transition hover:brightness-95 ${cls} ${
              simBroken
                ? "line-through ring-1 ring-rose-400"
                : simReinstated
                  ? "ring-1 ring-emerald-500"
                  : ""
            }`}
          >
            {simReinstated ? "↑ " : ""}C{cid + 1}
          </button>
        );
      })}
      {(evidenceIds || []).map(eid => {
        const ev = evById.get(eid);
        const simBroken = Boolean(
          whatIfSim?.isActive && whatIfSim.brokenEvidenceIds.has(eid)
        );
        const broken =
          !ev || ev.status === "error" || ev.status === "retracted" || simBroken;
        return (
          <button
            key={`me-${eid}`}
            type="button"
            onClick={() => onFocusEvidence(eid)}
            title={
              ev
                ? `${ev.label} · ${ev.meta.toolName} (${simBroken ? "retracted in What-If" : ev.status})`
                : `E${eid + 1}`
            }
            className={`px-1.5 py-0.2 rounded font-mono text-[10px] font-semibold transition ${
              broken
                ? "bg-rose-100 text-rose-700 line-through dark:bg-rose-950/70 dark:text-rose-300"
                : "bg-teal-500/12 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20"
            }`}
          >
            E{eid + 1}
          </button>
        );
      })}
    </div>
  );
}

export default function PaperViewRenderer({
  spec,
  evById,
  claimById,
  attacks,
  whatIfSim,
  whatIfMode,
  onFocusEvidence,
  onFocusClaim,
  onToggleWhatIfClaim,
  onToggleWhatIfAttack,
}: Props) {
  const [showMargin, setShowMargin] = useState(true);
  const [focusDisputes, setFocusDisputes] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);

  const sections = spec.sections || [];

  // Map claimId -> non-retracted incoming attacks targeting that claim
  const attacksByTargetClaim = useMemo(() => {
    const map = new Map<number, HydratedAttack[]>();
    for (const atk of attacks) {
      if (atk.retracted) continue;
      const list = map.get(atk.targetClaimId) || [];
      list.push(atk);
      map.set(atk.targetClaimId, list);
    }
    return map;
  }, [attacks]);

  // Compute paper-level epistemic status summary from all unique linked claims
  const paperStats = useMemo(() => {
    const ids = new Set<number>();
    for (const id of spec.claimIds || []) ids.add(id);
    for (const sec of sections) {
      for (const id of sec.claimIds || []) ids.add(id);
      for (const h of sec.highlights || []) {
        if (typeof h.claimId === "number") ids.add(h.claimId);
      }
    }
    let grounded = 0;
    let inferred = 0;
    let contested = 0;
    let broken = 0;
    for (const cid of ids) {
      const st = effectiveClaimStatus(cid, claimById, whatIfSim);
      if (st === "certified") grounded++;
      else if (st === "inferred") inferred++;
      else if (st === "contested") contested++;
      else if (isBrokenStatus(st)) broken++;
    }
    return { total: ids.size, grounded, inferred, contested, broken };
  }, [spec.claimIds, sections, claimById, whatIfSim]);

  const cit = spec.citation;

  return (
    <div className="space-y-5">
      {/* Paper Citation Header & Takeaway */}
      <div className="space-y-3 pb-4 border-b border-zinc-200/80 dark:border-zinc-800">
        {cit && (
          <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-1.5 flex-wrap">
              {cit.authors && (
                <span className="text-zinc-700 dark:text-zinc-300 font-medium">
                  {cit.authors}
                </span>
              )}
              {(cit.journal || cit.year) && (
                <span>
                  {cit.authors ? "· " : ""}
                  {cit.journal && <em className="not-italic font-medium text-zinc-700 dark:text-zinc-200">{cit.journal}</em>}
                  {cit.year ? ` (${cit.year})` : ""}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap font-mono text-[10.5px]">
              {cit.pmid && (
                <a
                  href={pmidUrl(cit.pmid)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300"
                >
                  <span>PMID:{cit.pmid.replace(/^PMID[:\s]*/i, "")}</span>
                  <ExternalLink size={9} />
                </a>
              )}
              {cit.pmcid && (
                <a
                  href={pmcidUrl(cit.pmcid)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300"
                >
                  <span>{cit.pmcid}</span>
                  <ExternalLink size={9} />
                </a>
              )}
              {cit.doi && (
                <a
                  href={doiUrl(cit.doi)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300"
                >
                  <span>DOI</span>
                  <ExternalLink size={9} />
                </a>
              )}
              {cit.url && (
                <a
                  href={cit.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300"
                >
                  <span>Source</span>
                  <ExternalLink size={9} />
                </a>
              )}
            </div>
          </div>
        )}

        {spec.takeaway && (
          <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 px-4 py-3 text-[13px] leading-relaxed text-zinc-800 dark:text-zinc-200">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mr-2">
              In one sentence
            </span>
            {spec.takeaway}
          </div>
        )}

        {/* Quiet Reading Toolbar: Section Jump Pills + Epistemic Tally + Reading Toggles */}
        <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5 text-[11px]">
          <div className="flex items-center gap-1 flex-wrap">
            {sections.map((sec, idx) => {
              const anchorId = `paper-sec-${sec.id || idx}`;
              return (
                <a
                  key={anchorId}
                  href={`#${anchorId}`}
                  onClick={e => {
                    e.preventDefault();
                    document
                      .getElementById(anchorId)
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                  className="px-2 py-0.5 rounded-md text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  {sec.role ? ROLE_LABEL[sec.role] : sec.heading}
                </a>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {paperStats.total > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800/80 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                {paperStats.grounded > 0 && (
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {paperStats.grounded} grounded
                  </span>
                )}
                {paperStats.inferred > 0 && (
                  <span className="text-sky-700 dark:text-sky-400">
                    {paperStats.inferred} synthesis
                  </span>
                )}
                {paperStats.contested > 0 && (
                  <span className="text-amber-700 dark:text-amber-400">
                    {paperStats.contested} contested
                  </span>
                )}
                {paperStats.broken > 0 && (
                  <span className="text-rose-700 dark:text-rose-400">
                    {paperStats.broken} defeated/broken
                  </span>
                )}
              </span>
            )}

            {spec.glossary && spec.glossary.length > 0 && (
              <button
                type="button"
                onClick={() => setGlossaryOpen(v => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                  glossaryOpen
                    ? "border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-200"
                    : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                }`}
              >
                <BookOpen size={11} />
                <span>Glossary ({spec.glossary.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setFocusDisputes(v => !v)}
              title="Highlight sections with disputes, caveats, or broken backing"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                focusDisputes
                  ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                  : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              <Swords size={11} />
              <span>Caveats &amp; disputes</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMargin(v => !v)}
              title={showMargin ? "Hide margin notes for full-width reading" : "Show Tufte margin notes"}
              className={`hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                showMargin
                  ? "border-zinc-300 dark:border-zinc-700 bg-zinc-100/80 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100"
                  : "border-zinc-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              }`}
            >
              <PanelRight size={11} />
              <span>Margin</span>
            </button>
          </div>
        </div>

        {/* Collapsible Term Glossary */}
        {glossaryOpen && spec.glossary && spec.glossary.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {spec.glossary.map((g, i) => (
              <div
                key={i}
                className="rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-3 py-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {g.term}
                  </span>
                  <MiniChips
                    evidenceIds={g.evidenceIds}
                    claimById={claimById}
                    evById={evById}
                    whatIfSim={whatIfSim}
                    whatIfMode={whatIfMode}
                    onFocusClaim={onFocusClaim}
                    onFocusEvidence={onFocusEvidence}
                    onToggleWhatIfClaim={onToggleWhatIfClaim}
                  />
                </div>
                <p className="text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {g.definition}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sections: Tufte 2-Column Reading Surface (Prose + Live Margin) */}
      <div className="space-y-8">
        {sections.map((sec, idx) => {
          const anchorId = `paper-sec-${sec.id || idx}`;

          // Collect all claim IDs associated with this section
          const secClaimIds = new Set<number>(sec.claimIds || []);
          for (const h of sec.highlights || []) {
            if (typeof h.claimId === "number") secClaimIds.add(h.claimId);
          }

          // Combine explicit highlights + auto-matched verbatim witness quotes from linked claims
          const combinedHighlights: PaperHighlightSpec[] = [...(sec.highlights || [])];
          const existingQuotes = new Set(
            combinedHighlights.map(h => h.quote.trim().toLowerCase())
          );
          for (const cid of secClaimIds) {
            const c = claimById.get(cid);
            const matched = c?.meta.witness?.matchedText?.trim();
            if (
              matched &&
              matched.length >= 12 &&
              !existingQuotes.has(matched.toLowerCase())
            ) {
              combinedHighlights.push({ quote: matched, claimId: cid });
              existingQuotes.add(matched.toLowerCase());
            }
          }

          // Live incoming attacks targeting any claim in this section
          const sectionAttacks: HydratedAttack[] = [];
          const seenAtk = new Set<number>();
          for (const cid of secClaimIds) {
            for (const atk of attacksByTargetClaim.get(cid) || []) {
              if (!seenAtk.has(atk.id)) {
                seenAtk.add(atk.id);
                sectionAttacks.push(atk);
              }
            }
          }

          // Backing status of this section (live What-If aware)
          let hasBroken = false;
          let hasWhatIfBroken = false;
          let hasReinstated = false;
          let hasContested = false;
          for (const cid of secClaimIds) {
            const c = claimById.get(cid);
            const st = effectiveClaimStatus(cid, claimById, whatIfSim);
            if (isBrokenStatus(st)) {
              hasBroken = true;
              if (c && !isBrokenStatus(c.status)) hasWhatIfBroken = true;
            }
            if (st === "contested") hasContested = true;
            if (whatIfSim?.isActive && whatIfSim.reinstatedClaimIds.has(cid)) {
              hasReinstated = true;
            }
          }
          for (const eid of sec.evidenceIds || []) {
            const ev = evById.get(eid);
            const simEvBroken = Boolean(
              whatIfSim?.isActive && whatIfSim.brokenEvidenceIds.has(eid)
            );
            if (!ev || ev.status === "error" || ev.status === "retracted" || simEvBroken) {
              hasBroken = true;
              if (simEvBroken && ev?.status === "valid") hasWhatIfBroken = true;
            }
          }

          const hasCaveatNotes = (sec.marginNotes || []).some(
            n => n.kind === "caveat"
          );
          const isAttentionSection =
            hasBroken ||
            hasContested ||
            sectionAttacks.length > 0 ||
            hasCaveatNotes;
          const dimmedByFocus = focusDisputes && !isAttentionSection;

          const paragraphs = sec.body
            .split(/\n{2,}/)
            .map(p => p.trim())
            .filter(Boolean);

          const hasMarginContent =
            sectionAttacks.length > 0 || (sec.marginNotes && sec.marginNotes.length > 0);

          return (
            <section
              key={anchorId}
              id={anchorId}
              className={`scroll-mt-4 transition-opacity ${
                dimmedByFocus ? "opacity-35 hover:opacity-100" : "opacity-100"
              } ${
                idx > 0
                  ? "pt-6 border-t border-zinc-100 dark:border-zinc-800/70"
                  : ""
              }`}
            >
              <div
                className={
                  showMargin
                    ? "grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-6 items-start"
                    : "max-w-3xl"
                }
              >
                {/* Main Paper Column */}
                <div
                  className={`min-w-0 space-y-3 rounded-xl transition-colors ${
                    hasWhatIfBroken
                      ? "p-3 -m-3 border border-dashed border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20"
                      : hasReinstated
                        ? "p-3 -m-3 border border-emerald-300 dark:border-emerald-800 bg-emerald-50/35 dark:bg-emerald-950/15"
                        : ""
                  }`}
                >
                  <div className="space-y-1">
                    {sec.role && (
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                        {ROLE_LABEL[sec.role]}
                      </div>
                    )}
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                        {sec.heading}
                      </h3>
                      {hasWhatIfBroken && (
                        <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white">
                          <FlaskConical size={9} />
                          what-if broken
                        </span>
                      )}
                      {!hasWhatIfBroken && hasReinstated && (
                        <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                          ↑ reinstated
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Readable Paragraphs with Inline Verbatim Claim Highlights */}
                  <div className="space-y-3 text-[13.5px] leading-[1.72] text-zinc-800 dark:text-zinc-200">
                    {paragraphs.map((para, pIdx) => {
                      const segments = segmentHighlightedText(
                        para,
                        combinedHighlights
                      );
                      return (
                        <p key={pIdx}>
                          {segments.map((seg, sIdx) => {
                            if (!seg.highlight) {
                              return <span key={sIdx}>{seg.text}</span>;
                            }
                            const h = seg.highlight;
                            const cid = h.claimId;
                            const claim =
                              typeof cid === "number"
                                ? claimById.get(cid)
                                : undefined;
                            const st =
                              typeof cid === "number"
                                ? effectiveClaimStatus(cid, claimById, whatIfSim)
                                : undefined;
                            const simBroken = Boolean(
                              typeof cid === "number" &&
                                whatIfSim?.isActive &&
                                whatIfSim.brokenClaimIds.has(cid)
                            );
                            const simReinstated = Boolean(
                              typeof cid === "number" &&
                                whatIfSim?.isActive &&
                                whatIfSim.reinstatedClaimIds.has(cid)
                            );
                            const underlineCls = highlightUnderlineClass(
                              st,
                              h.role,
                              simBroken,
                              simReinstated
                            );
                            const tooltipParts = [
                              claim ? `${claim.label} (${st})` : null,
                              h.role ? `[${h.role}]` : null,
                              h.note || claim?.meta.statement || null,
                            ].filter(Boolean);

                            return (
                              <span
                                key={sIdx}
                                role={typeof cid === "number" ? "button" : undefined}
                                tabIndex={typeof cid === "number" ? 0 : undefined}
                                onClick={() => {
                                  if (typeof cid !== "number") return;
                                  if (whatIfMode) {
                                    onToggleWhatIfClaim(cid);
                                  } else {
                                    onFocusClaim(cid);
                                  }
                                }}
                                onKeyDown={e => {
                                  if (
                                    typeof cid === "number" &&
                                    (e.key === "Enter" || e.key === " ")
                                  ) {
                                    e.preventDefault();
                                    if (whatIfMode) onToggleWhatIfClaim(cid);
                                    else onFocusClaim(cid);
                                  }
                                }}
                                title={tooltipParts.join(" · ")}
                                className={`rounded-sm px-0.5 transition-colors ${underlineCls} ${
                                  typeof cid === "number" ? "cursor-pointer" : ""
                                }`}
                              >
                                {seg.text}
                                {typeof cid === "number" && (
                                  <sup className="ml-0.5 font-mono text-[9.5px] font-bold text-zinc-500 dark:text-zinc-400 select-none">
                                    C{cid + 1}
                                  </sup>
                                )}
                              </span>
                            );
                          })}
                        </p>
                      );
                    })}
                  </div>

                  {/* Optional Verbatim Excerpt Pull-Quote */}
                  {sec.excerpt && (
                    <blockquote className="rounded-lg border-l-2 border-indigo-400 dark:border-indigo-700 bg-zinc-50/80 dark:bg-zinc-900/50 pl-3.5 pr-3 py-2.5 text-[12.5px] italic text-zinc-600 dark:text-zinc-300 leading-relaxed flex items-start gap-2">
                      <Quote
                        size={13}
                        className="text-indigo-400 shrink-0 mt-0.5 not-italic"
                      />
                      <span>“{sec.excerpt}”</span>
                    </blockquote>
                  )}

                  {/* Optional Compact Inline Data Table */}
                  {sec.table && sec.table.columns.length > 0 && (
                    <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800 overflow-hidden bg-white dark:bg-zinc-950/40">
                      {sec.table.caption && (
                        <div className="px-3 py-1.5 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                          {sec.table.caption}
                        </div>
                      )}
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-zinc-200/80 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                              {sec.table.columns.map((col, cIdx) => (
                                <th
                                  key={cIdx}
                                  className="px-3 py-1.5 text-left font-medium"
                                >
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {sec.table.rows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className={`px-3 py-1.5 ${
                                      cIdx === 0
                                        ? "font-medium text-zinc-800 dark:text-zinc-200"
                                        : "font-mono text-[11.5px] text-zinc-600 dark:text-zinc-300"
                                    }`}
                                  >
                                    {cell === null || cell === undefined
                                      ? "—"
                                      : typeof cell === "boolean"
                                        ? cell
                                          ? "Yes"
                                          : "No"
                                        : formatCompactValue(cell)}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Optional Grounded Figure */}
                  {sec.figure && (
                    <figure className="space-y-1.5">
                      <img
                        src={sec.figure.imageDataUrl}
                        alt={sec.figure.caption || sec.heading}
                        className="max-w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white"
                      />
                      {sec.figure.caption && (
                        <figcaption className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {sec.figure.caption}
                        </figcaption>
                      )}
                    </figure>
                  )}

                  {/* Section Provenance Footer */}
                  <div className="pt-1">
                    <MiniChips
                      claimIds={Array.from(secClaimIds)}
                      evidenceIds={sec.evidenceIds}
                      claimById={claimById}
                      evById={evById}
                      whatIfSim={whatIfSim}
                      whatIfMode={whatIfMode}
                      onFocusClaim={onFocusClaim}
                      onFocusEvidence={onFocusEvidence}
                      onToggleWhatIfClaim={onToggleWhatIfClaim}
                    />
                  </div>
                </div>

                {/* Tufte Margin Column: Live Disputes + Sidenotes */}
                {showMargin && (
                  <aside className="space-y-2.5 lg:pt-5">
                    {/* Live Disputes pulled automatically from ledger attacks */}
                    {sectionAttacks.map(atk => {
                      const active = whatIfSim?.isActive
                        ? whatIfSim.simulatedAttackActive.get(atk.id) ?? atk.active
                        : atk.active;
                      const isUndercut = atk.kind === "undercuts";
                      const attacker = claimById.get(atk.attackerId);
                      return (
                        <div
                          key={`patk-${atk.id}`}
                          className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] transition-opacity ${
                            !active
                              ? "border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-900/40 opacity-60"
                              : isUndercut
                                ? "border-rose-200/90 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/25"
                                : "border-amber-200/90 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/25"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${
                                !active
                                  ? "text-zinc-500"
                                  : isUndercut
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-amber-800 dark:text-amber-300"
                              }`}
                            >
                              {isUndercut ? <Zap size={10} /> : <Swords size={10} />}
                              <span>
                                {isUndercut ? "Undercut" : "Rebutted"} ({atk.targetLabel})
                              </span>
                            </span>
                            {whatIfMode ? (
                              <button
                                type="button"
                                onClick={() => onToggleWhatIfAttack(atk.id)}
                                className="font-mono text-[9.5px] px-1.5 py-0.2 rounded bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 hover:bg-amber-100"
                              >
                                {active ? "drop" : "restore"}
                              </button>
                            ) : !active ? (
                              <span className="text-[9px] uppercase font-semibold text-emerald-700 dark:text-emerald-400">
                                inactive
                              </span>
                            ) : null}
                          </div>

                          <p className="text-[11px] leading-snug text-zinc-700 dark:text-zinc-300">
                            {atk.meta.reasoning || attacker?.meta.statement}
                          </p>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onFocusClaim(atk.attackerId)}
                              className="font-mono text-[10px] font-semibold px-1.5 py-0.2 rounded bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-indigo-400"
                            >
                              via {atk.attackerLabel}
                            </button>
                            <span className="font-mono text-[9.5px] text-zinc-400">
                              {atk.label}
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    {/* Agent / Author Margin Sidenotes */}
                    {(sec.marginNotes || []).map((note, nIdx) => {
                      const style = NOTE_KIND_STYLE[note.kind || "context"];
                      return (
                        <div
                          key={`mn-${nIdx}`}
                          className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${style.border}`}
                        >
                          <div className="flex items-center gap-1.5">
                            {style.icon}
                            <span
                              className={`text-[10.5px] font-semibold ${style.badge}`}
                            >
                              {note.label || style.label}
                            </span>
                          </div>
                          <p className="text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                            {note.body}
                          </p>
                          <MiniChips
                            claimIds={note.claimIds}
                            evidenceIds={note.evidenceIds}
                            claimById={claimById}
                            evById={evById}
                            whatIfSim={whatIfSim}
                            whatIfMode={whatIfMode}
                            onFocusClaim={onFocusClaim}
                            onFocusEvidence={onFocusEvidence}
                            onToggleWhatIfClaim={onToggleWhatIfClaim}
                          />
                        </div>
                      );
                    })}

                    {!hasMarginContent && (
                      <div className="hidden lg:flex items-center gap-1 text-[10px] text-zinc-400/70 italic px-1">
                        <Sparkles size={9} />
                        <span>No margin caveats</span>
                      </div>
                    )}
                  </aside>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {/* Paper-level backing evidence footer (if provided) */}
      {((spec.evidenceIds && spec.evidenceIds.length > 0) ||
        (spec.claimIds && spec.claimIds.length > 0)) && (
        <div className="pt-4 border-t border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between gap-2 flex-wrap text-[11px] text-zinc-400">
          <span>Paper-level sources:</span>
          <MiniChips
            claimIds={spec.claimIds}
            evidenceIds={spec.evidenceIds}
            claimById={claimById}
            evById={evById}
            whatIfSim={whatIfSim}
            whatIfMode={whatIfMode}
            onFocusClaim={onFocusClaim}
            onFocusEvidence={onFocusEvidence}
            onToggleWhatIfClaim={onToggleWhatIfClaim}
          />
        </div>
      )}
    </div>
  );
}
