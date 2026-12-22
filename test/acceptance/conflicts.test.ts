/**
 * ADR 0010: `status`, and `heartbeat` for the lane's own claim, say when a landed branch no longer
 * merges into main. `conflicts` on a `landing` claim lists the files, is empty when the branch
 * merges, and is null when the provider could not tell. No other claim has it, and no other verb
 * gives it: `support/shapes.ts` checks that on every output the whole suite sees.
 */

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Claim } from "../../src/contract.ts";
import { BRANCH, T, type TicketKey } from "../support/fixture.ts";
import { expectOk, expectRefused } from "../support/lanes.ts";
import { sleep, type RunResult } from "../support/proc.ts";
import { claimOf } from "../support/views.ts";
import { race, World, type Checkout } from "../support/world.ts";

const TIMEOUT = { timeout: 180_000 };

const TOTALS = { "app/cart.ts": 'export const cartLabel = "Cart (totals)";\n' };
const BADGE = { "app/cart.ts": 'export const cartLabel = "Cart (badge)";\n' };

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

/** The claim on `ticket` as `lanes status` in `from` gives it. */
async function statusOf(from: Checkout, ticket: TicketKey): Promise<Claim> {
  const claim = claimOf(expectOk(await from.lanes("status"), "status"), ticket);
  assert.ok(claim, `status lists the claim on ${ticket}`);
  return claim;
}

/** The lane's own claim as its `lanes heartbeat` gives it. */
async function beat(lane: Checkout): Promise<Claim> {
  return expectOk(await lane.lanes("heartbeat"), "heartbeat").claim;
}

async function mergeMain(lane: Checkout): Promise<RunResult> {
  await lane.git("fetch", "-q", "origin", "main");
  return lane.gitRun("-c", `user.name=${lane.name}`, "-c", `user.email=${lane.name}@example.invalid`, "merge", "--no-edit", "origin/main");
}

test("conflicts: from building to landed again, a lane's claim says when its branch conflicts with main, in which file, and when that is cleared", TIMEOUT, async (t) => {
  const w = await world(t);
  const b = await w.lane("agent-b");
  expectOk(await b.lanes("claim", T.badge), "claim");
  await b.build(T.badge, BADGE);
  assert.equal((await beat(b)).state, "held");
  assert.ok(!("conflicts" in (await beat(b))), "a lane that is still building has nothing to test");
  assert.ok(!("conflicts" in (await statusOf(w.owner, T.badge))), "and status says nothing of it either");

  await landed(w, "agent-a", T.totals, TOTALS);
  expectOk(await b.lanes("land"), "land");
  assert.deepEqual((await statusOf(w.owner, T.totals)).conflicts, [], "each merges into main as it is now, whatever they do to each other");
  assert.deepEqual((await statusOf(w.owner, T.badge)).conflicts, []);
  assert.deepEqual((await beat(b)).conflicts, []);

  await w.merge(BRANCH[T.totals]);
  const conflicting = await statusOf(w.owner, T.badge);
  assert.deepEqual(conflicting.conflicts, ["app/cart.ts"], "2.1 changed the same line, and landed first");
  assert.equal(conflicting.state, "landing", "a conflict does not end the claim");
  assert.deepEqual((await beat(b)).conflicts, ["app/cart.ts"], "heartbeat runs the same test");
  const merged = await statusOf(w.owner, T.totals);
  assert.equal(merged.state, "landed");
  assert.ok(!("conflicts" in merged), "work that is on main has nothing left to merge");

  // The verbs that hand out work are as they were: the ticket stays taken, and no claim they print says more.
  const { claimed } = expectOk(await w.owner.lanes("ready"), "ready");
  assert.equal(claimed.find((c) => c.ticket === T.badge)?.claim.state, "landing");
  assert.equal(expectRefused(await w.owner.lanes("claim", T.badge), "claim", "held").holder?.state, "landing");

  assert.notEqual((await mergeMain(b)).code, 0, "git finds the conflict in the lane too");
  await b.write("app/cart.ts", 'export const cartLabel = "Cart (totals, badge)";\n');
  await b.commitAll("Take in 2.1");
  assert.deepEqual((await statusOf(w.owner, T.badge)).conflicts, ["app/cart.ts"], "the branch on origin is the one tested, and it has not moved yet");
  expectOk(await b.lanes("land"), "land");
  assert.deepEqual((await statusOf(w.owner, T.badge)).conflicts, []);
  assert.deepEqual((await beat(b)).conflicts, []);
});

test("conflicts: calls at once in the conflicting lane all name the file, and change neither its checkout, its index nor its claim", TIMEOUT, async (t) => {
  const w = await world(t);
  await landed(w, "agent-a", T.totals, TOTALS);
  const b = await landed(w, "agent-b", T.badge, BADGE);
  await w.merge(BRANCH[T.totals]);
  // Work somebody has started on the very file that conflicts: one edit staged, one not.
  await b.write("app/pricing.ts", 'export const currency = "GBP";\n');
  await b.git("add", "app/pricing.ts");
  await b.write("app/cart.ts", "// half an edit\n");
  const lane = async () => ({
    head: await b.head(),
    branch: await b.branch(),
    index: await b.git("ls-files", "--stage"),
    status: await b.git("status", "--porcelain"),
    cart: await b.read("app/cart.ts"),
    pricing: await b.read("app/pricing.ts"),
  });
  const before = { lane: await lane(), claims: await w.remoteClaims() };

  // An agent's heartbeat, its session's hook and a person's status can all run in one worktree.
  const beats = Array.from({ length: 4 }, () => async () => beat(b));
  const statuses = Array.from({ length: 4 }, () => async () => statusOf(b, T.badge));
  const claims = await race([...beats, ...statuses]);
  claims.forEach((c, i) => assert.deepEqual(c.conflicts, ["app/cart.ts"], `call ${i} of ${claims.length}`));
  assert.equal(new Set(claims.map((c) => c.generation)).size, 1, "the claim's generation does not move");

  assert.deepEqual(await lane(), before.lane);
  assert.deepEqual(await w.remoteClaims(), before.claims, "nothing was written to a claim on origin");
});

test("conflicts: a landed branch that is behind main but merges reports an empty list", TIMEOUT, async (t) => {
  const w = await world(t);
  await landed(w, "agent-a", T.totals, TOTALS);
  const c = await landed(w, "agent-c", T.contract, { "app/pricing.ts": 'export const currency = "USD";\n' });
  await w.merge(BRANCH[T.totals]);
  expectRefused(await w.gate(BRANCH[T.contract]), "gate", "gate"); // behind main, so the gate waits for it
  assert.deepEqual((await statusOf(w.owner, T.contract)).conflicts, []);
  assert.deepEqual((await beat(c)).conflicts, []);
});

test("conflicts: a file only merge=union would merge is reported, though git merges it in the lane", TIMEOUT, async (t) => {
  const w = await world(t);
  // GitHub reads no .gitattributes when it merges (ADR 0010), so its answer is the one to give.
  const deferred = "_bmad-output/initiative-shop/deferred-work.md";
  await w.owner.write(".gitattributes", "deferred-work.md merge=union\n");
  await w.owner.write(deferred, "# Deferred work\n");
  await w.owner.commitAll("Deferred work merges by union");
  await w.owner.git("push", "-q", "--no-verify", "origin", "main");
  await landed(w, "agent-a", T.contract, { [deferred]: "# Deferred work\n- deferred by agent-a\n" });
  const b = await landed(w, "agent-b", T.badge, { ...BADGE, [deferred]: "# Deferred work\n- deferred by agent-b\n" });
  await w.merge(BRANCH[T.contract]);

  assert.deepEqual((await statusOf(w.owner, T.badge)).conflicts, [deferred]);
  assert.deepEqual((await beat(b)).conflicts, [deferred]);

  const merged = await mergeMain(b);
  assert.equal(merged.code, 0, `in the lane, union merges it: ${merged.stdout}${merged.stderr}`);
  assert.match(await b.read(deferred), /agent-a[\s\S]*agent-b|agent-b[\s\S]*agent-a/);
  expectOk(await b.lanes("land"), "land");
  assert.deepEqual((await statusOf(w.owner, T.badge)).conflicts, [], "merging main in settled it without help");
});

test("conflicts: a landed branch that is gone from origin reads null, never clean, and every claim is still listed", TIMEOUT, async (t) => {
  const w = await world(t);
  await landed(w, "agent-a", T.totals, TOTALS);
  const b = await landed(w, "agent-b", T.badge, BADGE);
  const c = await landed(w, "agent-c", T.contract, { "app/pricing.ts": 'export const currency = "USD";\n' });
  await w.merge(BRANCH[T.totals]);
  await w.owner.git("push", "-q", "--no-verify", "origin", "--delete", BRANCH[T.contract]);

  const { claims } = expectOk(await w.owner.lanes("status"), "status");
  assert.deepEqual(claims.map((x) => [x.ticket, x.state]), [[T.contract, "landing"], [T.totals, "landed"], [T.badge, "landing"]]);
  assert.equal(claims.find((x) => x.ticket === T.contract)?.conflicts, null);
  assert.deepEqual(claims.find((x) => x.ticket === T.badge)?.conflicts, ["app/cart.ts"], "the others are still tested");
  assert.equal((await beat(c)).conflicts, null);
  assert.deepEqual((await beat(b)).conflicts, ["app/cart.ts"]);
});

test("conflicts: a claim that is held, or has lapsed, has no such field", TIMEOUT, async (t) => {
  const w = await world(t);
  const [a, b] = await Promise.all([w.lane("agent-a"), w.lane("agent-b")]);
  expectOk(await a.lanes("claim", T.totals, "--ttl", "1"), "claim");
  await a.build(T.totals, TOTALS);
  await a.push(); // its branch is on origin, so there would be something to test
  expectOk(await b.lanes("claim", T.badge), "claim");
  await sleep(1_500);
  const lapsed = await statusOf(w.owner, T.totals);
  assert.equal(lapsed.state, "expired");
  assert.ok(!("conflicts" in lapsed));
  const held = await statusOf(w.owner, T.badge);
  assert.equal(held.state, "held");
  assert.ok(!("conflicts" in held));
});
