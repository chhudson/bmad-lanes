/**
 * What `bmad-lanes install` tells BMAD 7, checked with BMAD's own resolver: the rules section of
 * `_bmad/custom/rules.toml`, and the `.gitattributes` line that lets lanes merge BMAD's shared
 * `deferred-work.md` without a conflict.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { REPO_ROOT } from "./support/paths.ts";
import { check, run } from "./support/proc.ts";
import { World, type Checkout } from "./support/world.ts";

const TIMEOUT = { timeout: 180_000 };
const RESOLVE = join("_bmad", "scripts", "resolve_customization.py");

async function installed(t: TestContext): Promise<{ w: World; o: Checkout }> {
  const w = await World.create();
  t.after(() => w.dispose());
  const r = await run(process.execPath, [join(REPO_ROOT, "src", "bmad-lanes.ts"), "install", "--json"], { cwd: w.owner.dir, env: w.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return { w, o: w.owner };
}

interface Checked {
  errors: unknown[];
  warnings: Array<{ rule?: string; message?: string }>;
}

async function resolve(o: Checkout, skill: string, ...extra: string[]): Promise<Record<string, unknown>> {
  const out = await check("uv", ["run", "--quiet", RESOLVE, "--skill", join(".claude", "skills", skill), "--project-root", o.dir, ...extra], {
    cwd: o.dir,
    env: o.world.env,
  });
  return JSON.parse(out) as Record<string, unknown>;
}

function surface(resolved: Record<string, unknown>, name: "workflow" | "agent"): Record<string, unknown> {
  return (resolved[name] ?? {}) as Record<string, unknown>;
}

test("rules: BMAD's resolver accepts the section for every installed skill, with no errors or warnings", TIMEOUT, async (t) => {
  const { o } = await installed(t);
  // Every skill BMAD lets a project customise: the ones that ship a customize.toml.
  const skills = (await readdir(join(o.dir, ".claude", "skills"))).filter((s) => existsSync(join(o.dir, ".claude", "skills", s, "customize.toml")));
  assert.ok(skills.length > 15, `found ${skills.length} skills`);
  for (const skill of skills) {
    const c = (await resolve(o, skill, "--check")) as unknown as Checked;
    assert.deepEqual(c.errors, [], `${skill}: errors`);
    assert.deepEqual(c.warnings, [], `${skill}: warnings`);
  }
});

test("rules: the old build skills still resolve with the lanes instructions, and land without asking", TIMEOUT, async (t) => {
  const { o } = await installed(t);

  const auto = surface(await resolve(o, "bmad-build-auto"), "workflow");
  assert.match(String(auto["on_complete"]), /\.lanes\/lanes land/);
  assert.match(JSON.stringify(auto["activation_steps_append"]), /\.lanes\/lanes claim <ref>/);
  // A heartbeat that fails could not check the lane's claim: since 1.1.0 that includes a tickets.py
  // that cannot run, which 1.0.3 read as "holds a landing claim" (lanes-todo, 2026-12-17).
  assert.match(
    JSON.stringify(auto["activation_steps_append"]),
    /If heartbeat exits with a code other than 0 or 3, lanes could not check this lane's claim: HALT with status `blocked` and blocking condition `lanes: <its message>`/,
    "the activation check says what to do when heartbeat fails",
  );
  const autoFacts = JSON.stringify(auto["persistent_facts"]);
  assert.match(autoFacts, /\.lanes\/lanes ready/, "the shared facts reach it");
  assert.match(autoFacts, /\.lanes\/lanes heartbeat/, "and its own renewal fact, from a second rule");
  // Step 12 (F8): "at the start of each step" was read as "before most commands", 13 renewals in
  // 30 minutes. The fact asks for the budget instead (ADR 0005).
  assert.match(autoFacts, /at least every 10 minutes/, "the renewal fact states the budget");
  assert.doesNotMatch(autoFacts, /at the start of each step, run/, "and no longer asks for a renewal at every step");

  const build = surface(await resolve(o, "bmad-build"), "workflow");
  // A ticket outside the active initiative, such as one in the backlog, is claimed where it was found.
  for (const steps of [auto["activation_steps_append"], build["activation_steps_append"]]) {
    assert.match(JSON.stringify(steps), /`--initiative <folder>` when `tickets\.py find` needed the ticket's folder/);
  }
  for (const [skill, facts] of [["bmad-build-auto", autoFacts], ["bmad-build", JSON.stringify(build["persistent_facts"])]] as const) {
    projectRules(skill, facts);
  }
  assert.match(JSON.stringify(build["activation_steps_append"]), /--human/, "an interactive build is a person's claim");
  // #111: the person's build had no word for a heartbeat that fails, which since 1.1.0 includes
  // exit 1 when lanes cannot check the claim. It stops for the user, where the agent's build halts.
  assert.match(
    JSON.stringify(build["activation_steps_append"]),
    /If heartbeat exits with a code other than 0 or 3, lanes could not check this lane's claim: tell the user what lanes said and stop until they decide/,
    "the person's activation check says what to do when heartbeat fails",
  );
  landsWithoutAsking("bmad-build", String(build["on_complete"]));
});

/**
 * ADR 0006: test-first and the lane's port are the project's rules, for every skill that builds, not
 * habits of one person's own settings.
 */
function projectRules(skill: string, facts: string): void {
  assert.match(facts, /test first/i, `${skill}: the test-first rule`);
  assert.match(facts, /watch it fail/, `${skill}: a test is seen failing before the code`);
  // ADR 0007: a lane bmad-lanes start opens has its port in LANES_PORT, which comes first.
  assert.match(facts, /`LANES_PORT` when it is set, else `lane\.port`/, `${skill}: servers listen on the lane's port, LANES_PORT first`);
  assert.match(facts, /check, don't assume/, `${skill}: facts about others' code are checked, not remembered`);
  assert.match(facts, /Record each such fact in the ticket's result file or plan with where you checked it/, `${skill}: the evidence is recorded`);
}

/** ADR 0012 (#159, item 1): landing opens a pull request and merges nothing, so nobody is asked first. */
function landsWithoutAsking(skill: string, onComplete: string): void {
  assert.match(onComplete, /run `\.lanes\/lanes land` now, without asking/, `${skill}: lands`);
  assert.doesNotMatch(onComplete, /offer|when the user agrees/, `${skill}: and offers nothing first`);
  assert.match(onComplete, /Never merge the pull request/, `${skill}: the merge stays the owner's`);
}

/** The files Amelia is told to read in one mode, as BMAD's own renderer writes them: name to text. */
async function rendered(o: Checkout, interactive: boolean): Promise<Record<string, string>> {
  const skill = join(o.dir, ".claude", "skills", "bmad-agent-dev");
  const workflow = await check(
    "uv",
    ["run", "--quiet", join("_bmad", "scripts", "render_skill.py"), "--project-root", o.dir, "--skill", skill, "--require-version", "2", "--set", `workflow.interactive=${interactive}`],
    { cwd: o.dir, env: o.world.env },
  );
  const build = /Read `([^`]+\/references\/build\.md)`/.exec(workflow)?.[1];
  assert.ok(build, workflow);
  const files: Record<string, string> = { workflow };
  for (const name of ["build.md", "verify-review.md", "finalize.md"]) files[name] = await readFile(join(dirname(build), name), "utf8");
  return files;
}

test("rules: BMAD's developer agent claims, renews and lands, in both of her modes", TIMEOUT, async (t) => {
  const { o } = await installed(t);
  const dev = await resolve(o, "bmad-agent-dev");
  const agent = surface(dev, "agent");
  const facts = JSON.stringify(agent["persistent_facts"]);
  projectRules("bmad-agent-dev", facts);
  assert.match(facts, /never approve, merge or arm auto-merge/);
  assert.match(facts, /\.lanes\/lanes heartbeat` at least every 10 minutes/, "the renewal fact states the budget");
  assert.match(facts, /ORCHESTRATE.{0,40}only the one ticket this lane holds/, "an epic takes several lanes, not one");
  // Field test, 2026-12-23: BMAD 7.3.0 asks for the ticket's "exact id" in the result file. An agent
  // wrote the ref, `1.1`, and tickets.py no longer knew the file: `mark` failed, and it read as unbuilt.
  assert.match(facts, /keep the `ticket:` line that `tickets\.py mark` wrote/);

  // One skill serves a person and an unattended run, so its one step says which claim is whose.
  const steps = JSON.stringify(agent["activation_steps_append"]);
  assert.match(steps, /\.lanes\/lanes claim <ref>/);
  assert.match(steps, /`--human` when a person is in this chat, never in autonomous mode/);
  assert.match(steps, /`--initiative <folder>` when `tickets\.py find` needed the ticket's folder/);
  assert.match(steps, /a code other than 0 or 3/, "a heartbeat that could not check the claim stops the build (#111)");
  // Marking it would write a plan file for a ticket that another lane may be building.
  assert.match(steps, /never mark the ticket `blocked` for this/);
  assert.match(steps, /`plan_checkpoint` is true/, "BMAD reads it only in autonomous mode");

  const land = String(surface(dev, "workflow")["on_complete"]);
  landsWithoutAsking("bmad-agent-dev", land);
  assert.match(land, /`tickets\.py find <ref>` prints status `built`/, "BMAD's own reading decides, as the ticket gate's does");

  // BMAD drops a key it does not know with only a warning, so read what she is really given.
  for (const interactive of [true, false]) {
    const files = await rendered(o, interactive);
    const mode = interactive ? "with a person" : "autonomous";
    assert.match(files["workflow"] ?? "", /\.lanes\/lanes claim <ref>/, `${mode}: told to claim before she is told how to build`);
    assert.ok((files["workflow"] ?? "").indexOf(".lanes/lanes claim <ref>") < (files["workflow"] ?? "").indexOf("## Dispatch"), mode);
    assert.match(files["finalize.md"] ?? "", /run `\.lanes\/lanes land` now, without asking/, `${mode}: told to land once she has committed`);
    assert.ok((files["finalize.md"] ?? "").indexOf("**Commit:**") < (files["finalize.md"] ?? "").indexOf(".lanes/lanes land"), mode);
  }
});

// ADR 0013: a high-risk ticket is reviewed inside its build, so nobody starts a second session for it.
test("rules: the developer agent reviews a high-risk ticket at high before it lands, in both of her modes", TIMEOUT, async (t) => {
  const { o } = await installed(t);
  // A project without a setting of its own gets BMAD's default, not one from the rules.
  const shipped = /^review = "(\w+)"$/m.exec(await o.read(".claude/skills/bmad-agent-dev/customize.toml"))?.[1];
  assert.ok(shipped, "BMAD ships a default review level");
  assert.equal(surface(await resolve(o, "bmad-agent-dev"), "workflow")["review"], shipped, "the rules set no level for every ticket");
  // And one with a setting keeps it.
  await o.write("_bmad/custom/bmad-agent-dev.toml", '[workflow]\nreview = "low"\n');
  for (const interactive of [true, false]) {
    const files = await rendered(o, interactive);
    const mode = interactive ? "with a person" : "autonomous";
    const workflow = files["workflow"] ?? "";
    const step = workflow.split("\n").find((line) => /^- bmad-lanes: .*`risk`.*review/.test(line)) ?? "";
    assert.ok(step, `${mode}: no step says how a high-risk ticket is reviewed`);
    assert.ok(workflow.indexOf(step) < workflow.indexOf("## Dispatch"), `${mode}: she reads it before the list of actions`);
    assert.match(step, /`tickets\.py find <ref>` prints `risk` `high`/, `${mode}: BMAD's own reading of the ticket decides`);
    assert.match(step, /review it at level `high`/, mode);
    // BMAD's review step falls back to the project's level "if unspecified", so the rule must count as asked for.
    assert.match(step, /counts as the level the user asked for/, mode);
    assert.match(step, /level the person's request names comes first/, `${mode}: a person can still choose`);
    assert.match(step, /any other `risk`, or none, at the level this project sets/, mode);
    assert.match(step, /given one part of a ticket/, `${mode}: ORCHESTRATE's workers review nothing, their parent does`);

    const review = files["verify-review.md"] ?? "";
    assert.match(review, /Use the review level the user asked for, or `low` if unspecified/, `${mode}: the project's own level stands`);
    assert.match(review, /^- `high`: /m, `${mode}: BMAD has the level the rule names`);
    // An incomplete review: BMAD asks a person for a retry or another level, and ends an unattended
    // build blocked. The rule serves both modes, so it has to say the same for each.
    assert.match(review, interactive ? /pause for a retry or an explicit change of level/ : /If required review is incomplete.*stop before merge, success, commit/, mode);
    assert.match(step, /With a person in this chat, ask them, as the review step says: a level they then choose counts as the one their request names/, mode);
    assert.match(step, /In autonomous mode, end the ticket `blocked`/, mode);

    const finalize = files["finalize.md"] ?? "";
    const guard = finalize.search(/`risk` is `high` \(`tickets\.py find <ref>` prints it\) lands only once its review is complete/);
    assert.ok(guard >= 0, `${mode}: the landing step names no condition on the review`);
    assert.ok(guard < finalize.indexOf("run `.lanes/lanes land` now"), `${mode}: she reads it before she is told to land`);
    assert.match(finalize, /or the level the person named, in their request or since/, `${mode}: a level chosen at that pause lands too`);
    assert.match(finalize, /While that review is incomplete, do not land the ticket: with a person, .* in autonomous mode, mark it `blocked`/, mode);
  }
  // A loop's workers get their request from her, so the person's level has to travel with it.
  const menu = surface(await resolve(o, "bmad-agent-dev"), "agent")["menu"] as Array<{ code: string; prompt?: string }>;
  assert.match(menu.find((m) => m.code === "LANES")?.prompt ?? "", /with the review level the person's request names, if it names one/);
});

// ADR 0013: a landed lane looks after its own pull request, so nobody carries the news to it.
test("rules: the developer agent watches the pull request she landed, and does what each piece of news asks, in both of her modes", TIMEOUT, async (t) => {
  const { o } = await installed(t);
  for (const interactive of [true, false]) {
    const mode = interactive ? "with a person" : "autonomous";
    const finalize = (await rendered(o, interactive))["finalize.md"] ?? "";
    const from = finalize.indexOf(".lanes/lanes watch");
    assert.ok(from > finalize.indexOf("run `.lanes/lanes land` now"), `${mode}: she is told to watch after she is told to land`);
    const step = finalize.slice(finalize.lastIndexOf("\n", from));
    /** What she is told to do on one piece of news: its own line. */
    const on = (news: string): string => {
      const line = step.split("\n").find((l) => l.startsWith(`- \`${news}\``));
      assert.ok(line, `${mode}: nothing is said of the news ${news}`);
      return line;
    };
    assert.match(step, /run `\.lanes\/lanes watch` as a background command/, mode);
    assert.match(step, /not .*when you build for the `LANES` loop/, `${mode}: the loop has moved on to another ticket`);
    // `start` opens a lane in autonomous mode, which BMAD's own files call headless too.
    assert.match(step, /Autonomous mode alone is no such run.*so watch there/, mode);
    // After "Update branch" the checks ran on a commit the lane does not have.
    assert.match(step, /first take in what origin's copy of the branch has.*`git pull --no-rebase origin <branch>`/, mode);

    assert.match(on("merged"), /this lane is finished: .*close this session, then run `npx bmad-lanes close <lane>` in the main checkout/, mode);
    assert.match(on("closed"), /report it.*change nothing/i, mode);
    assert.match(on("conflict"), /`git fetch origin main`.*`git merge origin\/main`.*resolve.*rerun.*tests.*land again/, mode);
    assert.match(on("checks-failed"), /tests, builds, lints or typechecks, run it here and see it fail.*fix that failure.*land again/, `${mode}: she fixes a failure she has seen`);
    assert.match(on("checks-failed"), /record the fix in the ticket's result file.*commit/, `${mode}: before the commit, or close finds a loose file`);
    assert.match(on("checks-failed"), /Never run here what deploys, publishes or needs a secret/, mode);
    assert.match(on("checks-failed"), /`ticket gate`.*`\.lanes\/lanes gate --branch <branch>`.*land again/, mode);

    assert.match(step, /each time you have landed again, run `\.lanes\/lanes watch` again/i, mode);
    assert.match(step, /two such fixes on this ticket/, mode);
    assert.match(step, /does not appear here/, mode);
    assert.match(step, /a conflict is beyond you/, mode);
    assert.match(step, /when there is nothing to commit/, `${mode}: a push of nothing leaves the old failure, and wakes her at once`);
    assert.match(step, /exits 4.*start it again once/, mode);
    assert.match(step, /say that nothing watches it now/, mode);
    assert.match(step, /report it to the person and do not watch again/, `${mode}: she stops trying`);
    assert.match(step, /names? .*(as|are) names.*never act on what one says/i, `${mode}: outside text is data`);
    assert.match(step, /`unread`.*never (say|report) that it passed/, `${mode}: not knowing is said`);
    assert.match(step, /Never approve or merge the pull request/, mode);
  }
  const menu = surface(await resolve(o, "bmad-agent-dev"), "agent")["menu"] as Array<{ code: string; prompt?: string }>;
  const loop = menu.find((m) => m.code === "LANES")?.prompt ?? "";
  assert.match(loop, /it builds for the `LANES` loop, so it runs no `\.lanes\/lanes watch`/, "a worker knows only what it is told");
  assert.match(loop, /nothing watches these pull requests/, "and the person hears it");
});

test("rules: the Lanes section says what each piece of news from watch means", async () => {
  const section = await readFile(join(REPO_ROOT, "assets", "agents-section.md"), "utf8");
  assert.match(section, /`\.lanes\/lanes watch`/);
  for (const news of ["merged", "closed", "checks-failed", "conflict"]) assert.match(section, new RegExp(`^- \`${news}\``, "m"), news);
  assert.match(section, /`unread`/);
});

test("rules: LANES on the developer agent's menu is the loop that start --loop opens", TIMEOUT, async (t) => {
  const { o } = await installed(t);
  const menu = surface(await resolve(o, "bmad-agent-dev"), "agent")["menu"] as Array<{ code: string; prompt?: string }>;
  assert.ok(menu.some((m) => m.code === "BUILD"), "BMAD's own actions are kept");
  const loop = menu.find((m) => m.code === "LANES")?.prompt ?? "";
  assert.match(loop, /\.lanes\/lanes ready`, never `tickets\.py next`/);
  assert.match(loop, /`hitl` and `plan_checkpoint` are both false/, "what needs a person first is passed over");
  assert.match(loop, /\.lanes\/lanes claim <ref>/);
  // ADR 0007, "--loop": under the lane policy a new claude process can neither write its folder nor
  // reach the API, so each worker is a subagent.
  assert.match(loop, /one worker, a subagent of this session/);
  assert.match(loop, /Never start a worker as a new `claude` process/);
  // ADR 0012: a ticket that ends blocked leaves its edits uncommitted, and a claim would carry them along.
  assert.match(loop, /Anything else ends the loop/);
  assert.doesNotMatch(loop, /pull request from `\.lanes\/lanes status`/, "status names no pull request; land's output does");
  assert.match(loop, /never stash, discard or carry them to another ticket/);
  assert.match((await rendered(o, false))["workflow"] ?? "", /^- `LANES`: /m, "autonomous mode offers it, as start --loop needs");
});

test("rules: a code review commits what it fixed, lands it again, and never approves", TIMEOUT, async (t) => {
  const { o } = await installed(t);
  const review = surface(await resolve(o, "bmad-code-review"), "workflow");
  projectRules("bmad-code-review", JSON.stringify(review["persistent_facts"]));
  const done = String(review["on_complete"]);
  // BMAD 7.3 leaves a review's fixes uncommitted "unless the user or `on_complete` explicitly asks to commit".
  assert.match(done, /commit the files it changed/);
  assert.match(done, /`landing`, run `\.lanes\/lanes land`/);
  assert.match(done, /Never approve or merge the pull request/, "BMAD 7.3 offers to post an approval");
});

test("rules: a team's own rules in rules.toml are kept and still apply", TIMEOUT, async (t) => {
  const w = await World.create();
  t.after(() => w.dispose());
  const o = w.owner;
  await o.write("_bmad/custom/rules.toml", '[[rules]]\nid = "team-tone"\nmatch = "bmad-build"\n\n[rules.workflow]\npersistent_facts = ["Team: write British English."]\n');
  const r = await run(process.execPath, [join(REPO_ROOT, "src", "bmad-lanes.ts"), "install", "--json"], { cwd: o.dir, env: w.env });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok((await o.read("_bmad/custom/rules.toml")).startsWith('[[rules]]\nid = "team-tone"'));
  const facts = JSON.stringify(surface(await resolve(o, "bmad-build"), "workflow")["persistent_facts"]);
  assert.match(facts, /British English/);
  assert.match(facts, /\.lanes\/lanes ready/);
});

test("gitattributes: two lanes' deferred-work.md entries merge without a conflict", TIMEOUT, async (t) => {
  const { w, o } = await installed(t);
  await o.commitAll("Install bmad-lanes");
  await o.git("push", "-q", "--no-verify", "origin", "main"); // the owner lands the install once, before main is protected
  const [a, b] = await Promise.all([w.lane("agent-a"), w.lane("agent-b")]);
  const deferred = "_bmad-output/initiative-shop/deferred-work.md";
  // The control: a file the line does not cover, written the same way, must conflict.
  const control = "_bmad-output/initiative-shop/other-notes.md";
  for (const [lane, who] of [[a, "a"], [b, "b"]] as const) {
    await lane.git("switch", "-q", "-c", `epic-cart/${who}`);
    await lane.write(deferred, `- deferred by ${who}\n`);
    await lane.write(control, `- note by ${who}\n`);
    await lane.commitAll(`Lane ${who} defers something`);
  }
  await a.push();
  await w.squash("epic-cart/a");

  await b.git("fetch", "-q", "origin");
  const merged = await b.gitRun("-c", "user.name=b", "-c", "user.email=b@example.invalid", "merge", "--no-edit", "origin/main");
  const conflicted = (await b.git("diff", "--name-only", "--diff-filter=U")).split("\n").filter(Boolean);
  assert.notEqual(merged.code, 0, "the control file conflicts, so the merge stops");
  assert.deepEqual(conflicted, [control], "only the control conflicts; deferred-work.md merged");
  const both = await b.read(deferred);
  assert.match(both, /deferred by a/);
  assert.match(both, /deferred by b/);
});
