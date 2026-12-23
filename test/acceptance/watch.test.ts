/**
 * ADR 0013: `watch` waits until there is news of the pull request a lane landed, prints it and exits.
 *
 * These cases need git and no host (LANES_HOST=none): a merge, a conflict, what `watch` could not read,
 * and what it refuses. A closed pull request and failed checks need a host that can tell, so this
 * provider's tests of them, against a fake GitHub, are in `test/watch.test.ts`.
 */

import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { CONTRACT_VERSION } from "../../src/contract.ts";
import { BRANCH, T, type TicketKey } from "../support/fixture.ts";
import { expectFailure, expectOk, expectRefused, explain, startLanes, type Running } from "../support/lanes.ts";
import { sleep } from "../support/proc.ts";
import { claimOf } from "../support/views.ts";
import { World, type Checkout } from "../support/world.ts";

const TIMEOUT = { timeout: 180_000 };

const TOTALS = { "app/cart.ts": 'export const cartLabel = "Cart (totals)";\n' };
const BADGE = { "app/cart.ts": 'export const cartLabel = "Cart (badge)";\n' };
const PRICES = { "app/pricing.ts": 'export const currency = "USD";\n' };

async function world(t: TestContext): Promise<World> {
  const w = await World.create();
  t.after(() => w.dispose());
  return w;
}

/** A lane that claims `ticket`, builds it with `edits` and lands it. */
async function landed(w: World, name: string, ticket: TicketKey, edits: Record<string, string>): Promise<Checkout> {
  const lane = await w.lane(name);
  expectOk(await lane.lanes("claim", ticket), "claim");
  await lane.build(ticket, edits);
  expectOk(await lane.lanes("land"), "land");
  return lane;
}

/** `lanes watch` in `lane`, asking once a second. */
function watching(t: TestContext, lane: Checkout): Running {
  const r = startLanes(lane.dir, { ...lane.world.env, LANES_WATCH_EVERY: "1" }, ["watch"]);
  t.after(() => r.kill());
  return r;
}

/** Fails if `watch` ends within `ms`: long enough for a few rounds. */
async function waits(r: Running, why: string, ms = 5_000): Promise<void> {
  await Promise.race([sleep(ms), r.done]);
  if (r.ended()) assert.fail(`${why}: watch should go on waiting, but ${explain(await r.done)}`);
}

test("watch: capabilities lists it, and the contract is still 1", TIMEOUT, async (t) => {
  const w = await world(t);
  const caps = expectOk(await w.owner.lanes("capabilities"), "capabilities");
  assert.ok((caps.verbs as string[]).includes("watch"));
  assert.equal(caps.contract, 1);
  assert.equal(CONTRACT_VERSION, 1);
});

test("watch: a lane with no claim, a claim it gave up, or one it still builds has nothing to watch", TIMEOUT, async (t) => {
  const w = await world(t);
  const a = await w.lane("agent-a");
  expectRefused(await a.lanes("watch"), "watch", "no-claim");

  expectOk(await a.lanes("claim", T.totals), "claim");
  const before = await w.remoteClaims();
  const held = expectRefused(await a.lanes("watch"), "watch", "no-claim");
  assert.match(held.message, /2\.1/, "it names the ticket");
  assert.deepEqual(await w.remoteClaims(), before);

  expectOk(await a.lanes("release"), "release");
  expectRefused(await a.lanes("watch"), "watch", "no-claim");
});

test("watch: tells of a merge that happens while it waits, not of main moving on, and changes no claim", TIMEOUT, async (t) => {
  const w = await world(t);
  const a = await landed(w, "agent-a", T.totals, TOTALS);
  await landed(w, "agent-c", T.contract, PRICES);
  const claims = await w.remoteClaims();
  const shown = claimOf(expectOk(await w.owner.lanes("status"), "status"), T.totals);

  const r = watching(t, a);
  await waits(r, "nothing has happened");
  await w.merge(BRANCH[T.contract]);
  await waits(r, "another ticket merged, and this branch is only behind main");
  assert.deepEqual(claimOf(expectOk(await w.owner.lanes("status"), "status"), T.totals), shown, "the claim's state, lease and generation");
  assert.deepEqual(await w.remoteClaims(), claims, "and nothing was written to origin");

  // The gate wants main in the branch first: the lane takes it in and lands again, as one does.
  await a.git("fetch", "-q", "origin", "main");
  await a.git("-c", "user.name=a", "-c", "user.email=a@example.invalid", "merge", "-q", "--no-edit", "origin/main");
  expectOk(await a.lanes("land"), "land");
  await waits(r, "the lane landed again");
  await w.merge(BRANCH[T.totals]);
  const out = expectOk(await r.done, "watch");
  assert.equal(out.news, "merged");
  assert.deepEqual([out.claim.ticket, out.claim.branch, out.claim.state], [T.totals, BRANCH[T.totals], "landed"]);
});

test("watch: tells of a merge that was there before the call", TIMEOUT, async (t) => {
  const w = await world(t);
  const a = await landed(w, "agent-a", T.totals, TOTALS);
  await w.merge(BRANCH[T.totals]);
  const out = expectOk(await a.lanes("watch"), "watch");
  assert.equal(out.news, "merged");
  assert.equal(out.claim.state, "landed");
});

test("watch: when another merge changes the same line, tells of the conflict with its file, and once it is cleared waits again", TIMEOUT, async (t) => {
  const w = await world(t);
  await landed(w, "agent-a", T.totals, TOTALS);
  const b = await landed(w, "agent-b", T.badge, BADGE);
  const first = watching(t, b);
  await waits(first, "each branch merges into main as it is now");
  await w.merge(BRANCH[T.totals]);
  const out = expectOk(await first.done, "watch");
  assert.equal(out.news, "conflict");
  assert.deepEqual(out.conflicts, ["app/cart.ts"]);
  assert.deepEqual([out.claim.ticket, out.claim.state], [T.badge, "landing"]);
  assert.deepEqual([...out.unread].sort(), ["checks", "pull-request"], "with no host, neither can be read, and that is said");

  await b.git("fetch", "-q", "origin", "main");
  await b.gitRun("-c", "user.name=b", "-c", "user.email=b@example.invalid", "merge", "--no-edit", "origin/main");
  await b.write("app/cart.ts", 'export const cartLabel = "Cart (totals, badge)";\n');
  await b.commitAll("Take in 2.1");
  expectOk(await b.lanes("land"), "land");
  const second = watching(t, b);
  await waits(second, "the conflict is cleared");
  await w.merge(BRANCH[T.badge]);
  assert.equal(expectOk(await second.done, "watch").news, "merged");
});

test("watch: fails when origin cannot be reached at first, and waits through an outage after that", TIMEOUT, async (t) => {
  const w = await world(t);
  const a = await landed(w, "agent-a", T.totals, TOTALS);
  const away = `${w.origin}.away`;
  await rename(w.origin, away);
  expectFailure(await a.lanes("watch"), "unreachable");
  await rename(away, w.origin);

  const r = watching(t, a);
  await waits(r, "nothing has happened");
  await rename(w.origin, away);
  await waits(r, "origin is gone for a while");
  await rename(away, w.origin);
  await w.merge(BRANCH[T.totals]);
  assert.equal(expectOk(await r.done, "watch").news, "merged");
});
