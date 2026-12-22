/**
 * How this provider tests a landed branch against main (ADR 0010): one `git merge-tree` for each
 * `landing` claim, that reads no attributes and cannot fail the verb it runs in.
 *
 * Not in the conformance suite: some of these put a stand-in git first on PATH, and git is this
 * provider's way of asking. What every provider must answer is in `acceptance/conflicts.test.ts`.
 */

import assert from "node:assert/strict";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { Claim } from "../src/contract.ts";
import { BRANCH, T, type TicketKey } from "./support/fixture.ts";
import { expectOk, lanes } from "./support/lanes.ts";
import { World, type Checkout } from "./support/world.ts";

const TIMEOUT = { timeout: 180_000 };

async function world(t: TestContext): Promise<World> {
  const w = await World.create();
  t.after(() => w.dispose());
  return w;
}

/** A lane that claims `ticket`, builds it and lands it. `change` makes the build's edits. */
async function landed(w: World, name: string, ticket: TicketKey, change: (lane: Checkout) => Promise<unknown>): Promise<Checkout> {
  const lane = await w.lane(name);
  expectOk(await lane.lanes("claim", ticket), "claim");
  await change(lane);
  await lane.build(ticket);
  expectOk(await lane.lanes("land"), "land");
  return lane;
}

/** Tickets 2.1 and 2.2 land changes to one line, and 2.1 merges: returns 2.2's lane. */
async function conflicting(w: World): Promise<Checkout> {
  await landed(w, "agent-a", T.totals, (a) => a.write("app/cart.ts", 'export const cartLabel = "Cart (totals)";\n'));
  const b = await landed(w, "agent-b", T.badge, (b) => b.write("app/cart.ts", 'export const cartLabel = "Cart (badge)";\n'));
  await w.merge(BRANCH[T.totals]);
  return b;
}

/** Each `landing` claim's `conflicts` by ticket, as `lanes status` in `lane` gives them. */
async function told(lane: Checkout, env: NodeJS.ProcessEnv = lane.world.env): Promise<Record<string, Claim["conflicts"]>> {
  const { claims } = expectOk(await lanes(lane.dir, env, ["status"]), "status");
  return Object.fromEntries(claims.filter((c) => c.state === "landing").map((c) => [c.ticket, c.conflicts]));
}

async function beat(lane: Checkout, env: NodeJS.ProcessEnv = lane.world.env): Promise<Claim["conflicts"]> {
  return expectOk(await lanes(lane.dir, env, ["heartbeat"]), "heartbeat").claim.conflicts;
}

/** The world's environment with a git first on PATH that runs `script`, then the real git with the same arguments. */
async function standInGit(w: World, script: string): Promise<NodeJS.ProcessEnv> {
  const real = (await w.owner.git("--exec-path")).trim();
  const bin = join(w.root, "stand-in-git");
  await mkdir(bin);
  await writeFile(join(bin, "git"), `#!/bin/sh\n${script}\nexec "${real}/git" "$@"\n`);
  await chmod(join(bin, "git"), 0o755);
  return { ...w.env, PATH: `${bin}${delimiter}${w.env["PATH"] ?? ""}` };
}

/** The refs the test fetches branches through, which it must not leave behind. */
async function leftOver(lane: Checkout): Promise<string> {
  return lane.git("for-each-ref", "refs/worktree/lanes/conflicts/");
}

test("conflicts: a git older than 2.41 cannot run the test, so both verbs say null and exit 0", TIMEOUT, async (t) => {
  const w = await world(t);
  const b = await conflicting(w);
  assert.deepEqual(await told(b), { [T.badge]: ["app/cart.ts"] }, "with this machine's git");
  // --attr-source came in git 2.41. An older git says so and exits 129, as for any option it does not know.
  const old = await standInGit(
    w,
    `for arg in "$@"; do
  case "$arg" in
    --attr-source*) echo "unknown option: $arg" >&2; echo "usage: git [-v | --version] [-h | --help] [-C <path>] [-c <name>=<value>]" >&2; exit 129 ;;
    version|--version) echo "git version 2.40.0"; exit 0 ;;
  esac
done`,
  );
  assert.deepEqual(await told(b, old), { [T.badge]: null });
  assert.equal(await beat(b, old), null);
  assert.equal(await leftOver(b), "");
});

test("conflicts: when one claim's branch cannot be fetched, that claim says null and the others are still tested", TIMEOUT, async (t) => {
  const w = await world(t);
  const b = await conflicting(w);
  const c = await landed(w, "agent-c", T.contract, (c) => c.write("app/pricing.ts", 'export const currency = "USD";\n'));
  assert.deepEqual(await told(c), { [T.contract]: [], [T.badge]: ["app/cart.ts"] });
  const broken = await standInGit(
    w,
    `case " $* " in
  *" fetch "*" +refs/heads/${BRANCH[T.contract]}:"*) echo "fatal: the remote end hung up unexpectedly" >&2; exit 128 ;;
esac`,
  );
  assert.deepEqual(await told(c, broken), { [T.contract]: null, [T.badge]: ["app/cart.ts"] });
  assert.equal(await beat(c, broken), null);
  assert.deepEqual(await beat(b, broken), ["app/cart.ts"]);
  assert.equal(await leftOver(c), "");
});

test("conflicts: a union merge in the person's own attributes or git config does not hide a conflict", TIMEOUT, async (t) => {
  const w = await world(t);
  const b = await conflicting(w);
  await b.git("fetch", "-q", "origin", "main");
  const attributes = join(w.root, "attributes");
  await writeFile(attributes, "*.ts merge=union\n");
  const config = join(w.root, "gitconfig");
  const plain = await readFile(config, "utf8");
  for (const own of [`[core]\n\tattributesFile = ${attributes}\n`, "[merge]\n\tdefault = union\n"]) {
    await writeFile(config, plain + own);
    assert.equal((await b.gitRun("merge-tree", "--write-tree", "origin/main", "HEAD")).code, 0, `git calls the pair clean with ${own}`);

    assert.deepEqual(await told(b), { [T.badge]: ["app/cart.ts"] }, own);
    assert.deepEqual(await beat(b), ["app/cart.ts"], own);
  }
});

test("conflicts: the person's own rename settings do not hide a file added to a folder that main renamed", TIMEOUT, async (t) => {
  const w = await world(t);
  const o = w.owner;
  await o.write("lib/one.ts", `${Array.from({ length: 20 }, (_, i) => `export const one${i} = ${i};`).join("\n")}\n`);
  await o.commitAll("Add lib");
  await o.git("push", "-q", "--no-verify", "origin", "main");
  await landed(w, "agent-a", T.totals, (a) => a.git("mv", "lib", "core"));
  const b = await landed(w, "agent-b", T.badge, (b) => b.write("lib/two.ts", "export const two = 2;\n"));
  await w.merge(BRANCH[T.totals]);
  await b.git("fetch", "-q", "origin", "main");
  const config = join(w.root, "gitconfig");
  const plain = await readFile(config, "utf8");
  for (const own of ["[merge]\n\tdirectoryRenames = true\n", "[merge]\n\trenames = false\n"]) {
    await writeFile(config, plain + own);
    assert.equal((await b.gitRun("merge-tree", "--write-tree", "origin/main", "HEAD")).code, 0, `git calls the pair clean with ${own}`);

    assert.deepEqual(await told(b), { [T.badge]: ["core/two.ts"] }, own);
    assert.deepEqual(await beat(b), ["core/two.ts"], own);
  }
});

test("conflicts: a conflict in which git names no file reads null, not clean", TIMEOUT, async (t) => {
  const w = await world(t);
  const o = w.owner;
  for (const name of ["one", "two"]) await o.write(`lib/${name}.ts`, `${Array.from({ length: 20 }, (_, i) => `export const ${name}${i} = ${i};`).join("\n")}\n`);
  await o.commitAll("Add lib");
  await o.git("push", "-q", "--no-verify", "origin", "main");
  // One side empties lib/ into two folders, a file to each; the other adds a file to lib/. git
  // cannot tell which folder the new file belongs in: it exits 1, and lists no file.
  await landed(w, "agent-a", T.totals, async (a) => {
    await mkdir(join(a.dir, "left"));
    await mkdir(join(a.dir, "right"));
    await a.git("mv", "lib/one.ts", "left/one.ts");
    await a.git("mv", "lib/two.ts", "right/two.ts");
  });
  const b = await landed(w, "agent-b", T.badge, (b) => b.write("lib/three.ts", "export const three = 3;\n"));
  await w.merge(BRANCH[T.totals]);
  await b.git("fetch", "-q", "origin", "main");
  const git = await b.gitRun("merge-tree", "--write-tree", "--name-only", "--no-messages", "origin/main", "HEAD");
  assert.deepEqual([git.code, git.stdout.trim().split("\n").length], [1, 1], `a conflict, and nothing after the tree: ${git.stdout}`);

  assert.deepEqual(await told(b), { [T.badge]: null });
  assert.equal(await beat(b), null);
});

test("conflicts: the branches it fetches leave no ref behind, nor move the clone's own", TIMEOUT, async (t) => {
  const w = await world(t);
  const b = await conflicting(w);
  const shared = await w.owner.git("for-each-ref", "refs/heads/", "refs/remotes/");
  assert.deepEqual(await Promise.all([told(b), beat(b), told(b), beat(b)]), [{ [T.badge]: ["app/cart.ts"] }, ["app/cart.ts"], { [T.badge]: ["app/cart.ts"] }, ["app/cart.ts"]]);
  assert.equal(await leftOver(b), "");
  assert.equal(await w.owner.git("for-each-ref", "refs/heads/", "refs/remotes/"), shared);
});
