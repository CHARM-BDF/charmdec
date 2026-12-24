import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_PROTOCOL_TEMPLATE,
  PROTOCOL_TEMPLATES,
  findProtocolTemplateById,
  templateToSavePayload,
} from "../src/lib/protocol-templates.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const registryPath = path.resolve(
  __dirname,
  "../../mcp-servers/registry.json"
);

describe("Starter protocol templates", () => {
  it("exposes unique IDs, unique names, non-empty params, and a valid default", () => {
    assert.ok(PROTOCOL_TEMPLATES.length >= 4);
    assert.equal(DEFAULT_PROTOCOL_TEMPLATE, PROTOCOL_TEMPLATES[0]);

    const ids = new Set<string>();
    const names = new Set<string>();
    for (const tpl of PROTOCOL_TEMPLATES) {
      assert.ok(tpl.id.trim().length > 0);
      assert.ok(tpl.name.trim().length > 0);
      assert.ok(tpl.description.trim().length > 0);
      assert.ok(tpl.tools.length > 0);
      assert.ok(tpl.params.length > 0);
      assert.ok(!ids.has(tpl.id), `Duplicate template id: ${tpl.id}`);
      assert.ok(!names.has(tpl.name.toLowerCase()), `Duplicate template name: ${tpl.name}`);
      ids.add(tpl.id);
      names.add(tpl.name.toLowerCase());

      assert.equal(findProtocolTemplateById(tpl.id), tpl);

      for (const p of tpl.params) {
        assert.ok(
          Object.prototype.hasOwnProperty.call(tpl.defaultParams, p.name),
          `Template ${tpl.id} missing defaultParams entry for "${p.name}"`
        );
      }

      const payload = templateToSavePayload(tpl);
      assert.equal(payload.name, tpl.name);
      assert.equal(payload.description, tpl.description);
      assert.equal(payload.sourceTs, tpl.sourceTs);
      assert.deepEqual(payload.params, tpl.params);
      assert.notEqual(payload.params, tpl.params);
    }
  });

  it("references only servers declared in mcp-servers/registry.json", () => {
    const registry = JSON.parse(fs.readFileSync(registryPath, "utf8")) as {
      servers: Record<string, unknown>;
    };
    const knownServers = new Set(Object.keys(registry.servers));

    for (const tpl of PROTOCOL_TEMPLATES) {
      for (const tool of tpl.tools) {
        const sep = tool.indexOf("__");
        assert.ok(sep > 0, `Tool "${tool}" in ${tpl.id} missing server__tool prefix`);
        const serverName = tool.slice(0, sep);
        assert.ok(
          knownServers.has(serverName),
          `Server "${serverName}" in template ${tpl.id} not declared in registry.json`
        );
        assert.ok(
          tpl.sourceTs.includes(`"${tool}"`),
          `Template ${tpl.id} declares tool "${tool}" but does not call it in sourceTs`
        );
      }
    }
  });

  it("keeps ctx.derive callbacks pure (no outer params closures) and exports run()", () => {
    for (const tpl of PROTOCOL_TEMPLATES) {
      assert.match(tpl.sourceTs, /export\s+async\s+function\s+run\s*\(/);
      const deriveIdx = tpl.sourceTs.indexOf("ctx.derive(");
      const claimIdx = tpl.sourceTs.indexOf("ctx.claim(");
      assert.ok(deriveIdx !== -1, `Template ${tpl.id} missing ctx.derive`);
      assert.ok(claimIdx > deriveIdx, `Template ${tpl.id} missing ctx.claim after derive`);
      const deriveBlock = tpl.sourceTs.slice(deriveIdx, claimIdx);
      assert.ok(
        !/\bparams\./.test(deriveBlock),
        `Template ${tpl.id} must not reference outer params inside ctx.derive`
      );
    }
  });
});
