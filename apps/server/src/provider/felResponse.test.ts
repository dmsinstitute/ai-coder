// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as FelResponse from "./felResponse.ts";

// A stand-in for World_Model/tools/fel_response.py: accepts replies whose lines all end with a period.
const FAKE_CHECKER = `
import json, sys
request = json.load(sys.stdin)
if request["operation"] == "context":
    print(json.dumps({"ok": True, "examples": [{"text": "battery_1 is safe."}]}))
else:
    lines = [l for l in request["text"].splitlines() if l.strip()]
    bad = [n for n, l in enumerate(lines) if not l.endswith(".")]
    print(json.dumps({"ok": not bad and bool(lines), "errors": [{"statement": n, "code": "FEL_NO_PARSE", "reason": "no word pattern fits this sentence"} for n in bad]}))
`;

const tools = () => {
  const folder = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "fel-response-test-"));
  NodeFs.writeFileSync(NodePath.join(folder, "fel_response.py"), FAKE_CHECKER);
  return { worldModelPath: "/wm", toolsPath: folder };
};

describe("FelResponse", () => {
  it.effect("publishes a well-formed reply unchanged", () =>
    Effect.gen(function* () {
      const text = "battery_1 is safe.\nThe voltage of battery_1 is at most 16.8 V.";
      expect(yield* FelResponse.enforce(tools(), text)).toBe(text);
    }),
  );

  it.effect("replaces a reply that is not FEL with the checker's problems and quotes it", () =>
    Effect.gen(function* () {
      const shown = yield* FelResponse.enforce(tools(), "battery_1 is safe.\nSure, happy to help");
      expect(shown).toContain("withheld");
      expect(shown).toContain("line 2: FEL_NO_PARSE: no word pattern fits this sentence");
      expect(shown).toContain("> Sure, happy to help");
    }),
  );

  it.effect("withholds the reply when the checker cannot run", () =>
    Effect.gen(function* () {
      const folder = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "fel-response-test-"));
      NodeFs.writeFileSync(NodePath.join(folder, "fel_response.py"), "import sys\nsys.exit(3)\n");
      const fel = { worldModelPath: "/wm", toolsPath: folder };
      const shown = yield* FelResponse.enforce(fel, "battery_1 is safe.");
      expect(shown).toContain("could not run");
    }),
  );

  it.effect("tells the model the rules, with reference sentences", () =>
    Effect.gen(function* () {
      const told = yield* FelResponse.instructions(tools());
      expect(told).toContain("one sentence per line");
      expect(told).toContain("battery_1 is safe.");
    }),
  );
});
