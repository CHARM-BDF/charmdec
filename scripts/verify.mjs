import { execFileSync } from "node:child_process";
import { resolveLsRoot, resolveLscCli, resolveLsqCli } from "./tooling.mjs";

const cmd = process.argv[2] || "dafny";

function run(bin, args, extraEnv = {}) {
  execFileSync(bin, args, {
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
}

if (cmd === "dafny") {
  // Batches over LemmaScript-files.txt
  run(process.execPath, [resolveLscCli(), "check", "--backend=dafny"]);
} else if (cmd === "quint:emit") {
  const { runner, args } = resolveLsqCli();
  run(
    runner,
    [
      ...args,
      "check",
      "core/src/ledger.ts",
      "--out=specs/ledger.contracts.qnt",
      "--manifest=specs/contracts.manifest.json",
    ],
    { LEMMASCRIPT: resolveLsRoot() }
  );
} else if (cmd === "quint:tlc") {
  const { runner, args } = resolveLsqCli();
  run(runner, [
    ...args,
    "verify",
    "specs/protocol_exhaustive.qnt",
    "--main=protocol_exhaustive",
    "--invariant=Safety",
    "--verifier=tlc",
  ]);
} else if (cmd === "quint:mutate") {
  const { runner, args } = resolveLsqCli();
  run(
    runner,
    [
      ...args,
      "mutate",
      "core/src/ledger.ts",
      "--spec=specs/protocol.qnt",
      "--contracts=specs/ledger.contracts.qnt",
      "--invariant=Safety",
      "--fn=resolveEffectiveKind,computeLocalStatus,propagateClaimStatus",
      "--max-samples=200",
      "--seed=0xc4a1d",
    ],
    { LEMMASCRIPT: resolveLsRoot() }
  );
} else {
  console.error(`Unknown verify command: ${cmd}`);
  process.exit(1);
}
