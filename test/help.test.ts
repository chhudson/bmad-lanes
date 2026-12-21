/**
 * Not in the conformance suite: this provider's `lanes --help`. Help is plain text for a person,
 * outside the contract, so an add-on provider need not have it. A verb lanes does not know still
 * gets one JSON object and exit 2, as the contract fixes.
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT, VERBS } from "../src/contract.ts";
import { VERSION } from "../src/package-info.ts";
import { REPO_ROOT } from "./support/paths.ts";
import { run } from "./support/proc.ts";

const LANES = join(REPO_ROOT, "src", "cli.ts");

function lanes(...args: string[]) {
  return run(process.execPath, [LANES, ...args], { cwd: REPO_ROOT });
}

for (const flag of ["--help", "-h"]) {
  test(`help: lanes ${flag} prints its usage as text, naming every verb of the contract, and exits 0`, async () => {
    const r = await lanes(flag);
    assert.equal(r.code, EXIT.ok, r.stdout + r.stderr);
    assert.throws(() => JSON.parse(r.stdout), "help is text, not a JSON object");
    assert.match(r.stdout, new RegExp(`^lanes, from bmad-lanes ${VERSION.replaceAll(".", "\\.")}`), "it names the version");
    for (const verb of VERBS) {
      assert.match(r.stdout, new RegExp(`^  ${verb}\\b`, "m"), `help lists ${verb}`);
    }
    assert.match(r.stdout, /AGENTS\.md/, "it points to the Lanes section");
  });
}

for (const given of [[], ["teleport"]]) {
  test(`help: lanes ${given.length ? given.join(" ") : "with no verb"} exits 2 with one JSON object that points to --help`, async () => {
    const r = await lanes(...given);
    assert.equal(r.code, EXIT.unsupported, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout) as { ok: boolean; verb: string; reason: string; message: string };
    assert.equal(out.ok, false);
    assert.equal(out.reason, "unsupported");
    assert.equal(out.verb, given[0] ?? "");
    assert.match(out.message, /lanes --help/);
  });
}
