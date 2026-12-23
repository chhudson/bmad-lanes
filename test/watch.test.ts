/**
 * How this provider's `watch` (ADR 0013) reads GitHub: the list of open pull requests with their checks,
 * against a fake on 127.0.0.1, and what it says when it cannot read something.
 *
 * Not in the conformance suite, whose own cases are in `acceptance/watch.test.ts`: another provider need
 * not have a GitHub side.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { WatchOutput } from "../src/contract.ts";
import { openPulls } from "../src/github.ts";
import { FakeGitHub, type FakePull, type FakeRun, type FakeStatus } from "./support/fake-github.ts";
import { BRANCH, T, type TicketKey } from "./support/fixture.ts";
import { expectFailure, expectOk, expectRefused, explain, lanes, startLanes, type Running } from "./support/lanes.ts";
import { sleep } from "./support/proc.ts";
import { World, type Checkout } from "./support/world.ts";

const TIMEOUT = { timeout: 180_000 };

interface Scene {
  w: World;
  fake: FakeGitHub;
  a: Checkout;
  pull: FakePull;
}

/** Lane A has landed 2.1, which opened its pull request on the fake. */
async function scene(t: TestContext, ticket: TicketKey = T.totals): Promise<Scene> {
  const w = await World.create();
  t.after(() => w.dispose());
  const fake = new FakeGitHub("acme", "shop");
  await fake.start();
  t.after(() => fake.stop());
  Object.assign(w.env, fake.env());
  fake.tipOf = (branch) => spawnSync("git", ["rev-parse", `refs/heads/${branch}`], { cwd: w.origin, encoding: "utf8", env: w.env }).stdout.trim();
  const a = await land(w, "agent-a", ticket, "app/cart.ts");
  const pull = fake.pulls[0];
  assert.ok(pull);
  return { w, fake, a, pull };
}

async function land(w: World, name: string, ticket: TicketKey, file: string): Promise<Checkout> {
  const lane = await w.lane(name);
  expectOk(await lane.lanes("claim", ticket), "claim");
  await lane.build(ticket, { [file]: `export const by = "${name}";\n` });
  expectOk(await lane.lanes("land"), "land");
  return lane;
}

function watching(t: TestContext, lane: Checkout, env: Record<string, string> = {}): Running {
  const r = startLanes(lane.dir, { ...lane.world.env, LANES_WATCH_EVERY: "1", ...env }, ["watch"]);
  t.after(() => r.kill());
  return r;
}

/** Resolves once `fake` has been asked `more` times for the pull requests, with `watch` still waiting. */
async function asked(r: Running, fake: FakeGitHub, more: number, why: string): Promise<void> {
  const want = fake.lists.length + more;
  while (fake.lists.length < want) {
    if (r.ended()) assert.fail(`${why}: watch should go on waiting, but ${explain(await r.done)}`);
    await sleep(100);
  }
}

async function news(r: Running): Promise<WatchOutput> {
  return expectOk(await r.done, "watch");
}

/** Merges as GitHub does: main moves, and the pull request is no longer open. */
async function merge(s: Scene): Promise<void> {
  await s.w.merge(BRANCH[T.totals]);
  s.pull.state = "closed";
}

/** The world's environment with a git first on PATH that runs `script`, then the real git with the same arguments. */
async function standInGit(w: World, script: string): Promise<Record<string, string>> {
  const real = (await w.owner.git("--exec-path")).trim();
  const bin = join(w.root, "stand-in-git");
  await mkdir(bin);
  await writeFile(join(bin, "git"), `#!/bin/sh\n${script}\nexec "${real}/git" "$@"\n`);
  await chmod(join(bin, "git"), 0o755);
  return { PATH: `${bin}${delimiter}${w.env["PATH"] ?? ""}` };
}

test("watch: a merge is merged, with everything read, whether GitHub closes the pull request before or after", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.pull.checks = [{ name: "test", conclusion: "SUCCESS" }];
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "nothing has happened");
  await merge(s);
  const out = await news(r);
  assert.equal(out.news, "merged");
  assert.deepEqual(out.unread, []);
});

test("watch: a pull request merged after main was read, and before GitHub answered, is merged and not closed", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.fake.beforeNextChecks = () => merge(s);
  const out = await news(watching(t, s.a));
  assert.equal(s.fake.beforeNextChecks, undefined, "the merge did happen during a round");
  assert.equal(out.news, "merged");
});

test("watch: a pull request closed without a merge is closed, and main was read again first", TIMEOUT, async (t) => {
  const s = await scene(t);
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "nothing has happened");
  s.pull.state = "closed";
  const before = s.fake.lists.length;
  const out = await news(r);
  assert.equal(out.news, "closed");
  assert.equal(out.claim.state, "expired", "as status reads the claim");
  assert.ok(s.fake.lists.length >= before + 2, "it looked twice: a host can close a pull request before its merge shows on main");
});

test("watch: a pull request closed and opened again is not closed, and neither is one that merges later", TIMEOUT, async (t) => {
  const s = await scene(t);
  const r = watching(t, s.a, { LANES_WATCH_EVERY: "2" });
  await asked(r, s.fake, 1, "nothing has happened");
  s.pull.state = "closed";
  await asked(r, s.fake, 1, "closed, as seen once");
  s.pull.state = "open";
  await asked(r, s.fake, 1, "opened again before the second look");
  s.fake.beforeNextChecks = () => merge(s);
  assert.equal((await news(r)).news, "merged");
});

test("watch: a fork's pull request from a branch of the same name is not the lane's", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.pull.state = "closed";
  const fork = s.fake.addPull(BRANCH[T.totals], false, "someone/shop");
  fork.checks = [{ name: "test", conclusion: "FAILURE" }];
  assert.equal((await news(watching(t, s.a))).news, "closed");
});

test("watch: names the checks that failed on the newest commit, and waits on a cancelled one and on a new commit's", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.pull.checks = [
    { name: "test", conclusion: "FAILURE" },
    { name: "ticket gate", workflow: "lanes", conclusion: "SUCCESS" },
    { name: "lint", conclusion: "CANCELLED" },
  ];
  const failed = await news(watching(t, s.a));
  assert.equal(failed.news, "checks-failed");
  assert.deepEqual(failed.checks, ["test"]);
  assert.equal(failed.claim.state, "landing");
  assert.deepEqual(failed.unread, []);

  s.pull.checks = [{ name: "test", conclusion: "CANCELLED" }, { name: "ticket gate", conclusion: "SUCCESS" }];
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "a cancelled check is no failure to fix");

  // The lane lands a fix. For a moment GitHub still lists the old commit, with its failed check.
  s.pull.oid = s.fake.tipOf(BRANCH[T.totals]);
  await s.a.write("app/cart.ts", 'export const by = "agent-a, fixed";\n');
  await s.a.commitAll("Fix the test");
  expectOk(await s.a.lanes("land"), "land");
  s.pull.checks = [{ name: "test", conclusion: "FAILURE" }];
  await asked(r, s.fake, 2, "the failure is an older commit's");

  delete s.pull.oid;
  s.pull.checks = [];
  await asked(r, s.fake, 2, "no check has started on the new commit");
  s.pull.checks = [{ name: "test", status: "QUEUED", startedAt: null }, { name: "ticket gate" }];
  await asked(r, s.fake, 2, "the new commit's checks run");
  s.pull.checks = [{ name: "test", conclusion: "SUCCESS" }, { name: "ticket gate", conclusion: "FAILURE" }];
  assert.deepEqual((await news(r)).checks, ["ticket gate"]);
});

test("watch: failed, timed out and could not start are failures; every other end of a check, and none yet, is waited on", TIMEOUT, async (t) => {
  const s = await scene(t);
  const quiet: Array<FakeRun | FakeStatus> = [
    ...["SUCCESS", "NEUTRAL", "SKIPPED", "CANCELLED", "STALE", "ACTION_REQUIRED", "A_LATER_ADDITION"].map((conclusion) => ({ name: `run ${conclusion}`, conclusion })),
    ...["REQUESTED", "QUEUED", "IN_PROGRESS", "WAITING", "PENDING"].map((status) => ({ name: `run ${status}`, status })),
    ...["SUCCESS", "PENDING", "EXPECTED"].map((state) => ({ context: `status ${state}`, state })),
  ];
  s.pull.checks = quiet;
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "none of these is a failure");
  s.pull.checks = [
    ...quiet,
    ...["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"].map((conclusion) => ({ name: `run ${conclusion}`, conclusion })),
    ...["FAILURE", "ERROR"].map((state) => ({ context: `status ${state}`, state })),
  ];
  assert.deepEqual((await news(r)).checks, ["run FAILURE", "run TIMED_OUT", "run STARTUP_FAILURE", "status FAILURE", "status ERROR"]);
});

test("watch: of a check that ran more than once on a commit, the newest run counts", TIMEOUT, async (t) => {
  const s = await scene(t);
  const early = "2026-12-23T12:00:00Z";
  const late = "2026-12-23T12:30:00Z";
  s.pull.checks = [
    { name: "test", conclusion: "SUCCESS", startedAt: late },
    { name: "test", conclusion: "FAILURE", startedAt: early },
    // Running again: a run that is only queued has no start yet.
    { name: "ticket gate", conclusion: "FAILURE", startedAt: early },
    { name: "ticket gate", status: "QUEUED", startedAt: null },
  ];
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "each failure has a newer run");

  s.pull.checks = [
    { name: "test", conclusion: "FAILURE", startedAt: late },
    { name: "test", conclusion: "SUCCESS", startedAt: early },
    // Other checks that share the name: another event's, another workflow's and another app's.
    { name: "build", event: "push", conclusion: "FAILURE", startedAt: early },
    { name: "build", event: "pull_request", conclusion: "SUCCESS", startedAt: late },
    { name: "lint", workflow: "CI", conclusion: "FAILURE", startedAt: early },
    { name: "lint", workflow: "Nightly", conclusion: "SUCCESS", startedAt: late },
    { name: "scan", app: "scanner", conclusion: "FAILURE", startedAt: early },
    { name: "scan", app: "other-scanner", conclusion: "SUCCESS", startedAt: late },
    { name: "scan", app: "third-scanner", conclusion: "FAILURE", startedAt: early },
  ];
  assert.deepEqual((await news(r)).checks, ["test", "build", "lint", "scan"]);
});

test("watch: a conflict comes before a failed check, since landing again runs every check again", TIMEOUT, async (t) => {
  const s = await scene(t);
  const b = await land(s.w, "agent-b", T.badge, "app/cart.ts");
  await merge(s);
  const own = s.fake.pulls.find((p) => p.head.ref === BRANCH[T.badge]);
  assert.ok(own);
  own.checks = [{ name: "ticket gate", conclusion: "FAILURE" }];
  const out = await news(watching(t, b));
  assert.equal(out.news, "conflict");
  assert.deepEqual(out.conflicts, ["app/cart.ts"]);
  assert.deepEqual(out.unread, []);
});

test("watch: asks once an interval, goes on while origin and GitHub fail, says so once on stderr, then has its news", TIMEOUT, async (t) => {
  const s = await scene(t);
  const outage = join(s.w.root, "origin-is-out");
  const limits = join(s.w.root, "limits");
  const git = await standInGit(s.w, `case " $* " in *" fetch "*) echo "$GIT_HTTP_LOW_SPEED_LIMIT byte/s for $GIT_HTTP_LOW_SPEED_TIME s" > ${JSON.stringify(limits)}; if [ -e ${JSON.stringify(outage)} ]; then echo "fatal: unable to access origin" >&2; exit 128; fi ;; esac`);
  const r = watching(t, s.a, { LANES_WATCH_EVERY: "2", ...git });
  await asked(r, s.fake, 2, "nothing has happened");

  for (let round = 0; round < 2; round++) {
    s.fake.failNext.set("POST /graphql", 502);
    await asked(r, s.fake, 1, "GitHub answers 502");
  }
  await asked(r, s.fake, 1, "GitHub is back");

  const before = s.fake.lists.length;
  await writeFile(outage, "");
  await sleep(5_000);
  assert.ok(!r.ended(), "origin is out for two rounds");
  assert.equal(await readFile(limits, "utf8"), "1 byte/s for 60 s\n", "git gives up on an origin that has gone silent, or one fetch could wait for good");
  await rm(outage);
  assert.ok(s.fake.lists.length <= before + 1, "a round that cannot reach origin goes no further");
  await asked(r, s.fake, 1, "origin is back");

  const at = s.fake.lists.map((x) => x.at);
  for (const [i, x] of at.slice(1).entries()) assert.ok(x - (at[i] ?? 0) >= 2_000, `rounds ${i} and ${i + 1} are ${x - (at[i] ?? 0)} ms apart`);

  s.pull.checks = [{ name: "test", conclusion: "FAILURE" }];
  const done = await r.done;
  assert.deepEqual(expectOk(done, "watch").checks, ["test"]);
  assert.deepEqual(expectOk(done, "watch").unread, [], "it could read everything when it last asked");
  const said = done.stderr.trim().split("\n");
  assert.equal(said.length, 4, `one line when each goes, one when it is back:\n${done.stderr}`);
  assert.match(said[0] ?? "", /cannot read the pull request.*502/);
  assert.match(said[1] ?? "", /pull request.*again/);
  assert.match(said[2] ?? "", /cannot reach origin/);
  assert.match(said[3] ?? "", /origin.*again/);
});

test("watch: a GitHub answer cut off half way is an outage like any other", TIMEOUT, async (t) => {
  const s = await scene(t);
  const r = watching(t, s.a);
  await asked(r, s.fake, 1, "nothing has happened");
  s.fake.cutNext = true;
  await asked(r, s.fake, 3, "one answer was cut off");
  assert.equal(s.fake.cutNext, false);
  assert.match(r.stderr(), /cannot read the pull request.*\n.*again/);
  await merge(s);
  assert.equal((await news(r)).news, "merged");
});

test("watch: a plan it cannot read on a new main is read again, and ends the wait only when it stays that way", TIMEOUT, async (t) => {
  const s = await scene(t);
  await land(s.w, "agent-c", T.contract, "app/pricing.ts");
  // uv resolves tickets.py's one dependency again for each new main, so it can fail for want of PyPI.
  const out = join(s.w.root, "pypi-is-out");
  const uv = spawnSync("sh", ["-c", "command -v uv"], { encoding: "utf8" }).stdout.trim();
  const bin = join(s.w.root, "stand-in-uv");
  await mkdir(bin);
  await writeFile(join(bin, "uv"), `#!/bin/sh\nif [ -e ${JSON.stringify(out)} ]; then echo "error: Failed to fetch: https://pypi.org/simple/pyyaml/" >&2; exit 2; fi\nexec ${JSON.stringify(uv)} "$@"\n`);
  await chmod(join(bin, "uv"), 0o755);
  const r = watching(t, s.a, { PATH: `${bin}${delimiter}${s.w.env["PATH"] ?? ""}` });
  await asked(r, s.fake, 1, "nothing has happened");

  const said = async (what: RegExp) => {
    while (!what.test(r.stderr())) {
      if (r.ended()) assert.fail(explain(await r.done));
      await sleep(100);
    }
  };
  await writeFile(out, "");
  await s.w.merge(BRANCH[T.contract]);
  await said(/cannot tell which tickets of initiative-shop have landed.*pyyaml/);
  const lists = s.fake.lists.length;
  await sleep(2_500);
  assert.equal(s.fake.lists.length, lists, "it does not go on to closed without having read main");
  await rm(out);
  await said(/plan on main can be read again/);

  await writeFile(out, "");
  await s.w.squash(BRANCH[T.totals]); // behind main by now, which is the gate's business and not this test's
  s.pull.state = "closed";
  assert.match(expectFailure(await r.done, "error").message, /cannot tell which tickets of initiative-shop have landed/, "somebody has to hear of it in the end");
});

test("watch: when the lane goes on to another ticket, says that nothing watches the first one's pull request", TIMEOUT, async (t) => {
  const s = await scene(t);
  const r = watching(t, s.a);
  await asked(r, s.fake, 1, "nothing has happened");
  expectOk(await s.a.lanes("claim", T.badge), "claim");
  assert.match(expectRefused(await r.done, "watch", "no-claim").message, /gone on to initiative-shop 2\.2.*nothing watches.*2\.1/);
});

test("watch: with no interval set it asks once a minute, and refuses one it cannot read", TIMEOUT, async (t) => {
  const s = await scene(t);
  const r = startLanes(s.a.dir, s.w.env, ["watch"]);
  t.after(() => r.kill());
  await asked(r, s.fake, 1, "nothing has happened");
  await sleep(8_000);
  assert.ok(!r.ended());
  assert.equal(s.fake.lists.length, 1, "one round in the first eight seconds");
  // A timer holds 24.8 days at most, and one set for longer goes off at once.
  for (const bad of ["0", "-1", "soon", "1.5", "2147484"]) {
    assert.match(expectFailure(await lanes(s.a.dir, { ...s.w.env, LANES_WATCH_EVERY: bad }, ["watch"]), "error").message, /LANES_WATCH_EVERY/, bad);
  }
});

test("watch: with no host and a git too old to test a conflict, tells of the merge and of what it could not read", TIMEOUT, async (t) => {
  const s = await scene(t);
  // --attr-source came in git 2.41. An older git says so and exits 129.
  const old = await standInGit(s.w, 'for arg in "$@"; do case "$arg" in --attr-source*) echo "unknown option: $arg" >&2; exit 129 ;; esac; done');
  const r = watching(t, s.a, { LANES_HOST: "none", ...old });
  while (!/conflict/.test(r.stderr())) {
    if (r.ended()) assert.fail(explain(await r.done));
    await sleep(100);
  }
  await merge(s);
  const out = await news(r);
  assert.equal(out.news, "merged");
  assert.deepEqual(out.unread, ["pull-request", "checks", "conflicts"]);
});

test("watch: says that it could not read every check when GitHub lists more than one answer holds", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.fake.checksSize = 2;
  s.pull.checks = [{ name: "a", conclusion: "FAILURE" }, { name: "b", conclusion: "SUCCESS" }, { name: "c", conclusion: "SUCCESS" }];
  const failed = await news(watching(t, s.a));
  assert.deepEqual([failed.checks, failed.unread], [["a"], ["checks"]], "a failure it did see is still news");

  s.pull.checks = ["a", "b", "c"].map((name) => ({ name, conclusion: "SUCCESS" }));
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "nothing it can see has failed");
  await merge(s);
  assert.deepEqual((await news(r)).unread, ["checks"]);
});

test("watch: a pull request merged during a round keeps what the round before could not read", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.fake.checksSize = 1;
  s.pull.checks = ["a", "b"].map((name) => ({ name, conclusion: "SUCCESS" }));
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "nothing it can see has failed");
  s.fake.beforeNextChecks = () => merge(s);
  const out = await news(r);
  assert.deepEqual([out.news, out.unread], ["merged", ["checks"]]);
});

test("watch: checks the token may not read are said, and are not read as no checks", TIMEOUT, async (t) => {
  const s = await scene(t);
  s.pull.checks = [{ name: "test", conclusion: "FAILURE" }];
  s.fake.withhold = "all";
  const r = watching(t, s.a);
  await asked(r, s.fake, 2, "the pull request is open, and that much it can read");
  assert.match(r.stderr(), /cannot read every check of the pull request/);
  s.fake.withhold = "runs";
  await asked(r, s.fake, 2, "still no check it can read");
  s.pull.state = "closed";
  const out = await news(r);
  assert.deepEqual([out.news, out.unread], ["closed", ["checks"]]);
});

test("watch: in a lane that may not write the snapshot cache, leaves no snapshot of main behind while it waits", TIMEOUT, async (t) => {
  const s = await scene(t);
  await land(s.w, "agent-c", T.contract, "app/pricing.ts");
  await s.w.merge(BRANCH[T.contract]); // a main no snapshot has been made of
  // As the lane policy closes the cache, so that lanes makes a snapshot of its own in TMPDIR.
  const cache = join(s.w.owner.dir, ".git", "lanes", "snapshots");
  await rm(cache, { recursive: true, force: true });
  await mkdir(cache, { mode: 0o500 });
  const tmp = join(s.w.root, "tmp");
  await mkdir(tmp);
  const r = watching(t, s.a, { TMPDIR: tmp });
  await asked(r, s.fake, 1, "nothing has happened");
  // Its session can close at any time, which ends it with a signal and runs no cleanup.
  r.kill();
  await r.done;
  assert.deepEqual((await readdir(tmp)).filter((n) => n.startsWith("bmad-lanes-")), []);
});

test("watch: a lane whose ticket another lane took over has lost it, until that lane's work merges", TIMEOUT, async (t) => {
  const s = await scene(t);
  const r = watching(t, s.a);
  await asked(r, s.fake, 1, "nothing has happened");
  s.pull.state = "closed";
  const b = await s.w.lane("agent-b");
  // Sooner or later: closed if watch looked twice before the claim, lost if after. Then only lost.
  expectOk(await b.lanes("claim", T.totals), "claim");
  const first = await r.done;
  if (first.code === 0) assert.equal(expectOk(first, "watch").news, "closed");
  else expectRefused(first, "watch", "lost");
  assert.match(expectRefused(await s.a.lanes("watch"), "watch", "lost").message, /agent-b/);

  await b.write("app/cart.ts", 'export const by = "agent-b";\n');
  await b.commitAll("Finish it");
  expectOk(await b.lanes("land"), "land");
  await s.w.merge(BRANCH[T.totals]);
  assert.equal(expectOk(await s.a.lanes("watch"), "watch").news, "merged", "the ticket is built on main, whoever built it");
});

test("github: the open pull requests come with draft flag, newest commit and checks, page by page or for one branch", async (t) => {
  const fake = new FakeGitHub("acme", "shop");
  await fake.start();
  t.after(() => fake.stop());
  fake.pageSize = 2;
  fake.tipOf = (branch) => `tip-of-${branch}`;
  for (const [i, branch] of ["one", "two", "three", "four", "five"].entries()) fake.addPull(branch, i === 1);
  fake.addPull("six", false, "someone/shop");
  fake.pulls[2]!.state = "closed";
  fake.pulls[0]!.checks = [
    { name: "ok", conclusion: "SUCCESS" },
    { name: "neutral", conclusion: "NEUTRAL" },
    { name: "skipped", conclusion: "SKIPPED" },
    { name: "stopped", conclusion: "CANCELLED" },
    { name: "stale", conclusion: "STALE" },
    { name: "asks", conclusion: "ACTION_REQUIRED" },
    { name: "runs" },
    { context: "deploy", state: "ERROR" },
  ];
  const gh = { api: fake.api, graphql: fake.graphql, owner: "acme", repo: "shop", token: "test-token" };

  const all = await openPulls(gh);
  assert.deepEqual(all.map((p) => [p.branch, p.draft, p.head]), [
    ["one", false, "tip-of-one"],
    ["two", true, "tip-of-two"],
    ["four", false, "tip-of-four"],
    ["five", false, "tip-of-five"],
  ], "every page, without the closed one and the fork's");
  assert.equal(all[0]?.url, fake.pulls[0]?.html_url);
  assert.deepEqual(all[0]?.checks, [
    { name: "ok", state: "passed" },
    { name: "neutral", state: "skipped" },
    { name: "skipped", state: "skipped" },
    { name: "stopped", state: "cancelled" },
    { name: "stale", state: "cancelled" },
    { name: "asks", state: "pending" },
    { name: "runs", state: "pending" },
    { name: "deploy", state: "failed" },
  ]);
  assert.deepEqual([all[0]?.allChecks, all[1]?.checks, all[1]?.allChecks], [true, [], true]);
  assert.equal(fake.lists[0]?.headers["authorization"], "Bearer test-token");

  const asked = fake.lists.length;
  assert.deepEqual((await openPulls(gh, "four")).map((p) => p.branch), ["four"]);
  assert.equal(fake.lists.length, asked + 1, "one request for one branch");
  await assert.rejects(openPulls({ ...gh, repo: "gone" }), /Could not resolve to a Repository/, "GitHub answers 200 to a query it could not answer");
});
