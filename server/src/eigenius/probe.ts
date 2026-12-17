import crypto from "node:crypto";
import type {
  EigeniusNegativeControl,
  EigeniusPromotionRecord,
} from "../types.js";

// ---------------------------------------------------------------------------
// Eigon-JSON / EigenTT Term AST Helpers
// ---------------------------------------------------------------------------

export type EigenTerm = Record<string, unknown>;

const CORE_IS_A = "urn:eigenius:core:is_a";
const CORE_SHORT_NAME = "urn:eigenius:core:short_name";
const CORE_DESC = "urn:eigenius:core:description";
const PROP_KEY = "urn:eigenius:eigentt:proposition";
const GROUNDS_JUDGEMENT = "urn:eigenius:justification:grounds_judgement";
const JUDGEMENT_HOLDS = "urn:eigenius:eigentt:Judgement-holds";
const JUDGEMENT_LOGIC = "urn:eigenius:eigentt:Judgement-holds-logic";
const JUDGEMENT_TERM = "urn:eigenius:eigentt:Judgement-holds-term";
const JUDGEMENT_TYPE = "urn:eigenius:eigentt:Judgement-holds-type";
const LOGIC_KERNEL = "urn:eigenius:eigentt:logic_kernel";
const GROUNDS_IRI = "urn:eigenius:justification:Grounds";

const TERM_PI = "urn:eigenius:eigentt:Term-Pi";
const TERM_PI_NAME = "urn:eigenius:eigentt:Term-Pi-name";
const TERM_PI_DOM = "urn:eigenius:eigentt:Term-Pi-dom";
const TERM_PI_BODY = "urn:eigenius:eigentt:Term-Pi-body";

const TERM_APP = "urn:eigenius:eigentt:Term-App";
const TERM_APP_HEAD = "urn:eigenius:eigentt:Term-App-head";
const TERM_APP_ARG = "urn:eigenius:eigentt:Term-App-arg";

const TERM_VAR = "urn:eigenius:eigentt:Term-Var";
const TERM_VAR_NAME = "urn:eigenius:eigentt:Term-Var-name";

const TERM_CONST = "urn:eigenius:eigentt:Term-ConstRef";
const TERM_CONST_IRI = "urn:eigenius:eigentt:Term-ConstRef-iri";
const TERM_CONST_LEVELS = "urn:eigenius:eigentt:Term-ConstRef-levels";

const TERM_CTOR = "urn:eigenius:eigentt:Term-CtorApp";
const TERM_CTOR_DECL = "urn:eigenius:eigentt:Term-CtorApp-decl_iri";
const TERM_CTOR_NAME = "urn:eigenius:eigentt:Term-CtorApp-ctor_name";

const TERM_LIT_STR = "urn:eigenius:eigentt:Term-LitString";
const TERM_LIT_STR_VAL = "urn:eigenius:eigentt:Term-LitString-value";

function hasType(node: unknown, typeIri: string): boolean {
  if (!node || typeof node !== "object") return false;
  const isA = (node as Record<string, unknown>)[CORE_IS_A];
  return Array.isArray(isA) && isA.includes(typeIri);
}

export function shortIriName(iri: string): string {
  const colonIdx = iri.lastIndexOf(":");
  const slashIdx = iri.lastIndexOf("/");
  const hashIdx = iri.lastIndexOf("#");
  const idx = Math.max(colonIdx, slashIdx, hashIdx);
  return idx >= 0 && idx < iri.length - 1 ? iri.slice(idx + 1) : iri;
}

export function namespacePrefixOf(iri: string): string {
  const idx = iri.lastIndexOf(":");
  return idx >= 0 ? iri.slice(0, idx + 1) : "";
}

export function makeConstRef(iri: string): EigenTerm {
  return {
    [CORE_IS_A]: [TERM_CONST],
    [TERM_CONST_IRI]: iri,
    [TERM_CONST_LEVELS]: [],
  };
}

export function makeLitString(value: string): EigenTerm {
  return {
    [CORE_IS_A]: [TERM_LIT_STR],
    [TERM_LIT_STR_VAL]: value,
  };
}

export function makeCtorApp(declIri: string, ctorName: string): EigenTerm {
  return {
    [CORE_IS_A]: [TERM_CTOR],
    [TERM_CTOR_DECL]: declIri,
    [TERM_CTOR_NAME]: ctorName,
  };
}

export function makeApp(head: EigenTerm, arg: EigenTerm): EigenTerm {
  return {
    [CORE_IS_A]: [TERM_APP],
    [TERM_APP_HEAD]: head,
    [TERM_APP_ARG]: arg,
  };
}

export function makeGroundsDeclared(declIri: string, prop: EigenTerm): EigenTerm {
  return makeApp(
    makeApp(makeCtorApp(GROUNDS_IRI, "declared"), makeLitString(declIri)),
    prop
  );
}

export function makeGroundsInstantiate(argIri: string, inner: EigenTerm): EigenTerm {
  return makeApp(
    makeApp(makeCtorApp(GROUNDS_IRI, "instantiate"), makeConstRef(argIri)),
    inner
  );
}

export function makeGroundsApp(fnTerm: EigenTerm, argTerm: EigenTerm): EigenTerm {
  return makeApp(makeApp(makeCtorApp(GROUNDS_IRI, "app"), fnTerm), argTerm);
}

/** Substitute free Term-Var references using `env` (varName -> ConstRef IRI). */
export function substTerm(term: EigenTerm, env: Record<string, string>): EigenTerm {
  if (hasType(term, TERM_VAR)) {
    const name = String(term[TERM_VAR_NAME] ?? "");
    if (name && Object.prototype.hasOwnProperty.call(env, name)) {
      return makeConstRef(env[name]);
    }
    return term;
  }
  if (hasType(term, TERM_APP)) {
    return makeApp(
      substTerm(term[TERM_APP_HEAD] as EigenTerm, env),
      substTerm(term[TERM_APP_ARG] as EigenTerm, env)
    );
  }
  if (hasType(term, TERM_PI)) {
    const binderName = String(term[TERM_PI_NAME] ?? "");
    const nextEnv = binderName
      ? Object.fromEntries(Object.entries(env).filter(([k]) => k !== binderName))
      : env;
    return {
      [CORE_IS_A]: [TERM_PI],
      [TERM_PI_NAME]: binderName,
      [TERM_PI_DOM]: substTerm(term[TERM_PI_DOM] as EigenTerm, env),
      [TERM_PI_BODY]: substTerm(term[TERM_PI_BODY] as EigenTerm, nextEnv),
    };
  }
  return term;
}

/** Deterministic structural key for matching EigenTT proposition terms. */
export function canonicalTermKey(term: unknown): string {
  if (!term || typeof term !== "object") return String(term);
  const t = term as EigenTerm;
  if (hasType(t, TERM_CONST)) {
    return `C(${String(t[TERM_CONST_IRI] ?? "")})`;
  }
  if (hasType(t, TERM_VAR)) {
    return `V(${String(t[TERM_VAR_NAME] ?? "")})`;
  }
  if (hasType(t, TERM_LIT_STR)) {
    return `S(${JSON.stringify(String(t[TERM_LIT_STR_VAL] ?? ""))})`;
  }
  if (hasType(t, TERM_APP)) {
    return `A(${canonicalTermKey(t[TERM_APP_HEAD])},${canonicalTermKey(t[TERM_APP_ARG])})`;
  }
  if (hasType(t, TERM_PI)) {
    return `P(${String(t[TERM_PI_NAME] ?? "")}:${canonicalTermKey(t[TERM_PI_DOM])}->${canonicalTermKey(t[TERM_PI_BODY])})`;
  }
  return JSON.stringify(t);
}

/** Pretty-print an EigenTT Term-App / Term-Pi into readable `Pred(Arg1, Arg2)` syntax. */
export function formatTerm(term: unknown): string {
  if (!term || typeof term !== "object") return String(term ?? "");
  const t = term as EigenTerm;
  if (hasType(t, TERM_CONST)) {
    return shortIriName(String(t[TERM_CONST_IRI] ?? ""));
  }
  if (hasType(t, TERM_VAR)) {
    return String(t[TERM_VAR_NAME] ?? "?");
  }
  if (hasType(t, TERM_LIT_STR)) {
    return JSON.stringify(String(t[TERM_LIT_STR_VAL] ?? ""));
  }
  if (hasType(t, TERM_APP)) {
    const args: string[] = [];
    let cur: EigenTerm = t;
    while (hasType(cur, TERM_APP)) {
      args.unshift(formatTerm(cur[TERM_APP_ARG]));
      cur = cur[TERM_APP_HEAD] as EigenTerm;
    }
    const head = formatTerm(cur);
    return `${head}(${args.join(", ")})`;
  }
  if (hasType(t, TERM_PI)) {
    const name = String(t[TERM_PI_NAME] ?? "");
    const dom = formatTerm(t[TERM_PI_DOM]);
    const body = formatTerm(t[TERM_PI_BODY]);
    return name ? `∀ ${name}:${dom}. ${body}` : `${dom} → ${body}`;
  }
  return shortIriName(String(t["@id"] ?? ""));
}

/** Extract the head predicate IRI of a nested `Term-App` (e.g. `EligibleForHRT`). */
export function headPredicateIri(term: EigenTerm): string | null {
  let cur = term;
  while (hasType(cur, TERM_APP)) {
    cur = cur[TERM_APP_HEAD] as EigenTerm;
  }
  if (hasType(cur, TERM_CONST)) {
    return String(cur[TERM_CONST_IRI] ?? "") || null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Parsing Universal Rules & Baseline Conclusions
// ---------------------------------------------------------------------------

export interface ParsedRuleParam {
  name: string;
  domainIri: string;
  domainLabel: string;
}

export interface ParsedUniversalRule {
  params: ParsedRuleParam[];
  premises: EigenTerm[];
  conclusion: EigenTerm;
  formula: string;
}

export function parseUniversalRule(prop: EigenTerm): ParsedUniversalRule | null {
  const params: ParsedRuleParam[] = [];
  const premises: EigenTerm[] = [];
  let cur: EigenTerm = prop;

  // 1) Collect leading named ∀ binders (Term-Pi with non-empty name)
  while (hasType(cur, TERM_PI)) {
    const name = String(cur[TERM_PI_NAME] ?? "").trim();
    if (!name) break;
    const dom = cur[TERM_PI_DOM] as EigenTerm;
    if (!hasType(dom, TERM_CONST)) return null;
    const domainIri = String(dom[TERM_CONST_IRI] ?? "");
    if (!domainIri) return null;
    params.push({
      name,
      domainIri,
      domainLabel: shortIriName(domainIri),
    });
    cur = cur[TERM_PI_BODY] as EigenTerm;
  }

  if (params.length === 0) return null;

  // 2) Collect implication premises (Term-Pi with empty name)
  while (hasType(cur, TERM_PI)) {
    const name = String(cur[TERM_PI_NAME] ?? "").trim();
    if (name) return null; // unexpected interleaved binder
    premises.push(cur[TERM_PI_DOM] as EigenTerm);
    cur = cur[TERM_PI_BODY] as EigenTerm;
  }

  const binders = params.map(p => p.name).join(" ");
  const premStr = premises.map(p => formatTerm(p)).join(" → ");
  const conclStr = formatTerm(cur);
  const formula = premStr
    ? `∀ ${binders}. ${premStr} → ${conclStr}`
    : `∀ ${binders}. ${conclStr}`;

  return {
    params,
    premises,
    conclusion: cur,
    formula,
  };
}

export interface BaselineWitness {
  declIri: string;
  prop: EigenTerm;
}

export interface ParsedBaselineConclusion {
  ruleIri: string;
  ruleProp: EigenTerm;
  instantiatedArgs: string[];
  premiseWitnesses: Array<BaselineWitness | null>;
}

function parseGroundsDeclared(term: EigenTerm): BaselineWitness | null {
  // Grounds.declared(LitString(declIri), prop)
  if (!hasType(term, TERM_APP)) return null;
  const prop = term[TERM_APP_ARG] as EigenTerm;
  const inner = term[TERM_APP_HEAD] as EigenTerm;
  if (!hasType(inner, TERM_APP)) return null;
  const ctor = inner[TERM_APP_HEAD] as EigenTerm;
  const iriLit = inner[TERM_APP_ARG] as EigenTerm;
  if (
    !hasType(ctor, TERM_CTOR) ||
    ctor[TERM_CTOR_DECL] !== GROUNDS_IRI ||
    ctor[TERM_CTOR_NAME] !== "declared" ||
    !hasType(iriLit, TERM_LIT_STR)
  ) {
    return null;
  }
  const declIri = String(iriLit[TERM_LIT_STR_VAL] ?? "");
  if (!declIri) return null;
  return { declIri, prop };
}

/**
 * Unwinds a committed D89 `justification:Conclusion` whose `grounds_judgement` term
 * is `Grounds.app(..., Grounds.instantiate(arg_k, ..., Grounds.declared(ruleIri, ruleProp)))`.
 */
export function parseBaselineConclusion(
  conclusionResource: Record<string, unknown>
): ParsedBaselineConclusion | null {
  const j = conclusionResource[GROUNDS_JUDGEMENT] as EigenTerm | undefined;
  if (!j || !hasType(j, JUDGEMENT_HOLDS)) return null;
  let cur = j[JUDGEMENT_TERM] as EigenTerm | undefined;
  if (!cur) return null;

  const premiseWitnesses: Array<BaselineWitness | null> = [];
  // Unwind outer Grounds.app(fn, arg) applications (right-to-left -> unshift)
  while (hasType(cur, TERM_APP)) {
    const outerArg = cur[TERM_APP_ARG] as EigenTerm;
    const outerHead = cur[TERM_APP_HEAD] as EigenTerm;
    if (!hasType(outerHead, TERM_APP)) break;
    const ctor = outerHead[TERM_APP_HEAD] as EigenTerm;
    if (
      hasType(ctor, TERM_CTOR) &&
      ctor[TERM_CTOR_DECL] === GROUNDS_IRI &&
      ctor[TERM_CTOR_NAME] === "app"
    ) {
      premiseWitnesses.unshift(parseGroundsDeclared(outerArg));
      cur = outerHead[TERM_APP_ARG] as EigenTerm;
      continue;
    }
    break;
  }

  const instantiatedArgs: string[] = [];
  // Unwind Grounds.instantiate(ConstRef(argIri), inner) (outermost = last binder -> unshift)
  while (hasType(cur, TERM_APP)) {
    const inner = cur[TERM_APP_ARG] as EigenTerm;
    const outerHead = cur[TERM_APP_HEAD] as EigenTerm;
    if (!hasType(outerHead, TERM_APP)) break;
    const ctor = outerHead[TERM_APP_HEAD] as EigenTerm;
    const argRef = outerHead[TERM_APP_ARG] as EigenTerm;
    if (
      hasType(ctor, TERM_CTOR) &&
      ctor[TERM_CTOR_DECL] === GROUNDS_IRI &&
      ctor[TERM_CTOR_NAME] === "instantiate" &&
      hasType(argRef, TERM_CONST)
    ) {
      instantiatedArgs.unshift(String(argRef[TERM_CONST_IRI] ?? ""));
      cur = inner;
      continue;
    }
    break;
  }

  const ruleDecl = parseGroundsDeclared(cur);
  if (!ruleDecl || instantiatedArgs.length === 0) return null;

  return {
    ruleIri: ruleDecl.declIri,
    ruleProp: ruleDecl.prop,
    instantiatedArgs,
    premiseWitnesses,
  };
}

// ---------------------------------------------------------------------------
// Eigenius Streamable HTTP MCP Client (Zero Extra Dependencies)
// ---------------------------------------------------------------------------

export interface EigeniusConnectionConfig {
  url: string;
  token?: string;
}

export interface EigeniusHealthResult {
  configured: boolean;
  url: string;
  healthy: boolean;
  version?: string;
  layerCount?: string;
  resourceCount?: string;
  error?: string;
}

function getRowField(row: Record<string, unknown>, field: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, field)) return row[field];
  const suffix = `:row:${field}`;
  const key = Object.keys(row).find(k => k.endsWith(suffix));
  return key ? row[key] : undefined;
}

function parseMcpSseOrJson(raw: string, contentType: string): Record<string, unknown> {
  if (contentType.includes("text/event-stream") || raw.trimStart().startsWith("event:") || raw.trimStart().startsWith("data:")) {
    const lines = raw.split(/\r?\n/);
    let lastJson: Record<string, unknown> | null = null;
    for (const line of lines) {
      if (line.startsWith("data:")) {
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          lastJson = JSON.parse(payload) as Record<string, unknown>;
        } catch {
          // ignore non-json SSE lines
        }
      }
    }
    if (lastJson) return lastJson;
  }
  return JSON.parse(raw) as Record<string, unknown>;
}

export class EigeniusMcpClient {
  private readonly url: string;
  private readonly token?: string;
  private nextId = 1;

  constructor(config: EigeniusConnectionConfig) {
    this.url = config.url.trim();
    this.token = config.token?.trim() || undefined;
  }

  async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let resp: Response;
    try {
      resp = await fetch(this.url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: this.nextId++,
          method: "tools/call",
          params: { name, arguments: args },
        }),
        signal: controller.signal,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Could not reach Eigenius MCP at ${this.url}: ${msg}`);
    } finally {
      clearTimeout(timer);
    }

    const raw = await resp.text();
    if (!resp.ok) {
      throw new Error(`Eigenius MCP HTTP ${resp.status}: ${raw.slice(0, 240)}`);
    }

    const envelope = parseMcpSseOrJson(raw, resp.headers.get("content-type") || "");
    if (envelope.error) {
      const errObj = envelope.error as { message?: string };
      throw new Error(errObj.message || JSON.stringify(envelope.error));
    }
    const result = envelope.result as
      | { content?: Array<{ type?: string; text?: string }>; isError?: boolean }
      | undefined;
    const text = result?.content?.find(c => typeof c.text === "string")?.text ?? "";
    if (result?.isError) {
      throw new Error(text || "Eigenius MCP tool returned an error");
    }
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return { raw: text } as unknown as T;
    }
  }

  async health(): Promise<{
    healthy: boolean;
    version?: string;
    layerCount?: string;
    resourceCount?: string;
  }> {
    return this.callTool("eigenius_health", {});
  }

  async inspect(
    iri: string,
    branch = "main"
  ): Promise<{ found: boolean; iri: string; resource?: Record<string, unknown> }> {
    return this.callTool("eigenius_inspect", { iri, branch });
  }

  async query(
    eigenql: string,
    branch = "main"
  ): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number }> {
    return this.callTool("eigenius_query", { eigenql, branch });
  }

  async load(args: {
    json: string;
    branch: string;
    autoCommit: boolean;
    policy: "reject" | "cascadeTombstone";
    maxViolations?: number;
  }): Promise<{
    success?: boolean;
    errors?: Array<{
      resourceIri?: string;
      propertyIri?: string;
      rule?: string;
      message?: string;
      severity?: string;
    }>;
    totalViolations?: number;
  }> {
    return this.callTool("eigenius_load", args);
  }
}

// ---------------------------------------------------------------------------
// Public Probe Schema & Execution API
// ---------------------------------------------------------------------------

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

export async function introspectPromotionRule(
  client: EigeniusMcpClient,
  promotion: EigeniusPromotionRecord
): Promise<EigeniusRuleProbeSchema> {
  const branch = promotion.branch || "main";
  const inspected = await client.inspect(promotion.resourceIri, branch);
  if (!inspected.found || !inspected.resource) {
    return {
      probeable: false,
      reason: `Resource ${shortIriName(promotion.resourceIri)} was not found on branch "${branch}".`,
      promotionId: promotion.id,
      branch,
      params: [],
      premises: [],
    };
  }

  const baseline = parseBaselineConclusion(inspected.resource);
  if (!baseline) {
    return {
      probeable: false,
      reason:
        "This promotion does not use a universally quantified (∀) Grounds.instantiate rule.",
      promotionId: promotion.id,
      branch,
      params: [],
      premises: [],
    };
  }

  const parsedRule = parseUniversalRule(baseline.ruleProp);
  if (!parsedRule || parsedRule.params.length !== baseline.instantiatedArgs.length) {
    return {
      probeable: false,
      reason: "Could not align ∀ binders with instantiated baseline arguments.",
      promotionId: promotion.id,
      branch,
      params: [],
      premises: [],
    };
  }

  // Fetch all typed axioms on this branch to populate dropdown options per parameter class
  const axiomRows = await client.query(
    [
      `MATCH "urn:eigenius:eigentt:Axiom"(?a) {`,
      `  "urn:eigenius:core:short_name": ?name,`,
      `  "urn:eigenius:eigentt:axiom_statement": ?stmt`,
      `}`,
      `RETURN [] { iri: ?a, name: ?name, stmt: ?stmt }`,
    ].join("\n"),
    branch
  );

  const ruleNs = namespacePrefixOf(baseline.ruleIri);
  const optionsByDomain = new Map<string, EigeniusRuleParamOption[]>();

  for (const row of axiomRows.rows || []) {
    const iri = String(getRowField(row, "iri") ?? "");
    const name = String(getRowField(row, "name") ?? shortIriName(iri));
    const stmt = getRowField(row, "stmt") as EigenTerm | undefined;
    if (!iri || !stmt || !hasType(stmt, TERM_CONST)) continue;
    if (ruleNs && !iri.startsWith(ruleNs)) continue;
    const domainIri = String(stmt[TERM_CONST_IRI] ?? "");
    if (!domainIri) continue;
    const list = optionsByDomain.get(domainIri) || [];
    if (!list.some(o => o.iri === iri)) {
      list.push({ iri, label: name || shortIriName(iri) });
    }
    optionsByDomain.set(domainIri, list);
  }

  // Fetch rule metadata (short_name / description) for crisp UI title
  const ruleInspected = await client.inspect(baseline.ruleIri, branch);
  const ruleLabel = String(
    ruleInspected.resource?.[CORE_SHORT_NAME] || shortIriName(baseline.ruleIri)
  );

  const params: EigeniusRuleParam[] = parsedRule.params.map((p, idx) => {
    const baselineArgIri = baseline.instantiatedArgs[idx];
    const opts = [...(optionsByDomain.get(p.domainIri) || [])];
    if (!opts.some(o => o.iri === baselineArgIri)) {
      opts.unshift({ iri: baselineArgIri, label: shortIriName(baselineArgIri) });
    }
    opts.sort((a, b) => a.label.localeCompare(b.label));
    return {
      name: p.name,
      domainIri: p.domainIri,
      domainLabel: p.domainLabel,
      baselineArgIri,
      options: opts,
    };
  });

  const conclPred = headPredicateIri(parsedRule.conclusion);

  return {
    probeable: true,
    promotionId: promotion.id,
    branch,
    ruleIri: baseline.ruleIri,
    ruleLabel,
    formula:
      typeof ruleInspected.resource?.[CORE_DESC] === "string"
        ? (ruleInspected.resource[CORE_DESC] as string)
        : parsedRule.formula,
    conclusionPredicate: conclPred ? shortIriName(conclPred) : undefined,
    params,
    premises: parsedRule.premises.map((p, index) => ({
      index,
      formula: formatTerm(p),
    })),
  };
}

/**
 * Pure builder for the sentinel-guarded dry-run batch `[probeConclusion, dryrunSentinel]`.
 * Exported for deterministic unit testing.
 */
export function buildProbeDryRunBatch(opts: {
  probeIri: string;
  sentinelIri: string;
  ruleIri: string;
  ruleProp: EigenTerm;
  parsedRule: ParsedUniversalRule;
  argsByParam: Record<string, string>;
  declarationsByPropKey: Map<string, { iri: string; prop: EigenTerm }>;
  baselineWitnesses: Array<BaselineWitness | null>;
}): {
  batch: Array<Record<string, unknown>>;
  attemptedClaim: string;
  premiseChecks: EigeniusPremiseCheck[];
} {
  const {
    probeIri,
    sentinelIri,
    ruleIri,
    ruleProp,
    parsedRule,
    argsByParam,
    declarationsByPropKey,
    baselineWitnesses,
  } = opts;

  const conclInst = substTerm(parsedRule.conclusion, argsByParam);
  const attemptedClaim = formatTerm(conclInst);

  // Start with Grounds.declared(ruleIri, ruleProp)
  let term: EigenTerm = makeGroundsDeclared(ruleIri, ruleProp);

  // Wrap with Grounds.instantiate(arg, ...) in binder order
  for (const p of parsedRule.params) {
    const argIri = argsByParam[p.name];
    if (!argIri) {
      throw new Error(`Missing argument for parameter "${p.name}"`);
    }
    term = makeGroundsInstantiate(argIri, term);
  }

  // Match each instantiated premise against committed declarations;
  // fall back to the baseline witness so Eigenius NbE produces the exact
  // `unification mismatch: supplied ≠ expected` diagnostic!
  const premiseChecks: EigeniusPremiseCheck[] = [];
  for (let i = 0; i < parsedRule.premises.length; i++) {
    const premInst = substTerm(parsedRule.premises[i], argsByParam);
    const key = canonicalTermKey(premInst);
    const exact = declarationsByPropKey.get(key);
    if (exact) {
      term = makeGroundsApp(term, makeGroundsDeclared(exact.iri, exact.prop));
      premiseChecks.push({
        index: i,
        expected: formatTerm(premInst),
        matched: true,
        witnessIri: exact.iri,
        supplied: formatTerm(exact.prop),
      });
    } else {
      const base = baselineWitnesses[i];
      if (base) {
        term = makeGroundsApp(term, makeGroundsDeclared(base.declIri, base.prop));
        premiseChecks.push({
          index: i,
          expected: formatTerm(premInst),
          matched: false,
          witnessIri: base.declIri,
          supplied: formatTerm(base.prop),
        });
      } else {
        // No baseline witness either — cite a missing declaration IRI with the expected prop
        // so the kernel still rejects cleanly with TermIllTyped.
        const missingDeclIri = `${namespacePrefixOf(ruleIri)}missing_witness_p${i}`;
        term = makeGroundsApp(term, makeGroundsDeclared(missingDeclIri, premInst));
        premiseChecks.push({
          index: i,
          expected: formatTerm(premInst),
          matched: false,
        });
      }
    }
  }

  const probeConclusion: Record<string, unknown> = {
    "@id": probeIri,
    [CORE_IS_A]: ["urn:eigenius:justification:Conclusion"],
    [CORE_SHORT_NAME]: `Probe_${shortIriName(probeIri)}`,
    [GROUNDS_JUDGEMENT]: {
      [CORE_IS_A]: [JUDGEMENT_HOLDS],
      [JUDGEMENT_LOGIC]: LOGIC_KERNEL,
      [JUDGEMENT_TYPE]: makeApp(makeConstRef(GROUNDS_IRI), conclInst),
      [JUDGEMENT_TERM]: term,
    },
  };

  // Sentinel resource guarantees `policy: "reject"` always aborts the commit so the
  // branch is never mutated even when `probeConclusion` passes the NbE kernel!
  const sentinel: Record<string, unknown> = {
    "@id": sentinelIri,
    [CORE_IS_A]: ["urn:eigenius:justification:Conclusion"],
    [CORE_SHORT_NAME]: "CharmDec_DryRun_Sentinel",
    [GROUNDS_JUDGEMENT]: {
      [CORE_IS_A]: [JUDGEMENT_HOLDS],
      [JUDGEMENT_LOGIC]: LOGIC_KERNEL,
      [JUDGEMENT_TYPE]: makeConstRef("urn:eigenius:charmdec:probe:DryRunAbortSentinel"),
      [JUDGEMENT_TERM]: makeConstRef("urn:eigenius:charmdec:probe:DryRunAbortSentinel"),
    },
  };

  return {
    batch: [probeConclusion, sentinel],
    attemptedClaim,
    premiseChecks,
  };
}

function extractMismatchFromKernelError(
  errorText: string
): { expected?: string; supplied?: string } {
  const idx = errorText.indexOf("≠");
  if (idx === -1) return {};
  const leftRaw = errorText.slice(0, idx).trim();
  const rightRaw = errorText.slice(idx + 1).trim();
  const marker = "unification mismatch:";
  const markerIdx = leftRaw.toLowerCase().lastIndexOf(marker);
  const supplied = (
    markerIdx !== -1 ? leftRaw.slice(markerIdx + marker.length) : leftRaw
  ).trim();
  const expected = rightRaw.split(/\r?\n/)[0]?.trim();
  return {
    ...(expected ? { expected } : {}),
    ...(supplied ? { supplied } : {}),
  };
}

/**
 * Executes a non-mutating live Eigenius NbE kernel check for a user-selected parameter assignment.
 */
export async function runEigeniusRuleProbe(
  client: EigeniusMcpClient,
  promotion: EigeniusPromotionRecord,
  argsByParam: Record<string, string>
): Promise<EigeniusRuleProbeResult> {
  const branch = promotion.branch || "main";
  const inspected = await client.inspect(promotion.resourceIri, branch);
  if (!inspected.found || !inspected.resource) {
    throw new Error(
      `Promoted conclusion ${shortIriName(promotion.resourceIri)} not found on branch "${branch}".`
    );
  }
  const baseline = parseBaselineConclusion(inspected.resource);
  if (!baseline) {
    throw new Error("Promotion does not carry a Grounds.instantiate ∀ rule.");
  }
  const parsedRule = parseUniversalRule(baseline.ruleProp);
  if (!parsedRule) {
    throw new Error("Could not parse universal rule proposition.");
  }

  const ruleInspected = await client.inspect(baseline.ruleIri, branch);
  const ruleLabel = String(
    ruleInspected.resource?.[CORE_SHORT_NAME] || shortIriName(baseline.ruleIri)
  );

  // Fill any omitted param with its baseline value
  const resolvedArgs: Record<string, string> = {};
  parsedRule.params.forEach((p, idx) => {
    resolvedArgs[p.name] = argsByParam[p.name] || baseline.instantiatedArgs[idx];
  });

  // Query all committed justification:Declaration resources in the namespace
  const declRows = await client.query(
    [
      `MATCH "urn:eigenius:justification:Declaration"(?d) {`,
      `  "urn:eigenius:eigentt:proposition": ?prop`,
      `}`,
      `RETURN [] { iri: ?d, prop: ?prop }`,
    ].join("\n"),
    branch
  );

  const ruleNs = namespacePrefixOf(baseline.ruleIri);
  const declarationsByPropKey = new Map<string, { iri: string; prop: EigenTerm }>();
  for (const row of declRows.rows || []) {
    const iri = String(getRowField(row, "iri") ?? "");
    const prop = getRowField(row, "prop") as EigenTerm | undefined;
    if (!iri || !prop) continue;
    if (ruleNs && !iri.startsWith(ruleNs)) continue;
    const key = canonicalTermKey(prop);
    if (!declarationsByPropKey.has(key)) {
      declarationsByPropKey.set(key, { iri, prop });
    }
  }

  const probeUid = crypto.randomUUID().slice(0, 8);
  const probeIri = `urn:eigenius:charmdec:probe:case_${probeUid}`;
  const sentinelIri = `urn:eigenius:charmdec:probe:sentinel_${probeUid}`;

  const { batch, attemptedClaim, premiseChecks } = buildProbeDryRunBatch({
    probeIri,
    sentinelIri,
    ruleIri: baseline.ruleIri,
    ruleProp: baseline.ruleProp,
    parsedRule,
    argsByParam: resolvedArgs,
    declarationsByPropKey,
    baselineWitnesses: baseline.premiseWitnesses,
  });

  const loadResult = await client.load({
    json: JSON.stringify(batch),
    branch,
    autoCommit: true,
    policy: "reject",
    maxViolations: 25,
  });

  const probeErrors = (loadResult.errors || []).filter(
    e => e.resourceIri === probeIri
  );

  if (probeErrors.length === 0) {
    return {
      verdict: "holds",
      attemptedClaim,
      ruleIri: baseline.ruleIri,
      ruleLabel,
      branch,
      args: resolvedArgs,
      premiseChecks,
    };
  }

  const primaryErr =
    probeErrors.find(e => e.rule === "TermIllTyped") || probeErrors[0];
  const kernelRule = primaryErr.rule || "TermIllTyped";
  const kernelError = primaryErr.message || "Rejected by Eigenius kernel";
  const parsedMismatch = extractMismatchFromKernelError(kernelError);
  const firstUnmatched = premiseChecks.find(p => !p.matched);

  const expected = firstUnmatched?.expected || parsedMismatch.expected;
  const supplied = firstUnmatched?.supplied || parsedMismatch.supplied;

  const argLabels = parsedRule.params
    .map(p => shortIriName(resolvedArgs[p.name]))
    .join(" · ");

  const suggestedGuardrail: EigeniusNegativeControl = {
    id: `PROBE_${probeUid}`,
    label: argLabels,
    attemptedClaim,
    violation: firstUnmatched
      ? `Tested ${attemptedClaim}, but no committed evidence satisfies ${firstUnmatched.expected}.`
      : `Tested ${attemptedClaim}; rejected by Eigenius NbE kernel.`,
    ...(expected ? { expected } : {}),
    ...(supplied ? { supplied } : {}),
    significance: `Live kernel stress test confirming ${ruleLabel} blocks this combination.`,
    kernelRule,
    kernelError,
    resourceIri: probeIri,
    rejected: true,
  };

  return {
    verdict: "blocked",
    attemptedClaim,
    ruleIri: baseline.ruleIri,
    ruleLabel,
    branch,
    args: resolvedArgs,
    premiseChecks,
    kernelRule,
    kernelError,
    expected,
    supplied,
    suggestedGuardrail,
  };
}
