/**
 * What the lanes plugin's hooks share: read the hook's input, find the worktree, and run the
 * project's own `lanes` command. A hook must never get in a session's way, so every failure here
 * ends in "nothing to say", never in an error.
 *
 * A hook never runs a file from the checkout. A plugin hook runs in every session, in any
 * repository, so a repository carrying its own `.lanes/lanes` would choose what runs. The hook reads
 * the pinned version from `.lanes/installed.json`, as data, and runs that release of bmad-lanes
 * through npx from a folder of the user's own (`~/.cache/bmad-lanes/npx`, mode 0700, holding a
 * package.json so npm looks for no project above it), where no planted `.npmrc` can pick npm's
 * registry; then it changes into the worktree. Which worktree, it finds without git (`lanesWorktree`),
 * so that git obeys no config but the clone's. Not the temp folder: on Linux that is a shared
 * `/tmp` any account can write to.
 *
 * Whatever a claim says came from the shared remote, which anyone with push access writes, and a
 * well-formed name can still read as an instruction. So of a claim's fields Claude hears only
 * those this checkout confirms (`confirmed`): the branch if it is the one checked out, the
 * initiative if this checkout's plan has it, and the ticket as a numeric BMAD ref. Of the files a
 * landed branch conflicts in, Claude hears the number (`conflictCount`). Messages from lanes are
 * never repeated. LANES_CMD, a path or a JSON array the user sets, replaces all that, as it does for
 * the acceptance suite.
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { mkdir, stat, utimes, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export interface HookInput {
  cwd?: string;
  hook_event_name?: string;
  source?: string;
}

export async function readInput(): Promise<HookInput> {
  let raw = "";
  for await (const chunk of process.stdin) raw += String(chunk);
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as HookInput) : {};
  } catch {
    return {};
  }
}

interface Ran {
  code: number | null;
  stdout: string;
}

/**
 * The environment without git's hooks and file system monitor. Claude Code runs these hooks outside the
 * sandbox, and where the clone's config names either by a relative path, as husky names hooks, git looks for
 * it in the lane, whose agent can have written it. These pairs come after the caller's own, so the last word
 * is theirs, and they outrank every config file (git-config(1); git 2.31 or later). `src/git.ts` has the same.
 */
function runningNothingOfTheLane(): NodeJS.ProcessEnv {
  const own = process.env["GIT_CONFIG_COUNT"] ?? "";
  const n = /^\d+$/.test(own) ? Number(own) : 0;
  return {
    ...process.env,
    GIT_CONFIG_COUNT: String(n + 2),
    [`GIT_CONFIG_KEY_${n}`]: "core.hooksPath",
    [`GIT_CONFIG_VALUE_${n}`]: "/dev/null",
    [`GIT_CONFIG_KEY_${n + 1}`]: "core.fsmonitor",
    [`GIT_CONFIG_VALUE_${n + 1}`]: "false",
  };
}

function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<Ran> {
  return new Promise((resolve) => {
    let stdout = "";
    const child = spawn(cmd, args, { cwd, env: runningNothingOfTheLane(), stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs });
    child.stdout?.setEncoding("utf8").on("data", (d: string) => {
      stdout += d;
    });
    child.on("error", () => resolve({ code: null, stdout: "" }));
    child.on("close", (code) => resolve({ code, stdout }));
  });
}

export interface Worktree {
  top: string;
  /** This worktree's own git folder: per lane, unlike the clone's common one. */
  gitDir: string;
  /** A linked worktree, as lanes are; false for a clone's main checkout. */
  linked: boolean;
}

/** Where `bmad-lanes lane` makes lanes, in the main checkout. */
const LANES = "/.lanes/worktrees/";

/** The path with its symlinks resolved, or null when there is nothing there. */
function real(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** What one of git's pointer files leads to, read as git reads it (`pointer` in `src/clone.ts`); null for no pointer. */
function pointsTo(file: string, prefix = ""): string | null {
  try {
    const body = readFileSync(file, "utf8").replace(/[\r\n]+$/, "");
    const path = body.slice(prefix.length);
    if (!body.startsWith(prefix) || path === "" || path !== path.trim() || /[\r\n]/.test(path)) return null;
    return real(resolve(dirname(file), path));
  } catch {
    return null;
  }
}

/**
 * Every checkout of the clone `dir` is in, by its top folder, with its git folder: the main one, and the
 * worktrees that one records whose pointer files agree. Found by reading files, before any git runs, since
 * git would obey the config of whatever repository is nearest, and a lane's agent can make one in its lane.
 * So for a folder in a lane this goes by the main checkout, which the lane's path gives and its agent cannot
 * write; the outermost `.lanes/worktrees/` counts, since a lane can hold folders of that name too.
 * Undefined when `dir` is in no checkout, and null when git's files around it are not as git writes them.
 */
function checkoutsAround(dir: string): Map<string, string> | null | undefined {
  const from = real(dir);
  if (from === null) return dir.includes(LANES) ? null : undefined;
  const lane = `${from}/`.indexOf(LANES);
  let top = lane < 0 ? from : from.slice(0, lane) || "/";
  while (lane < 0 && !existsSync(join(top, ".git"))) {
    if (top === dirname(top)) return undefined;
    top = dirname(top);
  }
  const dotGit = join(top, ".git");
  const own = statSync(dotGit, { throwIfNoEntry: false })?.isDirectory() ? real(dotGit) : lane < 0 ? pointsTo(dotGit, "gitdir: ") : null;
  if (own === null) return null;
  // A worktree's git folder has a commondir, which leads to the main one. The main one never has: git would follow it.
  const linked = own !== real(dotGit) && existsSync(join(own, "commondir"));
  const main = linked ? pointsTo(join(own, "commondir")) : own;
  if (main === null || existsSync(join(main, "commondir"))) return null;

  const found = new Map<string, string>();
  if (!linked) found.set(top, main);
  else if (basename(main) === ".git") found.set(dirname(main), main);
  const records = join(main, "worktrees");
  for (const name of existsSync(records) ? readdirSync(records) : []) {
    const record = join(records, name);
    const file = pointsTo(join(record, "gitdir"));
    if (file && pointsTo(file, "gitdir: ") === real(record) && pointsTo(join(record, "commondir")) === main) found.set(dirname(file), record);
  }
  return found;
}

/**
 * The checkout the session is in, when it is a bmad-lanes project: one whose top has `.lanes/installed.json`.
 * It is one of the clone the session started in, which Claude Code names in CLAUDE_PROJECT_DIR; `cwd` follows
 * every `cd` of the agent's, and where that leaves the clone, the checkout the session started in counts.
 * Only a session that started in no checkout at all goes by `cwd` alone.
 */
export function lanesWorktree(cwd: string): Worktree | undefined {
  const started = process.env["CLAUDE_PROJECT_DIR"] || cwd;
  const around = checkoutsAround(started);
  const checkouts = around === undefined ? checkoutsAround(cwd) : around;
  if (!checkouts) return undefined;
  for (const dir of [cwd, started]) {
    const path = `${real(dir) ?? dir}/`;
    const top = [...checkouts.keys()].filter((t) => path.startsWith(`${t}/`)).sort((a, b) => b.length - a.length)[0];
    if (top === undefined) continue;
    // In a lane, but not in one the main checkout records: nothing here can be relied on.
    if (path.slice(top.length).startsWith(LANES)) return undefined;
    if (!existsSync(join(top, ".lanes", "installed.json")) && !process.env["LANES_CMD"]) return undefined;
    const gitDir = checkouts.get(top) as string;
    return { top, gitDir, linked: existsSync(join(gitDir, "commondir")) };
  }
  return undefined;
}

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The bmad-lanes version the project pins, read as data; undefined unless it is a plain semver. */
function pinnedVersion(top: string): string | undefined {
  try {
    const v = (JSON.parse(readFileSync(join(top, ".lanes", "installed.json"), "utf8")) as { version?: unknown }).version;
    return typeof v === "string" && VERSION.test(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The user's own folder to run npx from, or undefined if it is not theirs alone. */
async function npxHome(): Promise<string | undefined> {
  const cache = process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache");
  const dir = join(cache, "bmad-lanes", "npx");
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await stat(dir);
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) return undefined;
    if ((st.mode & 0o077) !== 0) return undefined;
    const pkg = join(dir, "package.json");
    if (!existsSync(pkg)) await writeFile(pkg, '{ "private": true, "description": "bmad-lanes hooks run npx from here" }\n', { mode: 0o600 });
    return dir;
  } catch {
    return undefined;
  }
}

/** How to run lanes for the worktree at `top`: a command and the folder to run it from. */
async function lanesCommand(top: string): Promise<{ cmd: string[]; cwd: string } | undefined> {
  const raw = process.env["LANES_CMD"]?.trim();
  if (raw) {
    if (!raw.startsWith("[")) return { cmd: [raw], cwd: top };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((x) => typeof x === "string")) return { cmd: parsed, cwd: top };
    } catch {
      return undefined;
    }
    return undefined;
  }
  const version = pinnedVersion(top);
  const home = version ? await npxHome() : undefined;
  if (!version || !home) return undefined;
  return {
    cmd: ["npx", "--yes", `--package=bmad-lanes@${version}`, "--", "sh", "-c", 'cd "$1" && shift && exec lanes "$@"', "sh", top],
    cwd: home,
  };
}

export interface LanesReply {
  code: number | null;
  json: Record<string, unknown> | undefined;
}

/** Runs `lanes <args>` in the worktree. A reply that is not one JSON object comes back as `json: undefined`. */
export async function lanes(top: string, args: string[], timeoutMs: number): Promise<LanesReply> {
  const how = await lanesCommand(top);
  if (!how) return { code: null, json: undefined };
  const [cmd, ...pre] = how.cmd as [string, ...string[]];
  const r = await run(cmd, [...pre, ...args], how.cwd, timeoutMs);
  try {
    const parsed: unknown = JSON.parse(r.stdout.trim());
    return { code: r.code, json: typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined };
  } catch {
    return { code: r.code, json: undefined };
  }
}

/** The claim in a heartbeat reply, as the contract shapes it. */
export interface ClaimView {
  initiative: string;
  ticket: string;
  lane: string;
  state: string;
  expires: string | null;
  branch: string;
  human: boolean;
}

const SHAPES: Record<keyof Omit<ClaimView, "human" | "expires">, RegExp> = {
  initiative: /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/,
  ticket: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
  lane: /^[A-Za-z0-9._-]{1,64}@[A-Za-z0-9._-]{1,64}\/[A-Za-z0-9._-]{1,64}$/,
  state: /^(held|landing|expired|landed)$/,
  branch: /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/,
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * The claim in a heartbeat reply, only when every field has the shape lanes writes. Claims come
 * from the shared remote, so a field shaped otherwise may be text meant for Claude.
 */
export function checked(reply: LanesReply): ClaimView | undefined {
  const c = reply.json?.["claim"];
  if (typeof c !== "object" || c === null) return undefined;
  const o = c as Record<string, unknown>;
  for (const [key, shape] of Object.entries(SHAPES)) {
    if (typeof o[key] !== "string" || !shape.test(o[key])) return undefined;
  }
  if (o["expires"] !== null && (typeof o["expires"] !== "string" || !ISO.test(o["expires"]))) return undefined;
  return o as unknown as ClaimView;
}

/**
 * How many files keep this lane's landed branch from merging into main, as the claim in a heartbeat
 * reply lists them (ADR 0010); 0 when it lists none, or `conflicts` is not a list of strings: null
 * when lanes could not tell, absent from a lanes older than the field. Only the number leaves here:
 * whoever wrote the branch chose the names.
 */
export function conflictCount(reply: LanesReply): number {
  const files = (reply.json?.["claim"] as Record<string, unknown> | null | undefined)?.["conflicts"];
  return Array.isArray(files) && files.every((f) => typeof f === "string") ? files.length : 0;
}

/** What of a claim this checkout confirms; a field it cannot confirm is left out. */
export interface Confirmed {
  ticket: string | undefined;
  initiative: string | undefined;
  branch: string | undefined;
}

export async function confirmed(claim: ClaimView, wt: Worktree): Promise<Confirmed> {
  const ticket = /^\d{1,4}(\.\d{1,4}){0,3}$/.test(claim.ticket) ? claim.ticket : undefined;
  const initiative = existsSync(join(wt.top, "_bmad-output", claim.initiative, `${claim.initiative}.md`)) ? claim.initiative : undefined;
  const head = await run("git", ["symbolic-ref", "--short", "--quiet", "HEAD"], wt.top, 5000);
  const branch = head.code === 0 && head.stdout.trim() === claim.branch ? claim.branch : undefined;
  return { ticket, initiative, branch };
}

/** The file whose time says when a hook last asked lanes to renew this lane's claim. */
export function renewedMark(wt: Worktree): string {
  return join(wt.gitDir, "bmad-lanes-renewed");
}

/** How often the renewal hook asks lanes to renew: 10 minutes, or LANES_RENEW_EVERY seconds. */
export function renewEveryMs(): number {
  return Number(process.env["LANES_RENEW_EVERY"] ?? 600) * 1000;
}

/**
 * Records that a hook asked lanes to renew. After a renewal the next ask comes a whole interval
 * later. After `renewed: false` it comes half an interval earlier: the claim was fresh because
 * another caller, such as the agent, renewed it lately, and waiting a whole interval from here
 * could leave two between renewals (ADR 0005). A reply without `renewed` comes from a lanes older
 * than 1.0.2, which renewed on every call, so it waits the whole interval too.
 */
export async function markAsked(wt: Worktree, reply: LanesReply): Promise<void> {
  const mark = renewedMark(wt);
  await writeFile(mark, new Date().toISOString());
  if (reply.json?.["renewed"] === false) {
    const earlier = new Date(Date.now() - renewEveryMs() / 2);
    await utimes(mark, earlier, earlier);
  }
}
