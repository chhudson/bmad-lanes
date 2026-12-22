/**
 * A lane's id carries the machine's name, and macOS takes that name from the network when none is
 * set, so it can change while a lane holds a claim. The lane keeps its claim all the same: the
 * worktree records the claim commit it wrote, and that says whose the claim is.
 */

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { T } from "./support/fixture.ts";
import { expectOk, expectRefused } from "./support/lanes.ts";
import { sleep } from "./support/proc.ts";
import { World } from "./support/world.ts";

const TIMEOUT = { timeout: 120_000 };

/** From here on, every `lanes` in this world sees a machine of this name. */
async function renameMachine(w: World, name: string): Promise<void> {
  const patch = join(w.root, `hostname-${name}.mjs`);
  await writeFile(patch, `import os from "node:os";\nimport { syncBuiltinESMExports } from "node:module";\nos.hostname = () => ${JSON.stringify(name)};\nsyncBuiltinESMExports();\n`);
  w.env["NODE_OPTIONS"] = `--import=${patch}`;
}

test("claim: a lane whose machine changed its name still holds its ticket, and can claim it again", TIMEOUT, async (t) => {
  const w = await World.create();
  t.after(() => w.dispose());
  await renameMachine(w, "home-network");
  const [a, b] = await Promise.all([w.lane("agent-a"), w.lane("agent-b")]);
  const first = expectOk(await a.lanes("claim", T.contract), "claim");
  assert.match(first.claim.lane, /@home-network\/agent-a$/);

  await renameMachine(w, "office-network");
  assert.equal(expectOk(await a.lanes("heartbeat"), "heartbeat").claim.ticket, T.contract);
  const again = expectOk(await a.lanes("claim", T.contract), "claim");
  assert.equal(again.takeover, null, "it is the lane's own claim");
  assert.match(again.claim.lane, /@office-network\/agent-a$/);
  assert.equal(again.claim.generation, first.claim.generation + 1);
  assert.equal(again.lane.port, first.lane.port, "a server already listening keeps its port");

  // Another lane is refused, as ever: only the worktree that wrote the claim is its holder.
  expectRefused(await b.lanes("claim", T.contract), "claim", "held");
});

test("claim: a lane that takes its own lapsed claim back after a change of name takes over from nobody", TIMEOUT, async (t) => {
  const w = await World.create();
  t.after(() => w.dispose());
  await renameMachine(w, "home-network");
  const a = await w.lane("agent-a");
  expectOk(await a.lanes("claim", T.contract, "--ttl", "1"), "claim");
  await sleep(1500);
  await renameMachine(w, "office-network");
  assert.equal(expectOk(await a.lanes("claim", T.contract), "claim").takeover, null);
});
