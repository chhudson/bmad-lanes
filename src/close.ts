/**
 * `bmad-lanes close [<lane>]` (ADR 0013): takes a finished lane down. Its worktree goes, with the
 * branches of the tickets it landed, here and on origin, and the cache folder `start` made for it.
 * Without a name, that is done for every finished lane, with the reason for each one left.
 *
 * A lane is finished when nothing would be lost with it: every ticket it still claims has landed,
 * neither its HEAD nor a branch that would go has a commit beyond main and the one its claim records,
 * no file in it is uncommitted, no other worktree lies inside it, and no Claude Code session runs in it.
 * A ticket has landed when main's plan says it is built, and `lanes land` recorded the commit it pushed
 * for that. Merging a branch into main and looking for a difference gives a wrong answer once main has
 * changed the same lines.
 *
 * git's own checks are too weak to rely on. With exit 0, `git worktree remove` deletes an edit hidden by
 * `skip-worktree` or `assume-unchanged`, a worktree in an ignored folder of the lane, a file in the
 * folder of a submodule that is not initialised, a repository made inside a tracked folder, and the edit
 * a stopped rebase put aside (all measured with git 2.54.0). After a squash merge `git branch -d` calls
 * every landed branch unmerged. So close checks for itself, then removes without forcing, the worktree
 * first: when git refuses that, nothing else has gone.
 */

import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { mainSha, NS, readAll, readMine, sync, view, type StoredClaim } from "./claims.ts";
import { checkedClone, mainCheckoutAround, recordFolders, type Clone } from "./clone.ts";
import { EXIT } from "./contract.ts";
import { Failed } from "./errors.ts";
import type { Git } from "./git.ts";
import { hostAdapter } from "./host.ts";
import { WORKTREES } from "./install.ts";
import { laneCacheOf, laneIdFor, openLane, real, type Lane } from "./lane.ts";
import { describeSessions, sessionsIn } from "./sessions.ts";
import { shellLine } from "./terminals.ts";
import { landedOnMain, worktrees, type Worktree } from "./verbs.ts";

export type UnfinishedReason =
  | "claim-open"
  | "landing-not-recorded"
  | "not-a-lane-branch"
  | "pull-request-open"
  | "unlanded-commit"
  | "branch-in-use"
  | "operation-open"
  | "loose-files"
  | "worktree-inside"
  | "worktree-locked"
  | "session-open"
  | "sessions-unknown"
  | "folder-gone"
  | "changed-meanwhile";

/** One thing that keeps a lane from being finished. */
export interface Unfinished {
  reason: UnfinishedReason;
  detail: string;
  /** What would settle it. */
  fix: string;
}

export interface Piece {
  kind: "worktree" | "branch" | "origin-branch" | "cache";
  /** The worktree's or the cache's folder, or the branch's name. */
  name: string;
}

export interface LaneClosing {
  lane: string;
  path: string;
  /** Why close leaves the lane as it is. Empty for a finished one. */
  unfinished: Unfinished[];
  /** What close removed, or would remove with `--dry-run`. */
  removed: Piece[];
  /** What it set out to remove and did not, after a failure. */
  left: Piece[];
  /** Why a removal failed, in git's words. */
  failure: string | null;
  /** The files and folders git ignores that went with the worktree, or would. */
  ignored: string[];
  notes: string[];
  /** The commands that remove by hand what is still there. */
  byHand: string[];
}

export interface CloseResult {
  ok: boolean;
  command: "close";
  dryRun: boolean;
  /** CLAUDE_CONFIG_DIR, the Claude account whose sessions close could see; null for the default folder. */
  claudeConfigDir: string | null;
  lanes: LaneClosing[];
  message?: string;
}

export interface CloseOptions {
  /** The lane's name; null for every finished lane. */
  lane: string | null;
  dryRun: boolean;
  /** Told of each lane as soon as close is done with it: a big worktree takes a while to delete. */
  done: (lane: LaneClosing) => void;
}

/** `close` did not do all it was asked. `code` is the exit code, and `result` says how far it got. */
export class CloseStopped extends Error {
  readonly code: number;
  readonly result: CloseResult;

  constructor(code: number, message: string, result: CloseResult) {
    super(message);
    this.code = code;
    this.result = { ...result, ok: false, message };
  }
}

/** A lane of this clone, with its claims. */
export interface Subject {
  tree: Worktree;
  name: string;
  /** Null when the lane's folder or its `.git` file is gone, or git cannot read the lane. */
  lane: Lane | null;
  /** Why git cannot read the lane. */
  unreadable: string | null;
  /** The claim the worktree wrote last, read before origin's claims were. */
  mine: StoredClaim | undefined;
  /**
   * The lane's claims on tickets whose branch is in this clone, which are those that count: a lane of
   * another clone can have the same id.
   */
  claims: StoredClaim[];
  /** Its claims on other tickets. */
  elsewhere: StoredClaim[];
}

/** What was read once, from origin and the host, for every lane. */
interface Shared {
  here: Lane;
  /** origin/main's commit. */
  main: string;
  /** The tickets built on main, as `<initiative>/<ticket>`, each with its epic. */
  landed: ReadonlyMap<string, string>;
  /** The branches with an open pull request, when the host can say. */
  open: ReadonlyMap<string, string> | undefined;
  /** Whether it is known which branches have an open pull request. With no host, none has. */
  openKnown: boolean;
  /** Origin's copies of the lanes' branches, and their commits. */
  onOrigin: ReadonlyMap<string, string>;
}

/** A branch that goes with the lane: at `tip` here, and at each of `heads` in a claim whose ticket landed. */
interface LandedBranch {
  name: string;
  tip: string;
  heads: string[];
}

/** What a git hook or an alias that runs close exports: git in a lane would read another repository or index. */
const CALLERS_GIT = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_PREFIX"];

export async function close(cwd: string, o: CloseOptions): Promise<CloseResult> {
  const r: CloseResult = { ok: false, command: "close", dryRun: o.dryRun, claudeConfigDir: process.env["CLAUDE_CONFIG_DIR"] || null, lanes: [] };
  try {
    await closeLanes(cwd, o, r);
  } catch (e) {
    if (e instanceof Failed) throw new CloseStopped(e.reason === "unreachable" ? EXIT.unreachable : EXIT.error, e.message, r);
    throw e;
  }
  const failed = r.lanes.filter((l) => l.failure !== null);
  if (failed.length > 0) {
    throw new CloseStopped(EXIT.error, failed.map((l) => [failedLine(l), ...pieceLists(l)].join("; ")).join(". "), r);
  }
  const [left] = r.lanes;
  if (o.lane !== null && left && left.unfinished.length > 0) {
    const why = left.unfinished.map((u) => `${u.detail} (to settle it, ${u.fix})`).join("; ");
    throw new CloseStopped(EXIT.refused, `lane ${left.lane} is not finished, so nothing was removed: ${why}. By hand, losing what the lane still holds: ${left.byHand.join(" && ")}`, r);
  }
  r.ok = true;
  return r;
}

async function closeLanes(cwd: string, o: CloseOptions, r: CloseResult): Promise<void> {
  const around = mainCheckoutAround(cwd);
  if (around !== null) throw new Failed("error", `close runs in the main checkout, not inside a lane's worktree: cd ${around} and run it there`);
  for (const name of CALLERS_GIT) delete process.env[name];
  const clone = await checkedClone(cwd, "close");
  const here = await openLane(clone.root);
  if (real(here.commonDir) !== real(clone.gitDir)) throw new Failed("error", `${clone.root} is not a main checkout: its git folder is ${here.commonDir}. Run close in the main checkout`);

  const lanes = await laneWorktrees(here, clone);
  const chosen = o.lane === null ? lanes : lanes.filter((w) => basename(w.path) === o.lane);
  if (o.lane !== null && chosen.length === 0) {
    const names = lanes.map((w) => basename(w.path)).join(", ");
    throw new Failed("error", `no lane here is named "${o.lane}": ${names ? `the lanes are ${names}` : `there are none in ${WORKTREES}/`}`);
  }
  if (chosen.length === 0) return;

  const subjects = await subjectsAt(chosen, here, clone);
  const shared = await readShared(here, subjects);
  for (const s of subjects) {
    const l: LaneClosing = { lane: s.name, path: s.tree.path, unfinished: [], removed: [], left: [], failure: null, ignored: [], notes: [], byHand: [] };
    r.lanes.push(l);
    try {
      await closeOne(s, shared, l, o.dryRun);
    } catch (e) {
      l.failure = trouble(e);
      l.byHand = [shellLine(["git", "worktree", "remove", "--force", l.path])];
    }
    o.done(l);
  }
}

/** The worktrees that are lanes: those git records directly in the main checkout's `.lanes/worktrees/`. */
export async function laneWorktrees(here: Lane, clone: Clone): Promise<Worktree[]> {
  const folder = real(join(clone.root, WORKTREES));
  return (await worktrees(here)).filter((w) => real(dirname(w.path)) === folder);
}

/** The lanes at `trees`, each with its claims as origin has them now: this fetches origin's main and claims. */
export async function subjectsAt(trees: readonly Worktree[], here: Lane, clone: Clone): Promise<Subject[]> {
  const subjects: Subject[] = [];
  for (const tree of trees) subjects.push(await subjectAt(tree, clone));
  await sync(here);
  await giveClaims(here, subjects);
  return subjects;
}

/**
 * What git or the file system said, when one of them kept close from a lane: that lane fails, and the
 * others still close. Anything else is a mistake of ours, and is thrown.
 */
function trouble(e: unknown): string {
  if (e instanceof Failed || typeof (e as NodeJS.ErrnoException | undefined)?.code === "string") return (e as Error).message;
  throw e;
}

/** Each branch of this clone, with its commit. */
async function branchesHere(git: Git): Promise<Map<string, string>> {
  const out = await git.out(["for-each-ref", "--format=%(objectname) %(refname)", "refs/heads"]);
  return new Map(out.split("\n").filter(Boolean).map((line) => [line.slice(line.indexOf(" ") + 1 + "refs/heads/".length), line.slice(0, line.indexOf(" "))]));
}

async function subjectAt(tree: Worktree, clone: Clone): Promise<Subject> {
  const s: Subject = { tree, name: basename(tree.path), lane: null, unreadable: null, mine: undefined, claims: [], elsewhere: [] };
  if (!clone.records.has(real(join(tree.path, ".git")))) return s;
  try {
    const lane = await openLane(tree.path);
    if (real(lane.top) !== real(tree.path)) throw new Failed("error", `git in ${tree.path} works on ${lane.top}: look at core.worktree in its config`);
    s.mine = await readMine(lane);
    s.lane = lane;
  } catch (e) {
    s.unreadable = trouble(e);
  }
  return s;
}

/**
 * Gives each lane its claims. A claim is the lane's when its record names the lane or this worktree wrote
 * it, as `lanes claim` has it. The machine's name is in the id and can change, so the id under which the
 * worktree last wrote a claim is the lane's too.
 */
async function giveClaims(here: Lane, subjects: readonly Subject[]): Promise<void> {
  const branches = await branchesHere(here.git);
  const all = (await readAll(here)).filter((c) => c.state !== "released");
  for (const s of subjects) {
    if (s.lane === null) continue;
    const { mine } = s;
    const id = laneIdFor(s.tree.path);
    const before = mine && mine.lane.slice(mine.lane.indexOf("/")) === id.slice(id.indexOf("/")) ? mine.lane : id;
    for (const c of all) {
      if (c.lane === id || c.lane === before || c.sha === mine?.sha) (branches.has(c.branch) ? s.claims : s.elsewhere).push(c);
    }
  }
}

async function readShared(here: Lane, subjects: readonly Subject[]): Promise<Shared> {
  const main = await mainSha(here);
  const claims = subjects.flatMap((s) => [...s.claims, ...s.elsewhere]);
  if (claims.length === 0) return { here, main, landed: new Map(), open: undefined, openKnown: true, onOrigin: new Map() };
  const landed = await landedOnMain(here, main, claims.map((c) => c.initiative));
  const host = hostAdapter();
  const open = await host.openBranches(here);
  return { here, main, landed, open, openKnown: open !== undefined || host.name === "none", onOrigin: await onOrigin(here.git, claims.map((c) => c.branch)) };
}

/** The commit each of `branches` is at on origin. One that origin lacks is left out. */
async function onOrigin(git: Git, branches: readonly string[]): Promise<Map<string, string>> {
  const refs = [...new Set(branches)].map((b) => `refs/heads/${b}`);
  const r = await git.run(["ls-remote", "origin", ...refs]);
  if (r.code !== 0) throw new Failed("unreachable", `cannot read origin's branches: ${words(r.stderr)}`);
  const found = new Map<string, string>();
  for (const line of r.stdout.split("\n")) {
    const [sha = "", ref = ""] = line.split("\t");
    // ls-remote also matches a ref that only ends with the name.
    if (refs.includes(ref)) found.set(ref.slice("refs/heads/".length), sha);
  }
  return found;
}

async function closeOne(s: Subject, shared: Shared, l: LaneClosing, dryRun: boolean): Promise<void> {
  const { lane, tree } = s;
  if (s.unreadable !== null) throw new Failed("error", s.unreadable);
  if (lane === null || !existsSync(join(tree.path, ".git"))) return checkGone(tree, shared, l);

  const { branches, recorded } = await checkClaims(s, shared, l);
  const head = await checkCommits(lane, branches, recorded, shared, l);
  await checkWorktrees(lane, tree, branches, shared.here, l);
  checkOperations(lane, l);
  const files = await filesNotCommitted(lane);
  if (files.loose.length > 0) {
    const n = files.loose.length;
    l.unfinished.push({ reason: "loose-files", detail: `${n} file${n === 1 ? " is" : "s are"} not committed: ${files.loose.map(shown).join(", ")}`, fix: "commit and land what you want to keep, or move it out of the lane, and delete the rest" });
  }
  await checkSessions(s, shared.here, l);
  // Last, so that as little time as can be passes before the worktree goes. A new claim is written to
  // `mine` before the lane is switched to its branch.
  if ((await readMine(lane))?.sha !== s.mine?.sha || (await headOf(lane)) !== head) {
    l.unfinished.push({ reason: "changed-meanwhile", detail: "its claim or its HEAD changed while close was looking at it", fix: "run close again once nobody works there" });
  }
  if (l.unfinished.length > 0) {
    if (tree.locked) l.byHand.push(shellLine(["git", "worktree", "unlock", tree.path]));
    l.byHand.push(shellLine(["git", "worktree", "remove", "--force", tree.path]));
    for (const name of new Set(s.claims.filter((c) => namesLaneBranch(c, shared.landed)).map((c) => c.branch))) l.byHand.push(shellLine(["git", "branch", "-D", name]));
    return;
  }
  l.ignored = files.ignored;
  // git's own check is for that folder too, which stays after `git submodule deinit`.
  if (files.submodules.length > 0 || existsSync(join(lane.gitDir, "modules"))) {
    const which = files.submodules.length > 0 ? ` (${files.submodules.map(shown).join(", ")})` : "";
    l.notes.push(`git does not remove a worktree in which a submodule was initialised${which}, and close did not look inside for work of yours. Look there, then remove the lane by hand: ${shellLine(["git", "worktree", "remove", "--force", tree.path])}`);
  }

  const pieces: Piece[] = [{ kind: "worktree", name: tree.path }];
  for (const b of branches) pieces.push({ kind: "branch", name: b.name });
  for (const b of branches) {
    const at = shared.onOrigin.get(b.name);
    if (at === undefined) continue;
    if (!shared.openKnown) {
      l.notes.push(`${b.name} stays on origin: the host could not list its open pull requests, so close cannot tell whether one still needs it`);
    } else if (!b.heads.includes(at)) {
      l.notes.push(movedOnOrigin(b, at));
    } else {
      pieces.push({ kind: "origin-branch", name: b.name });
    }
  }
  const cache = laneCacheOf(tree.path);
  if (existsSync(cache)) pieces.push({ kind: "cache", name: cache });
  if (dryRun) l.removed = pieces;
  else await takeDown(shared.here, pieces, branches, l);
}

/** A lane whose folder, or the `.git` file in it, is gone: git has only its record left. */
async function checkGone(tree: Worktree, shared: Shared, l: LaneClosing): Promise<void> {
  if (existsSync(tree.path)) {
    l.unfinished.push({ reason: "folder-gone", detail: "its .git file is gone, so git cannot tell what the folder holds", fix: `put the file back with ${shellLine(["git", "worktree", "repair", tree.path])}` });
    l.byHand.push(shellLine(["rm", "-rf", tree.path]), "git worktree prune");
    return;
  }
  // On no branch, a commit made there has only that record to name it.
  const n = tree.branch === null && tree.head !== null ? await commitsBeyond(shared.here.git, tree.head, [shared.main]) : 0;
  const only = n === 0 ? "" : `, and that record alone may name ${n === null ? "commits" : `${n} commit${n === 1 ? "" : "s"}`} not on main`;
  const keep = n === 0 ? "" : `keep them if you want them (git branch <new name> ${short(tree.head ?? "")}), then `;
  // prune passes over a locked one, whose folder may be on a disk that is not there now.
  const unlock = tree.locked ? [shellLine(["git", "worktree", "unlock", tree.path])] : [];
  l.unfinished.push({ reason: "folder-gone", detail: `its folder is gone${tree.locked ? ", and its worktree is locked" : ""}${only}`, fix: `${keep}clear the record with ${[...unlock, "git worktree prune"].join(", then ")}` });
  l.byHand.push(...unlock, "git worktree prune");
}

/** Checks what git's list of worktrees says of the lane's: locked, holding another, or a branch in use elsewhere. */
async function checkWorktrees(lane: Lane, tree: Worktree, branches: readonly LandedBranch[], here: Lane, l: LaneClosing): Promise<void> {
  if (tree.locked) l.unfinished.push({ reason: "worktree-locked", detail: "its worktree is locked", fix: `unlock it if whoever locked it is done: ${shellLine(["git", "worktree", "unlock", tree.path])}` });
  for (const w of await worktrees(here)) {
    if (w.path === tree.path) continue;
    const on = branches.find((b) => w.branch === `refs/heads/${b.name}`);
    if (on) l.unfinished.push({ reason: "branch-in-use", detail: `its branch ${on.name} is checked out in ${w.path}`, fix: "switch that checkout to another branch" });
    if (`${real(w.path)}/`.startsWith(`${real(tree.path)}/`)) {
      l.unfinished.push({ reason: "worktree-inside", detail: `another worktree is inside it, ${w.path}`, fix: `take that one down first: ${shellLine(["git", "worktree", "remove", w.path])}` });
    }
  }
  // git lists a checkout that is rebasing or bisecting a branch as on none. It needs the branch to finish.
  for (const dir of [here.commonDir, ...(await recordFolders(here.commonDir))]) {
    if (real(dir) === real(lane.gitDir)) continue;
    const names = await Promise.all(["rebase-merge/head-name", "rebase-apply/head-name", "BISECT_START"].map((f) => readFile(join(dir, f), "utf8").catch(() => "")));
    const on = branches.find((b) => names.some((n) => n.trim().replace(/^refs\/heads\//, "") === b.name));
    if (on) l.unfinished.push({ reason: "branch-in-use", detail: `its branch ${on.name} is being rebased or bisected in another checkout, whose git folder is ${dir}`, fix: "finish that there, or abort it" });
  }
}

/** What git keeps in a worktree's git folder while an operation is stopped, and what that operation is. */
const OPERATIONS: ReadonlyArray<[string, string]> = [
  ["rebase-merge", "a rebase"],
  ["rebase-apply", "a rebase or a git am"],
  ["MERGE_HEAD", "a merge"],
  ["MERGE_AUTOSTASH", "a merge"],
  ["CHERRY_PICK_HEAD", "a cherry-pick"],
  ["REVERT_HEAD", "a revert"],
  ["sequencer", "a cherry-pick or a revert"],
];

/**
 * Checks that no operation is stopped in the lane. An uncommitted edit put aside for it (`--autostash`),
 * and the commits and patches it has yet to apply, may be named nowhere but in the worktree's git folder,
 * and `git status` lists none of them.
 */
function checkOperations(lane: Lane, l: LaneClosing): void {
  const stopped = OPERATIONS.find(([file]) => existsSync(join(lane.gitDir, file)));
  if (stopped) l.unfinished.push({ reason: "operation-open", detail: `${stopped[1]} is not finished in it, and may hold edits or commits that are nowhere else`, fix: "finish it or abort it in the lane: git status there says how" });
}

async function headOf(lane: Lane): Promise<string> {
  return (await lane.git.run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])).stdout.trim();
}

/**
 * Whether the claim names a branch as `lanes claim` names one, `<epic>/<id>-<slug>`, with the epic main's
 * plan gives a ticket that landed. Anyone who can push can write a claim, so one that names another
 * branch, main say, is no reason to delete that.
 */
function namesLaneBranch(c: StoredClaim, landed: ReadonlyMap<string, string>): boolean {
  const slash = c.branch.lastIndexOf("/");
  const epic = landed.get(`${c.initiative}/${c.ticket}`) ?? c.branch.slice(0, slash);
  return slash > 0 && epic === c.branch.slice(0, slash) && c.branch.startsWith(`${c.ticket.slice(c.ticket.lastIndexOf(".") + 1)}-`, slash + 1);
}

/** The commit a claim records for its landing, if it is one. */
function landedAt(c: StoredClaim): string | null {
  return c.head !== undefined && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(c.head) ? c.head : null;
}

/**
 * The branches the lane's landed claims name, and every commit such a claim records, also one whose branch
 * is no longer in this clone. What keeps a claim from counting as landed goes to `l`.
 */
async function checkClaims(s: Subject, shared: Shared, l: LaneClosing): Promise<{ branches: LandedBranch[]; recorded: string[] }> {
  const tips = await branchesHere(shared.here.git);
  const branches = new Map<string, LandedBranch>();
  const recorded: string[] = [];
  for (const c of s.elsewhere) {
    const head = landedAt(c);
    if (head === null || !shared.landed.has(`${c.initiative}/${c.ticket}`)) continue;
    recorded.push(head);
    const at = shared.onOrigin.get(c.branch);
    if (at !== undefined && namesLaneBranch(c, shared.landed)) {
      const where = at === head ? "" : `, at ${short(at)} and not at the ${short(head)} it landed`;
      l.notes.push(`${c.branch}, which a lane of this name landed, is still on origin${where}. It is not in this clone, so close leaves it. To delete it: ${shellLine(["git", "push", "origin", "--delete", c.branch])}`);
    }
  }
  for (const c of s.claims) {
    const ticket = `ticket ${shown(c.ticket)} of ${shown(c.initiative)}`;
    const state = view(c, shared.landed.has(`${c.initiative}/${c.ticket}`), Date.now(), shared.open)?.state;
    const head = landedAt(c);
    const tip = tips.get(c.branch);
    const drop = `if its branch holds nothing you want, take the lane off it and delete it here (${offBranch(s.tree.path)}, then ${shellLine(["git", "branch", "-D", c.branch])})`;
    if (!namesLaneBranch(c, shared.landed)) {
      l.unfinished.push({ reason: "not-a-lane-branch", detail: `its claim on ${ticket} names ${shown(c.branch)}, which is no branch of that ticket's`, fix: "find out who wrote that claim (lanes events), and remove the lane by hand" });
    } else if (state !== "landed") {
      const fix =
        state === "landing"
          ? "merge its pull request"
          : state === "held"
            ? "land it and have its pull request merged, or give it up with .lanes/lanes release in the lane"
            : `claim it again in the lane and land it; or, ${drop}`;
      l.unfinished.push({ reason: "claim-open", detail: `its claim on ${ticket} is ${state}`, fix });
    } else if (head === null) {
      l.unfinished.push({
        reason: "landing-not-recorded",
        detail: `${ticket} is on main, but the lane's claim on it records no commit, so close cannot tell whether all of ${c.branch} landed`,
        fix: `see for yourself that it did; then, ${drop}`,
      });
    } else if (tip !== undefined) {
      const b = branches.get(c.branch) ?? { name: c.branch, tip, heads: [] };
      b.heads.push(head);
      recorded.push(head);
      branches.set(c.branch, b);
    }
  }
  for (const b of branches.values()) {
    const pull = shared.open?.get(b.name);
    if (pull !== undefined) l.unfinished.push({ reason: "pull-request-open", detail: `the pull request of ${b.name} is still open: ${shown(pull)}`, fix: "merge it or close it" });
  }
  return { branches: [...branches.values()], recorded };
}

/** The command that puts the lane back on main, off whichever branch it is on. */
function offBranch(path: string): string {
  return shellLine(["git", "-C", path, "checkout", "--detach", "origin/main"]);
}

/**
 * Checks that each branch that would go, the lane's HEAD, and any ref of the worktree's own (which goes
 * with it, as an unfinished bisect's do) has no commit but those on main and those the lane's landed claims
 * record. Returns the commit HEAD is at, or "" before the first one.
 */
async function checkCommits(lane: Lane, branches: readonly LandedBranch[], recorded: readonly string[], shared: Shared, l: LaneClosing): Promise<string> {
  const tell = async (what: string, tip: string, heads: readonly string[], fix: string): Promise<void> => {
    const n = await commitsBeyond(lane.git, tip, [shared.main, ...heads]);
    if (n === 0) return;
    const detail = n === null ? `git could not compare ${what} with main` : `${what} has ${n} commit${n === 1 ? " that is" : "s that are"} neither on main nor in a landing this lane recorded`;
    l.unfinished.push({ reason: "unlanded-commit", detail, fix });
  };

  const symbolic = (await lane.git.run(["symbolic-ref", "--quiet", "HEAD"])).stdout.trim();
  const on = symbolic.startsWith("refs/heads/") ? symbolic.slice("refs/heads/".length) : null;
  for (const b of branches) {
    // `--keep` leaves an uncommitted edit as it is, or refuses; `--hard` would throw it away.
    const back = b.name === on ? ["git", "-C", lane.top, "reset", "--keep", b.heads[0] ?? ""] : ["git", "branch", "-f", b.name, b.heads[0] ?? ""];
    await tell(b.name, b.tip, b.heads, `see whether they landed all the same, as after a push that was not lanes land; keep what did not on another branch (git branch <new name> ${shellLine([b.name])}); then put this one back to what the lane landed (${shellLine(back)})`);
  }
  // No commit yet on a branch just begun: nothing to lose there but files.
  const head = await headOf(lane);
  if (head !== "" && !branches.some((b) => b.name === on)) {
    const last = on === null ? (await lane.git.run(["rev-parse", "--abbrev-ref", "@{-1}"])).stdout.trim() : "";
    const what = on ?? `the lane's detached HEAD${last && last !== "@{-1}" ? `, last on ${last},` : ""}`;
    const keep = on === null ? `keep them on a branch if you want them (git branch <new name> ${short(head)}), then put the lane` : "they stay on that branch; put the lane";
    await tell(what, head, on === null ? recorded : [], `${keep} back on main (${offBranch(lane.top)})`);
  }
  const own = await lane.git.out(["for-each-ref", "--format=%(objectname) %(refname)", "refs/worktree", "refs/bisect", "refs/rewritten"]);
  for (const line of own.split("\n").filter(Boolean)) {
    const [sha = "", ref = ""] = line.split(" ");
    if (!ref.startsWith(`${NS}/`)) await tell(ref, sha, recorded, `keep them on a branch if you want them, then delete that ref (${shellLine(["git", "-C", lane.top, "update-ref", "-d", ref])})`);
  }
  return head;
}

/** How many commits `tip` has that none of `others` has; null when git cannot say. One this clone lacks is left out. */
async function commitsBeyond(git: Git, tip: string, others: readonly string[]): Promise<number | null> {
  const known: string[] = [];
  for (const sha of others) if (await git.test(["cat-file", "-e", `${sha}^{commit}`])) known.push(sha);
  const r = await git.run(["rev-list", "--count", tip, "--not", ...known]);
  return r.code === 0 && /^\d+$/.test(r.stdout.trim()) ? Number(r.stdout.trim()) : null;
}

/**
 * For each git command that works on a lane's files. A relative `core.hooksPath`, as husky sets it, or a
 * relative `core.fsmonitor` names a file of the worktree git works in: in a lane, one its agent can have
 * written, which would run here outside the lane's sandbox. git hands these settings on to the
 * `git status` that `git worktree remove` starts.
 */
export const RUN_NOTHING_OF_THE_LANES = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

/** Settings of the person's under which `git status` could take a changed file for an unchanged one; `core.fsmonitor` is one more. */
const SEE_EVERY_CHANGE = ["core.untrackedCache=false", "core.trustctime=true", "core.checkStat=default"].flatMap((c) => ["-c", c]);

/**
 * The lane's files that are changed, staged or untracked, and those git ignores, as `git status` gives
 * them, with nothing hidden: neither untracked files (`status.showUntrackedFiles`) nor an edit to a file
 * marked `skip-worktree` or `assume-unchanged`. Those marks are taken off in a copy of the index, and
 * only from files that are there, since a sparse checkout marks each file it leaves out.
 *
 * Two kinds of file git never reports are added: those in the folder of a submodule that is not
 * initialised, as none is in a new worktree, and a repository somebody made inside a tracked folder.
 *
 * git is kept out of submodules (`dirty`): a lane can put a repository of its own there, whose config
 * git would obey. An initialised one is named in `submodules`, and `git worktree remove` refuses it.
 */
async function filesNotCommitted(lane: Lane): Promise<{ loose: string[]; ignored: string[]; submodules: string[] }> {
  const read = async (args: string[], index?: string, input?: string): Promise<string> => {
    const env = index === undefined ? {} : { env: { GIT_INDEX_FILE: index } };
    const r = await lane.git.run(["--no-optional-locks", ...RUN_NOTHING_OF_THE_LANES, ...SEE_EVERY_CHANGE, ...args], { ...env, ...(input === undefined ? {} : { input }) });
    if (r.code !== 0) throw new Failed("error", `git ${args[0]} failed in ${lane.top}, so close cannot tell whether it holds uncommitted files: ${words(r.stderr)}`);
    return r.stdout;
  };
  // Each entry is `<tag> <mode> <object> <stage>`, a tab, and the path.
  const tracked = (await read(["ls-files", "-s", "-v", "-z"])).split("\0").filter(Boolean).map((e) => ({ tag: e.charAt(0), submodule: e.startsWith("160000", 2), path: e.slice(e.indexOf("\t") + 1) }));
  const marked = tracked.filter((t) => !t.submodule && /[a-zS]/.test(t.tag) && isThere(join(lane.top, t.path))).map((t) => t.path);
  const unreported: string[] = [];
  const submodules: string[] = [];
  const folders = new Set<string>();
  for (const t of tracked) {
    if (t.submodule && isRepository(join(lane.top, t.path))) submodules.push(t.path);
    else if (t.submodule) unreported.push(...(await filesUnder(join(lane.top, t.path))).map((f) => `${t.path}/${f}`));
    for (let f = dirname(t.path); f !== "." && !folders.has(f); f = dirname(f)) folders.add(f);
  }
  for (const f of folders) if (existsSync(join(lane.top, f, ".git"))) unreported.push(`${f}/.git`);
  let copy: string | undefined;
  try {
    let index: string | undefined;
    if (marked.length > 0) {
      copy = await mkdtemp(join(tmpdir(), "bmad-lanes-index-"));
      index = join(copy, "index");
      await copyFile((await read(["rev-parse", "--path-format=absolute", "--git-path", "index"])).replace(/\n$/, ""), index);
      // git takes one of these marks off in a call, not both.
      for (const mark of ["assume-unchanged", "skip-worktree"]) await read(["update-index", `--no-${mark}`, "-z", "--stdin"], index, marked.map((p) => `${p}\0`).join(""));
    }
    const status = await read(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=dirty"], index);
    const entries = status.split("\0").filter(Boolean);
    const of = (ignored: boolean): string[] => entries.filter((e) => e.startsWith("!! ") === ignored).map((e) => e.slice(3));
    return { loose: [...of(false), ...unreported], ignored: of(true), submodules };
  } finally {
    if (copy !== undefined) await rm(copy, { recursive: true, force: true });
  }
}

function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether git takes `folder` for the top of a repository: its `.git` is a git folder, or a file that names one. */
function isRepository(folder: string): boolean {
  try {
    const dotGit = join(folder, ".git");
    const dir = statSync(dotGit).isDirectory() ? dotGit : resolve(folder, /^gitdir: (.+)/.exec(readFileSync(dotGit, "utf8"))?.[1] ?? "");
    return ["HEAD", "objects", "refs"].every((f) => existsSync(join(dir, f)));
  } catch {
    return false;
  }
}

/** Every file under `folder`, by its path from there; none when `folder` is no folder. */
async function filesUnder(folder: string): Promise<string[]> {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return [];
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((e) => !e.isDirectory()).map((e) => join(e.parentPath, e.name).slice(folder.length + 1));
}

async function checkSessions(s: Subject, here: Lane, l: LaneClosing): Promise<void> {
  let running;
  try {
    running = await sessionsIn(s.tree.path, here.top, { whole: true });
  } catch (e) {
    // Without Claude Code on this machine, no session of its runs. But start opens a lane only where
    // there is one, so where start made the lane's cache, it is this PATH that lacks it.
    const missing = (e as NodeJS.ErrnoException).code === "ENOENT";
    if (missing && !existsSync(laneCacheOf(s.tree.path))) {
      l.notes.push("there is no claude on PATH, so close did not look for a Claude Code session in the lane");
      return;
    }
    running = { unknown: missing ? "there is no claude on PATH, though start opened this lane with one" : (e as Error).message };
  }
  if (!Array.isArray(running)) {
    l.unfinished.push({ reason: "sessions-unknown", detail: `close could not check whether a Claude Code session runs in it. claude agents --json gave no list to rely on: ${shown(running.unknown)}`, fix: "run close in a terminal of your own, with a Claude Code whose claude agents --json works" });
  } else if (running[0]) {
    const [first, ...others] = running;
    const { which, back } = describeSessions(s.name, first, others);
    l.unfinished.push({ reason: "session-open", detail: `a Claude Code session is open in it${which}`, fix: `${back} and close it` });
  }
}

function movedOnOrigin(b: LandedBranch, at: string): string {
  return `${b.name} stays on origin: it is at ${short(at)} there, not at ${b.heads.map(short).join(" or ")}, which the lane landed. "Update branch" on the pull request does that, and so does a later push`;
}

/** Removes `pieces` in order. Nothing follows a worktree git would not remove. */
async function takeDown(here: Lane, pieces: readonly Piece[], branches: readonly LandedBranch[], l: LaneClosing): Promise<void> {
  const failures: string[] = [];
  l.left = [...pieces];
  const settled = (p: Piece): void => {
    l.left = l.left.filter((q) => q !== p);
  };
  for (const piece of pieces) {
    const branch = branches.find((b) => b.name === piece.name);
    let failed: string | null = null;
    if (piece.kind === "worktree") {
      // git looks for loose files once more, and is told to count untracked ones whatever the config says.
      const r = await here.git.run([...RUN_NOTHING_OF_THE_LANES, "-c", "status.showUntrackedFiles=all", "worktree", "remove", piece.name]);
      if (r.code !== 0) {
        l.failure = words(r.stderr);
        const recorded = (await worktrees(here)).some((w) => w.path === piece.name);
        if (recorded) l.ignored = [];
        else l.notes.push(`git no longer records ${piece.name} as a worktree, and deleted what it could of it`);
        l.byHand = l.left.map((p) => handCommand(p, recorded));
        return;
      }
    } else if (piece.kind === "branch" && branch) {
      // The comparison was with this commit, so the branch goes only while it is still there. It could
      // be a symbolic ref, and without --no-deref git would delete the branch that one names.
      const r = await here.git.run(["update-ref", "--no-deref", "-d", `refs/heads/${branch.name}`, branch.tip]);
      if (r.code !== 0) failed = words(r.stderr);
    } else if (piece.kind === "origin-branch" && branch) {
      const gone = await deleteOnOrigin(here.git, branch);
      if (gone.note !== undefined) {
        l.notes.push(gone.note);
        settled(piece);
        continue;
      }
      failed = gone.failed;
    } else if (piece.kind === "cache") {
      try {
        await rm(piece.name, { recursive: true, force: true });
      } catch (e) {
        failed = (e as Error).message;
      }
    }
    if (failed === null) {
      l.removed.push(piece);
      settled(piece);
    } else failures.push(failed);
  }
  if (failures.length > 0) l.failure = failures.join("; ");
  l.byHand = l.left.map((p) => handCommand(p, true));
}

/** Deletes origin's copy of `b`, if it is still at the commit that landed when origin gets the push. */
async function deleteOnOrigin(git: Git, b: LandedBranch): Promise<{ failed: string | null; note?: string }> {
  const ref = `refs/heads/${b.name}`;
  let why = "";
  for (const head of b.heads) {
    const r = await git.run(["push", "--porcelain", `--force-with-lease=${ref}:${head}`, "origin", `:${ref}`]);
    if (r.code === 0) return { failed: null };
    // `git push --porcelain` says on stdout what became of a ref: `!`, the ref, then the reason.
    why = r.stdout.split("\n").find((line) => line.startsWith("!"))?.split("\t")[2] ?? words(r.stderr);
  }
  try {
    const at = (await onOrigin(git, [b.name])).get(b.name);
    if (at === undefined) return { failed: null, note: `${b.name} was gone from origin already` };
    if (!b.heads.includes(at)) return { failed: null, note: movedOnOrigin(b, at) };
  } catch {
    // Origin cannot be asked: the push's own words say why.
  }
  return { failed: `origin would not delete ${b.name}: ${why}` };
}

/** What a person types to remove `p`. */
function handCommand(p: Piece, recorded: boolean): string {
  if (p.kind === "branch") return shellLine(["git", "branch", "-D", p.name]);
  if (p.kind === "origin-branch") return shellLine(["git", "push", "origin", "--delete", p.name]);
  return p.kind === "worktree" && recorded ? shellLine(["git", "worktree", "remove", "--force", p.name]) : shellLine(["rm", "-rf", p.name]);
}

/** A command's error output on one line. */
function words(stderr: string): string {
  return stderr.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 4).join("; ") || "it gave no reason";
}

const short = (sha: string): string => sha.slice(0, 7);

/** Control, format and line-breaking characters. */
const ODD = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** `text` with every odd character escaped. */
export function escaped(text: string): string {
  return text.replace(ODD, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);
}

/** A name somebody else chose, in quotes and `escaped`. */
export function quoted(name: string): string {
  return escaped(JSON.stringify(name));
}

/** A name for a terminal, from a file or a claim whose author chose it: `quoted` when it has an odd character. */
export function shown(name: string): string {
  return name.search(ODD) < 0 ? name : quoted(name);
}

/** What went wrong with a lane, when a removal failed or git could not read the lane. */
function failedLine(l: LaneClosing): string {
  return l.left.length > 0 ? `lane ${l.lane} is not all gone: ${l.failure}` : `lane ${l.lane} could not be checked, so nothing of it was removed: ${l.failure}`;
}

function pieceLists(l: LaneClosing): string[] {
  const names = (pieces: readonly Piece[]): string => pieces.map((p) => (p.kind === "origin-branch" ? `${p.name} on origin` : p.name)).join(", ");
  return [...(l.removed.length > 0 ? [`gone: ${names(l.removed)}`] : []), ...(l.left.length > 0 ? [`left: ${names(l.left)}`] : [])];
}

const LABEL: Record<Piece["kind"], string> = { worktree: "worktree", branch: "branch", "origin-branch": "on origin", cache: "cache" };

/** What a person reads about one lane. */
export function closingLines(l: LaneClosing, opts: { dryRun: boolean; named: boolean }): string[] {
  const piece = (p: Piece): string => `  ${LABEL[p.kind].padEnd(9)}  ${p.name}`;
  const lines: string[] = [];
  const reasons = l.unfinished.flatMap((u) => [`  ${u.detail}`, `    to settle it: ${u.fix}`]);
  if (l.failure === null && l.unfinished.length > 0) {
    lines.push(`lane ${l.lane} is not finished, so it stays:`, ...reasons);
    if (opts.named) lines.push(`  by hand, losing what the lane still holds: ${l.byHand.join(" && ")}`);
  } else if (l.failure !== null) {
    lines.push(failedLine(l), ...reasons);
    if (l.removed.length > 0) lines.push(" gone:", ...l.removed.map(piece));
    if (l.left.length > 0) lines.push(" left:", ...l.left.map(piece));
    if (l.byHand.length > 0) lines.push(" by hand, once you have looked:", ...l.byHand.map((c) => `  ${c}`));
  } else {
    lines.push(`lane ${l.lane} ${opts.dryRun ? "is finished; close would remove:" : "is closed. Removed:"}`, ...l.removed.map(piece));
  }
  if (l.ignored.length > 0) lines.push(`  with the worktree ${opts.dryRun ? "would go" : "went"} what git ignores in it:`, ...l.ignored.map((f) => `    ${shown(f)}`));
  for (const n of l.notes) lines.push(`  note: ${n}`);
  return lines;
}
