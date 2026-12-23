/**
 * `bmad-lanes next` (ADR 0013): of everything that waits for the person, the one thing that comes first,
 * with what to do about it, and how many follow. It reads the claims, the lanes of this clone, their
 * Claude Code sessions and the open pull requests, and changes none of them.
 *
 * In this order: a session that waits for an answer, a pull request to merge, a lane that stopped, a
 * finished lane to close. Work a lane is doing itself, and pull requests whose checks still run, are listed
 * apart. What it cannot read it says, and never takes for passed, clean, stopped or finished.
 *
 * It is no verb of the contract, since it reads this machine's sessions and worktrees. Pull requests to
 * merge come from every lane of the project, the rest from this clone's.
 */

import { hasInitiative, next as planAt, treeAt } from "./bmad.ts";
import { claimRef, history, mainSha, readAll, view, type StoredClaim } from "./claims.ts";
import { checkedClone, mainCheckoutAround, type Clone } from "./clone.ts";
import { close, CloseStopped, laneWorktrees, namesLaneBranch, quoted, RUN_NOTHING_OF_THE_LANES, shown, subjectsAt, type LaneClosing, type Subject } from "./close.ts";
import { EXIT, type ClaimState, type Ticket } from "./contract.ts";
import { Failed } from "./errors.ts";
import type { CheckState, OpenPull } from "./github.ts";
import { hostAdapter } from "./host.ts";
import { laneIdFor, openLane, TICKET, type Lane } from "./lane.ts";
import { VERSION } from "./package-info.ts";
import { describeSessions, sessions, within, type RunningSession } from "./sessions.ts";
import { shellLine } from "./terminals.ts";
import { branchOnOrigin, conflictsRef, conflictsWithMain, landedOnMain, ready as lanesReady, toBlocked } from "./verbs.ts";

/** What a person has to do something about, in the order of `items`. */
export type ItemKind = "session-waits" | "merge" | "lane-stopped" | "lane-finished";

/**
 * What the person has nothing to do about yet, or here:
 *
 *   at-work           a session is on its pull request's failed check or conflict
 *   not-here          the same trouble, in a lane that is not in this clone, or whose folder is gone
 *   checks-running    checks of its pull request still run
 *   sessions-unknown  it needs somebody, or is finished, unless a session is at work, which nobody can say
 */
export type ApartKind = "at-work" | "not-here" | "checks-running" | "sessions-unknown";

interface About {
  /** The ticket it is about; null for a lane without one. */
  initiative: string | null;
  ticket: string | null;
  /** The lane's name in this clone, as `start` and `close` take it; for a lane that is not here, its id. */
  lane: string;
  /** Its worktree, when it is in this clone. */
  path: string | null;
  /** Its open pull request, when there is one. */
  url: string | null;
  /** How things stand, in a sentence. */
  what: string;
  /** The checks that failed, or were cancelled. Whoever wrote a workflow chose the names: data. */
  checks?: string[];
  /** The files in which its branch conflicts with main. Data, too. */
  conflicts?: string[];
}

export interface Item extends About {
  kind: ItemKind;
  /** What to do, step by step. */
  do: string[];
  /** Of a session that waits: for what, as Claude Code puts it; null when it does not say. */
  waitingFor?: string | null;
}

export interface Apart extends About {
  kind: ApartKind;
}

export interface Unread {
  what: "sessions" | "claims" | "pull-requests" | "checks" | "conflicts" | "lane" | "ready";
  /** What it concerns, when that is one ticket or one lane. */
  ticket: string | null;
  lane: string | null;
  url: string | null;
  detail: string;
}

export interface NextResult {
  ok: true;
  command: "next";
  /** CLAUDE_CONFIG_DIR, the Claude account whose sessions it could see; null for the default folder. */
  claudeConfigDir: string | null;
  items: Item[];
  apart: Apart[];
  unread: Unread[];
  /** With no item: the tickets `lanes ready` lists. Null when there is one, or when they cannot be read. */
  ready: Ticket[] | null;
}

/** The claims, lanes and pull requests, read together. */
interface Project {
  here: Lane;
  /** origin/main's commit. */
  main: string;
  subjects: Subject[];
  /** Those whose record can be relied on (`sound`, `namesLaneBranch`), here and in `subjects`. */
  claims: StoredClaim[];
  /** The refs of the others. */
  unsound: string[];
  state: (c: StoredClaim) => ClaimState | undefined;
  /** Undefined when the host cannot say, for the reason in `noPulls`. */
  pulls: OpenPull[] | undefined;
  noPulls: string;
}

/** What keeps a pull request from being merged, and is work for its lane. */
interface Trouble {
  checks?: string[];
  conflicts?: string[];
}

export async function next(cwd: string): Promise<NextResult> {
  // A lane asks for its project: the main checkout is found from the lane's path, which its agent cannot choose.
  const clone = await checkedClone(mainCheckoutAround(cwd) ?? cwd, "next");
  // First of all, since it also takes out of the environment what would point git at another repository.
  const closings = await whatCloseSays(clone.root);
  const here = await openLane(clone.root);
  // Before the claims: a session that lands between the two reads was at work, and is not taken for stopped.
  const running = await everySession(clone.root);
  const p = await readProject(here, clone);

  const r: NextResult = { ok: true, command: "next", claudeConfigDir: process.env["CLAUDE_CONFIG_DIR"] || null, items: [], apart: [], unread: [], ready: null };
  if (!Array.isArray(running) && p.subjects.length > 0) {
    r.unread.push({ what: "sessions", ticket: null, lane: null, url: null, detail: `Claude Code's sessions: ${shown(running.unknown)}. So next cannot tell which lanes wait for you, have stopped or can be closed. A terminal of your own may show them` });
  }
  const lanes = p.subjects.map((s) => ({ s, sessions: Array.isArray(running) ? within(s.tree.path, running) : null }));
  for (const { s, sessions: open } of lanes) {
    if (open?.some((x) => x.doing === null)) {
      r.unread.push({ what: "sessions", ticket: null, lane: s.name, url: null, detail: "Claude Code gives a session in it a state that this version of bmad-lanes does not know" });
    }
  }

  for (const ref of p.unsound) {
    r.unread.push({ what: "claims", ticket: null, lane: null, url: null, detail: `the claim at ${shown(ref)}: its record does not fit that ticket, so lanes may not have written it. next says nothing more of it` });
  }

  const { merges, stopped } = await landings(p, lanes, r);
  for (const { s, sessions: open } of lanes) {
    r.items.push(...waiting(s, open ?? []));
    stopped.push(...(await stoppedIn(p, s, open, r)));
  }
  r.items.push(...merges, ...stopped);
  for (const l of closings) finished(p, l, lanes.find(({ s }) => s.tree.path === l.path), r);

  if (r.items.length === 0) {
    try {
      r.ready = (await lanesReady(clone.root, {})).ready;
    } catch (e) {
      if (!(e instanceof Failed) || e.reason === "unreachable") throw e;
      r.unread.push({ what: "ready", ticket: null, lane: null, url: null, detail: `the tickets that are ready to start: ${e.message}` });
    }
  }
  return r;
}

/** What `close` says of each lane: whether it is finished, and if not, why. */
async function whatCloseSays(root: string): Promise<LaneClosing[]> {
  try {
    return (await close(root, { lane: null, dryRun: true, done: () => {} })).lanes;
  } catch (e) {
    if (!(e instanceof CloseStopped)) throw e;
    // A lane it could not check fails it, and the others have their answer all the same.
    if (e.result.lanes.length > 0) return e.result.lanes;
    throw new Failed(e.code === EXIT.unreachable ? "unreachable" : "error", e.message);
  }
}

async function everySession(root: string): Promise<RunningSession[] | { unknown: string }> {
  try {
    return await sessions(root, { whole: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return { unknown: "there is no claude on PATH" };
  }
}

/**
 * A pull request that is not in the list was closed, or it merged after main was read, or opened after the
 * host answered. So the host is asked before origin, and when one is missing both are asked once more.
 */
async function readProject(here: Lane, clone: Clone): Promise<Project> {
  const host = hostAdapter();
  for (let again = false; ; again = true) {
    let pulls: OpenPull[] | undefined;
    let noPulls = "";
    try {
      pulls = await host.openPulls(here);
    } catch (e) {
      if (!(e instanceof Failed)) throw e;
      noPulls = e.message;
    }
    const subjects = await subjectsAt(await laneWorktrees(here, clone), here, clone);
    const main = await mainSha(here);
    const all = (await readAll(here)).filter((c) => c.state !== "released");
    const landed = await landedOnMain(here, main, all.filter(sound).map((c) => c.initiative));
    const claims = all.filter((c) => sound(c) && namesLaneBranch(c, landed));
    const unsound = all.filter((c) => !claims.includes(c)).map((c) => c.ref);
    for (const s of subjects) s.claims = s.claims.filter((c) => !unsound.includes(c.ref));
    const open = pulls && new Map(pulls.map((x) => [x.branch, x.url]));
    const now = Date.now();
    const state = (c: StoredClaim): ClaimState | undefined => view(c, landed.has(`${c.initiative}/${c.ticket}`), now, open)?.state;
    if (again || !claims.some((c) => c.state === "landing" && state(c) === "expired")) return { here, main, subjects, claims, unsound, state, pulls, noPulls };
  }
}

/**
 * Whether a claim's record fits its ref, and its names are ones lanes writes. Anyone who can push can write a
 * claim, and `next` puts these names in commands for a person to type: a ticket `--loop` would be a flag.
 */
function sound(c: StoredClaim): boolean {
  const names = [c.initiative, c.branch, c.lane];
  return TICKET.test(c.ticket) && claimRef(c.initiative, c.ticket) === c.ref && names.every((n) => !n.startsWith("-") && shown(n) === n);
}

interface LaneNow {
  s: Subject;
  /** Null when nobody can say. */
  sessions: RunningSession[] | null;
}

function about(c: StoredClaim | undefined, s: Subject | undefined, url: string | null = null): Omit<About, "what"> {
  return { initiative: c?.initiative ?? null, ticket: c?.ticket ?? null, lane: s?.name ?? c?.lane ?? "", path: s?.tree.path ?? null, url };
}

/** The lane's claim that its worktree wrote last: the only one `lanes land` acts on there. */
function newest(s: Subject): StoredClaim | undefined {
  return s.claims.find((c) => c.ref === s.mine?.ref);
}

/** The sessions that wait for the person, each an item of its own. */
function waiting(s: Subject, open: readonly RunningSession[]): Item[] {
  return open
    .filter((x) => x.doing === "waits")
    .map((x) => ({
      kind: "session-waits",
      ...about(newest(s), s),
      what: x.waitingFor === null ? "its session waits for you, and Claude Code does not say for what" : `its session waits for you: ${x.waitingFor}`,
      do: [`${toSession(s, [x])} and answer it`],
      waitingFor: x.waitingFor,
    }));
}

/** Looks at each pull request a lane landed: those to merge, in order, and those in trouble with nobody on them. */
async function landings(p: Project, lanes: readonly LaneNow[], r: NextResult): Promise<{ merges: Item[]; stopped: Item[] }> {
  const merges: Array<{ claim: StoredClaim; item: Item }> = [];
  const stopped: Item[] = [];
  const waits = p.claims.filter((c) => p.state(c) === "landing");
  if (p.pulls === undefined && waits.length > 0) {
    const which = waits.map((c) => shown(`${c.ticket} of ${c.initiative}`)).join(", ");
    r.unread.push({ what: "pull-requests", ticket: null, lane: null, url: null, detail: `the pull requests and their checks: ${shown(p.noPulls)}. So next cannot tell which of these can be merged: ${which}` });
  }
  for (const c of waits) {
    const lane = lanes.find(({ s }) => s.claims.some((k) => k.ref === c.ref));
    const pull = p.pulls?.find((x) => x.branch === c.branch);
    const base = about(c, lane?.s, pull?.url ?? null);
    const unread = (what: Unread["what"], detail: string): void => void r.unread.push({ what, ticket: c.ticket, lane: base.lane, url: base.url, detail });

    const tip = await branchOnOrigin(p.here, c.branch, conflictsRef()).catch(() => undefined);
    const conflicts = tip === undefined ? null : await conflictsWithMain(p.here, tip);
    if (conflicts === null) unread("conflicts", "whether its branch conflicts with main: it is gone from origin or could not be fetched, git named no file, or git is older than 2.41");
    if (pull && !pull.allChecks) unread("checks", "every check of its pull request: GitHub withheld some from this token, or there are more than 100");

    // After a push the host can list the older commit for a moment, with checks that no longer count.
    const checks = pull && pull.head === tip ? pull.checks : [];
    const named = (state: CheckState): string[] => [...new Set(checks.filter((k) => k.state === state).map((k) => k.name))];
    const failed = named("failed");
    if ((conflicts?.length ?? 0) > 0 || failed.length > 0) {
      stopped.push(...troubled(p, c, lane, base, { ...(failed.length > 0 ? { checks: failed } : {}), ...(conflicts?.length ? { conflicts } : {}) }, r));
      continue;
    }
    if (!pull || tip === undefined) continue;
    if (pull.head !== tip || named("pending").length > 0) {
      r.apart.push({ kind: "checks-running", ...base, what: pull.head === tip ? "checks of its pull request still run" : "its newest commit has just been pushed, and its checks are still to come" });
      continue;
    }
    if (pull.draft || conflicts === null || !pull.allChecks) continue;
    const behind = !(await p.here.git.test(["merge-base", "--is-ancestor", p.main, tip]));
    merges.push({ claim: c, item: toMerge(base, pull, named("cancelled"), behind) });
  }
  return { merges: await inOrder(p, merges), stopped };
}

function toMerge(base: Omit<About, "what">, pull: OpenPull, cancelled: string[], behind: boolean): Item {
  const url = shown(pull.url);
  const which = list(cancelled);
  const what =
    pull.checks.length === 0
      ? "no check has run on its pull request, which does not conflict with main"
      : cancelled.length > 0
        ? `its pull request does not conflict with main, but was not fully checked: ${which} ${cancelled.length === 1 ? "was" : "were"} cancelled`
        : "its pull request does not conflict with main, and each of its checks passed or was skipped";
  const steps: string[] = [];
  if (behind) steps.push(`press "Update branch" on ${url} first, since main has moved on${cancelled.length > 0 ? `; that runs ${which} again too` : ""}`);
  else if (cancelled.length > 0) steps.push(`run ${which} again first, on ${url}`);
  if (pull.checks.length === 0) steps.push("if this project has checks, find out why none ran");
  steps.push(behind || cancelled.length > 0 ? "merge it once its checks have passed" : `merge ${url}`);
  return { kind: "merge", ...base, what, do: steps, ...(cancelled.length > 0 ? { checks: cancelled } : {}) };
}

/** First the one whose ticket the most waiting tickets name in `after`, then the one that landed first. */
async function inOrder(p: Project, merges: ReadonlyArray<{ claim: StoredClaim; item: Item }>): Promise<Item[]> {
  if (merges.length < 2) return merges.map((m) => m.item);
  const waitsOn = new Map<string, number>();
  for (const initiative of new Set(merges.map((m) => m.claim.initiative))) {
    if (!(await hasInitiative(p.here, p.main, initiative))) continue; // dropped from main, with whatever waited there
    const plan = await planAt(await treeAt(p.here, p.main), initiative);
    const rows = [...plan.ready, ...plan.inProgress, ...plan.blocked, ...plan.refine];
    for (const row of plan.blocked) {
      for (const on of new Set(toBlocked(initiative, row, rows).waiting_on)) waitsOn.set(`${initiative}/${on}`, (waitsOn.get(`${initiative}/${on}`) ?? 0) + 1);
    }
  }
  const ranked = [];
  for (const { claim, item } of merges) ranked.push({ item, on: waitsOn.get(`${claim.initiative}/${claim.ticket}`) ?? 0, since: await firstLanded(p.here, claim) });
  return ranked.sort((a, b) => b.on - a.on || (a.since < b.since ? -1 : a.since > b.since ? 1 : 0)).map((x) => x.item);
}

/** When the lane that has the claim first landed the ticket. A later landing, after a fix, does not count. */
async function firstLanded(here: Lane, claim: StoredClaim): Promise<number> {
  let at = Infinity;
  for (const rec of await history(here, [claim.sha])) {
    if (rec.kind === "land") at = Math.min(at, Date.parse(rec.at) || Infinity);
    else if (rec.kind !== "renew") at = Infinity;
  }
  return at;
}

/** A pull request with a failed check or a conflict: listed apart when it is a lane's work, else a lane that stopped. */
function troubled(p: Project, c: StoredClaim, lane: LaneNow | undefined, base: Omit<About, "what">, t: Trouble, r: NextResult): Item[] {
  const apart = (kind: ApartKind, how: string): Item[] => {
    r.apart.push({ kind, ...base, what: `${what}. ${how}`, ...t });
    return [];
  };
  const what = [
    ...(t.conflicts ? [`its pull request conflicts with main in ${list(t.conflicts)}`] : []),
    ...(t.checks ? [`${t.checks.length === 1 ? "a check" : "checks"} of its pull request failed: ${list(t.checks)}`] : []),
  ].join(", and ");
  if (!lane) {
    const here = p.subjects.some((s) => s.lane === null && laneIdFor(s.tree.path) === c.lane);
    return apart("not-here", here ? "Git cannot read its lane, or the lane's folder is gone" : "Its lane is not in this clone");
  }
  // The lane's session works for the claim made last. One that start --loop opened has gone on from the others.
  const { s, sessions: open } = lane;
  const last = newest(s)?.ref === c.ref;
  if (last && open?.some((x) => x.doing === "works" || x.doing === "waits")) return apart("at-work", "A session is on it");
  if (last && (open === null || open.some((x) => x.doing === null))) return apart("sessions-unknown", "Whether a session is on it, next cannot tell");

  const steps = (push: string): string =>
    `${t.conflicts ? "merge main in (git fetch origin main, then git merge origin/main), resolve the conflict, " : ""}${t.checks ? "fix what failed, " : ""}rerun the tests and ${push}`;
  let way: string[];
  if (!last) {
    const branch = shellLine([c.branch]);
    way = [`do it by hand, since lanes land pushes only the ticket a lane claimed last: in a checkout where nothing else goes on, git switch ${branch}, then git pull --no-rebase origin ${branch}`, steps(`git push origin ${branch}`)];
  } else if (open && open.length > 0) {
    way = [toSession(s, open), `have it ${steps("run .lanes/lanes land again")}`];
  } else {
    way = [`open Claude Code in the lane: cd ${shellLine([s.tree.path])} && claude. It runs under your own settings, without the lane's sandbox, since start opens none on a ticket whose pull request is open`, `have it ${steps("run .lanes/lanes land again")}`];
  }
  return [{ kind: "lane-stopped", ...base, what: `${what}. No session is at work on it`, do: way, ...t }];
}

/** Whether a file git tracks is changed in the lane: `lanes claim` refuses there, and so `start` does. */
async function changedIn(s: Subject): Promise<boolean> {
  const r = await s.lane?.git.run(["--no-optional-locks", ...RUN_NOTHING_OF_THE_LANES, "status", "--porcelain", "--untracked-files=no", "--ignore-submodules=dirty"]);
  return r !== undefined && r.stdout.trim() !== "";
}

/** The lane's claims on tickets it has not landed, when nobody is at work or asking in it. */
async function stoppedIn(p: Project, s: Subject, open: RunningSession[] | null, r: NextResult): Promise<Item[]> {
  if (open?.some((x) => x.doing === "works" || x.doing === "waits")) return [];
  const last = newest(s);
  const items: Item[] = [];
  for (const c of s.claims) {
    const state = p.state(c);
    if (state !== "held" && state !== "expired") continue;
    const how =
      state === "held"
        ? "the lane holds the ticket"
        : c.state === "landing"
          ? "its pull request was closed, and its work is not on main"
          : `the lane's claim lapsed${c.expires === null ? "" : ` at ${shown(c.expires)}`}, so another lane may take the ticket`;
    if (open === null || open.some((x) => x.doing === null)) {
      r.apart.push({ kind: "sessions-unknown", ...about(c, s), what: `${how}. Whether a session is at work in the lane, next cannot tell` });
      continue;
    }
    const start = `${NPX} ${shellLine(["start", s.name, c.ticket, "--initiative", c.initiative, ...(c.human ? ["--human"] : [])])}`;
    // Not `lanes release`: it runs git in the lane, and git a hook the lane carries, where the clone's config names them
    // by a relative path. close runs none, and an expired claim keeps nobody from the ticket.
    const giveUp = `or give the ticket up, in the main checkout: ${NPX} ${shellLine(["close", s.name])} refuses the lane and says how to remove it by hand${state === "held" ? ". Its claim then lapses by itself" : ""}`;
    let way: string[];
    if (c.ref !== last?.ref) way = [`once the lane has no other ticket and no session, take this one up again, in the main checkout: ${start}`];
    else if (open.length > 0) way = [`${toSession(s, open)}: it may have asked you something in plain text, which Claude Code lists as idle`, ...(c.state === "landing" ? [giveUp] : [])];
    else {
      const clean = (await changedIn(s)) ? [`commit or undo the changes left in the lane first, since start refuses until then: ${shown(s.tree.path)}`] : [];
      way = [...clean, `go on with it, in the main checkout: ${start}`, giveUp];
    }
    items.push({ kind: "lane-stopped", ...about(c, s), what: `${how}. ${open.length > 0 ? "Its session has ended its turn" : "No session of the Claude account in use here is open in the lane"}`, do: way });
  }
  return items;
}

/** A lane `close` would take down, or would but for a session that has nothing left to do. */
function finished(p: Project, l: LaneClosing, lane: LaneNow | undefined, r: NextResult): void {
  if (!lane) return; // gone since
  const { s, sessions: open } = lane;
  if (l.failure !== null) return void r.unread.push({ what: "lane", ticket: null, lane: l.lane, url: null, detail: `what the lane holds: ${shown(l.failure)}` });
  // Its claims are not known either, so it is no lane that stopped.
  for (const u of l.unfinished.filter((x) => x.reason === "folder-gone")) r.unread.push({ what: "lane", ticket: null, lane: l.lane, url: null, detail: `what the lane holds: ${u.detail}. To settle it, ${u.fix}` });
  if (l.unfinished.some((u) => u.reason !== "session-open" && u.reason !== "sessions-unknown")) return;
  if (s.claims.some((c) => p.state(c) !== "landed")) return; // claimed since
  if (s.mine && p.unsound.includes(s.mine.ref)) return; // somebody rewrote its claim: named as unread
  const landed = newest(s) ?? [...s.claims].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
  const what = landed ? "its work is on main, and the lane holds nothing else" : "the lane has no claim, and holds nothing";
  if (open === null ? l.unfinished.length > 0 : open.some((x) => x.doing === null)) {
    return void r.apart.push({ kind: "sessions-unknown", ...about(landed, s), what: `${what}. Whether a session is still open in it, next cannot tell` });
  }
  if (open?.some((x) => x.doing !== "idle")) return;
  r.items.push({
    kind: "lane-finished",
    ...about(landed, s),
    what,
    do: [...(open && open.length > 0 ? [`close its session first: ${toSession(s, open)}`] : []), `in the main checkout, run ${NPX} ${shellLine(["close", s.name])}`],
  });
}

/** The version that runs now, which has the command. */
const NPX = `npx bmad-lanes@${VERSION}`;

/** The way to a lane's session. Its name is given only when `start` gave it (`describeSessions`). */
function toSession(s: Subject, open: readonly RunningSession[]): string {
  const [one, ...others] = open;
  if (!one) return "";
  const { which } = describeSessions(s.name, one, others);
  return one.attach ? `open its session${which} with claude attach ${one.attach}` : `go back to its session${which}`;
}

/** Names somebody else chose, each in quotes, and no more than a person reads. */
function list(names: readonly string[]): string {
  const more = names.length - 5;
  return `${names.slice(0, 5).map(quoted).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

const KINDS: Readonly<Record<ItemKind, readonly [one: string, several: string]>> = {
  "session-waits": ["session that waits for you", "sessions that wait for you"],
  merge: ["pull request to merge", "pull requests to merge"],
  "lane-stopped": ["lane that stopped", "lanes that stopped"],
  "lane-finished": ["finished lane to close", "finished lanes to close"],
};

/** What a person reads: the first item in full, how many follow, and what is not theirs to do now. */
export function nextLines(r: NextResult): string[] {
  const lines: string[] = [];
  const [one, ...others] = r.items;
  if (one) {
    lines.push(`First, a ${KINDS[one.kind][0]}:`);
    lines.push(`  ticket  ${one.ticket === null ? "none" : `${shown(one.ticket)} of ${shown(one.initiative ?? "")}`}`);
    lines.push(`  lane    ${shown(one.lane)}${one.path === null ? ", which is not in this clone" : `, in ${shown(one.path)}`}`);
    lines.push(`  why     ${one.what}`);
    lines.push(...one.do.map((d, i) => `  ${i === 0 ? "do    " : "      "}  ${d}`));
    if (others.length > 0) {
      const kinds = (Object.keys(KINDS) as ItemKind[]).flatMap((k) => {
        const n = others.filter((o) => o.kind === k).length;
        return n === 0 ? [] : [`${n} ${KINDS[k][n === 1 ? 0 : 1]}`];
      });
      lines.push(`${others.length} more: ${kinds.join(", ")} (--json gives each in full)`);
    }
  } else {
    lines.push(`Nothing waits for you${r.unread.length > 0 ? ", as far as next could tell" : ""}.`);
    if (r.ready?.length === 0) lines.push("No ticket is ready to start.");
    else if (r.ready) lines.push(`Ready to start, with ${NPX} start <lane> <ticket>:`, ...r.ready.map((t) => `  ${shown(t.ticket)} ${shown(t.title)}${t.hitl ? " (a person does part of it: add --human)" : ""}`));
  }
  if (r.apart.length > 0) {
    lines.push("Not for you to do now:");
    for (const a of r.apart) lines.push(`  ${a.ticket === null ? "" : `ticket ${shown(a.ticket)}, `}lane ${shown(a.lane)}: ${a.what}${a.url === null ? "" : `. ${shown(a.url)}`}`);
  }
  if (r.unread.length > 0) {
    lines.push("Could not read:");
    for (const u of r.unread) {
      const which = [u.ticket === null ? null : `ticket ${u.ticket}`, u.lane === null ? null : `lane ${u.lane}`].filter((w) => w !== null).map(shown).join(", ");
      lines.push(`  ${which === "" ? "" : `${which}: `}${u.detail}${u.url === null ? "" : `. ${shown(u.url)}`}`);
    }
  }
  return lines;
}
