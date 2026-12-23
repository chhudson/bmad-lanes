/**
 * A test world set up as a project that uses bmad-lanes, for the commands that look after its lanes,
 * `close` and `next`: bmad-lanes installed on main, lanes in `.lanes/worktrees/`, the stubs of
 * `stubs.ts` first on PATH, and a fake GitHub for the tests that need a host.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { appendFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { FakeGitHub } from "./fake-github.ts";
import { T } from "./fixture.ts";
import { expectOk } from "./lanes.ts";
import { REPO_ROOT } from "./paths.ts";
import { check, run, type RunResult } from "./proc.ts";
import { Stubs, type ClaudeSession } from "./stubs.ts";
import { Checkout, World } from "./world.ts";

const BMAD_LANES = join(REPO_ROOT, "src", "bmad-lanes.ts");

export interface Setup {
  w: World;
  s: Stubs;
  gitDir: string;
  /** Where `start` puts the lanes' caches. */
  caches: string;
}

/** A world whose main has bmad-lanes installed and ignores `node_modules/`, with the stubs ready. */
export async function setup(t: TestContext): Promise<Setup> {
  const w = await World.create();
  t.after(() => w.dispose());
  const installed = await run(process.execPath, [BMAD_LANES, "install", "--json"], { cwd: w.owner.dir, env: w.env });
  assert.equal(installed.code, 0, installed.stdout + installed.stderr);
  await appendFile(join(w.owner.dir, ".gitignore"), "\nnode_modules/\n*.log\n.claude/worktrees/\n");
  await w.owner.commitAll("Install bmad-lanes");
  await w.owner.git("push", "-q", "--no-verify", "origin", "main");
  const s = await Stubs.create(join(w.root, "stubs"));
  const uvCache = join(w.root, "uv-cache");
  await symlink((await check("uv", ["cache", "dir"], { cwd: w.root, env: w.env })).trim(), uvCache);
  for (const k of Object.keys(w.env)) if (/^CLAUDE/.test(k)) delete w.env[k];
  Object.assign(w.env, { UV_CACHE_DIR: uvCache, XDG_CACHE_HOME: join(w.root, "xdg-cache"), npm_config_cache: join(w.root, "npm-cache") });
  return { w, s, gitDir: join(realpathSync(w.owner.dir), ".git"), caches: join(w.root, "xdg-cache", "bmad-lanes", "lanes") };
}

export function bmadLanes(x: Setup, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<RunResult> {
  return run(process.execPath, [BMAD_LANES, ...args], { cwd: opts.cwd ?? x.w.owner.dir, env: { ...x.s.env(x.w.env), ...opts.env } });
}

export function said(r: RunResult): string {
  return `exit ${r.code}\n${r.stdout}${r.stderr}`;
}

export async function newLane(x: Setup, name: string): Promise<Checkout> {
  const r = await bmadLanes(x, ["lane", name, "--json"]);
  assert.equal(r.code, 0, said(r));
  return new Checkout(x.w, name, (JSON.parse(r.stdout) as { path: string }).path);
}

/** Claims, builds and lands `ticket` in `lane`, without merging it. Returns the commit landed. */
export async function land(lane: Checkout, ticket: string, edits: Record<string, string> = {}): Promise<string> {
  expectOk(await lane.lanes("claim", ticket), "claim");
  await lane.build(ticket, edits);
  return expectOk(await lane.lanes("land"), "land").head;
}

export async function branchesHere(x: Setup): Promise<string[]> {
  return (await x.w.owner.git("for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads")).trim().split("\n");
}

export async function branchesOnOrigin(x: Setup): Promise<string[]> {
  return (await x.w.owner.git("ls-remote", "--heads", "origin")).trim().split("\n");
}

/** Everything `close` could remove, as one text: the worktrees, the branches here, and origin's. */
export async function everything(x: Setup): Promise<string> {
  const caches = existsSync(x.caches) ? readdirSync(x.caches) : [];
  return JSON.stringify([await x.w.owner.git("worktree", "list", "--porcelain"), await branchesHere(x), await branchesOnOrigin(x), caches], null, 1);
}

/** The owner changes `rel` on main, after what merged. */
export async function changeMain(x: Setup, rel: string, content: string): Promise<void> {
  const o = x.w.owner;
  await o.git("fetch", "-q", "origin");
  await o.git("checkout", "-q", "main");
  await o.git("reset", "-q", "--hard", "origin/main");
  await o.write(rel, content);
  await o.commitAll(`Change ${rel} on main`);
  await o.git("push", "-q", "--no-verify", "origin", "main");
}

/** `x` with a fake GitHub as its host, which has each branch at the commit origin has. */
export async function onGitHub(t: TestContext, x: Setup): Promise<FakeGitHub> {
  const fake = new FakeGitHub("acme", "shop");
  await fake.start();
  t.after(() => fake.stop());
  fake.tipOf = (branch) => spawnSync("git", ["rev-parse", `refs/heads/${branch}`], { cwd: x.w.origin, encoding: "utf8", env: x.w.env }).stdout.trim();
  Object.assign(x.w.env, fake.env());
  return fake;
}

/** A running session in `cwd`, idle and named as `start` names one in a lane `a`. */
export function session(cwd: string, more: Partial<ClaudeSession> = {}): ClaudeSession {
  return { pid: 4242, cwd, kind: "interactive", startedAt: Date.UTC(2026, 11, 22, 5, 18, 12), sessionId: "2c0e6f1e-0000-4000-8000-000000000000", name: `a · ticket ${T.totals}`, status: "idle", ...more };
}
