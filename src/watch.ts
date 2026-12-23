/**
 * `lanes watch` (ADR 0013): waits until there is news of the pull request this lane landed, then prints
 * it and exits. BMAD's developer agent runs it in the background after she lands, so her session costs
 * nothing while it waits and wakes with the news.
 *
 * It asks origin and the host once a minute. It writes no claim, branch or pull request.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { dropOwnSnapshots } from "./bmad.ts";
import { mainSha, readMine, sync, view, type StoredClaim } from "./claims.ts";
import type { WatchOutput, WatchUnread } from "./contract.ts";
import { Failed, Refused } from "./errors.ts";
import type { OpenPull } from "./github.ts";
import { hostAdapter } from "./host.ts";
import { openLane } from "./lane.ts";
import { branchOnOrigin, conflictsRef, conflictsWithMain, landedOnMain, stillMine } from "./verbs.ts";

/** Seconds between two rounds of questions. */
const EVERY = 60;
const A_DAY = 24 * 60 * 60;
/** How many rounds in a row the plan on a new main may be unreadable before somebody has to hear of it. */
const PLAN_ROUNDS = 10;

function interval(): number {
  const raw = process.env["LANES_WATCH_EVERY"]?.trim();
  if (!raw) return EVERY;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > A_DAY) throw new Failed("error", `LANES_WATCH_EVERY must be a whole number of seconds, from 1 to ${A_DAY}, got "${raw}"`);
  return n;
}

/** What `watch` may fail to read, and what it says on stderr once it can again. */
const BACK = {
  origin: "origin answers again",
  plan: "the plan on main can be read again",
  host: "the pull request and its checks can be read again",
  checks: "every check of the pull request can be read again",
  conflicts: "lanes can tell again whether the branch conflicts with main",
} as const;

/** Says on stderr that something cannot be read, once however long that lasts, and that it can again. */
function reporter(): (what: keyof typeof BACK, problem?: string) => void {
  const out = new Set<string>();
  return (what, problem) => {
    if (out.has(what) === (problem !== undefined)) return;
    if (problem === undefined) out.delete(what);
    else out.add(what);
    process.stderr.write(`${new Date().toISOString()} lanes watch: ${problem === undefined ? BACK[what] : `${problem}. Still waiting`}\n`);
  };
}

export async function watch(cwd: string): Promise<WatchOutput> {
  const every = interval();
  const host = hostAdapter();
  const lane = await openLane(cwd);
  const say = reporter();
  // git gives up on an HTTP connection that has gone silent, as one can when the machine slept, only when
  // told to. Without this one fetch could wait for good. Over ssh, that is up to the person's ssh config.
  process.env["GIT_HTTP_LOW_SPEED_LIMIT"] ??= "1";
  process.env["GIT_HTTP_LOW_SPEED_TIME"] ??= "60";

  let answered = false;
  /** The claim it started with. */
  let first: StoredClaim | undefined;
  let planFailed = 0;
  /** Whether the ticket is built on main, and the main that was read from. */
  let built = { main: "", landed: false };
  /** The host's last answer had no open pull request of this lane's. */
  let gone = false;
  let unread: WatchUnread[] = [];

  const round = async (): Promise<WatchOutput | undefined> => {
    const mine = await readMine(lane);
    if (!mine || mine.state === "released") throw new Refused("no-claim", "this lane holds no claim, so it has no pull request to watch");
    first ??= mine;
    if (mine.ref !== first.ref) {
      throw new Refused(
        "no-claim",
        `this lane has gone on to ${mine.initiative} ${mine.ticket}, so nothing watches the pull request of ${first.initiative} ${first.ticket} now`,
      );
    }
    await sync(lane);
    const again = answered;
    answered = true;
    say("origin");

    const main = await mainSha(lane);
    if (built.main !== main) {
      try {
        built = { main, landed: (await landedOnMain(lane, main, [mine.initiative])).has(`${mine.initiative}/${mine.ticket}`) };
        planFailed = 0;
        say("plan");
      } catch (e) {
        // uv may need PyPI again for each new main, so this can pass. Until it does, nothing else is asked:
        // a ticket that has merged would read as closed.
        if (!again || !(e instanceof Failed) || ++planFailed >= PLAN_ROUNDS) throw e;
        say("plan", e.message);
        return undefined;
      } finally {
        dropOwnSnapshots();
      }
    }
    // Before asking whose claim it is: the ticket is on main, whoever built it in the end.
    if (built.landed) return tell(mine, "merged");

    const held = await stillMine(lane, mine);
    if (held.state !== "landing") {
      throw new Refused("no-claim", `this lane's claim on ${held.initiative} ${held.ticket} has not landed, so it has no pull request to watch: land it first`);
    }

    const theirs = await branchOnOrigin(lane, held.branch, conflictsRef());
    let pulls: OpenPull[] | undefined;
    try {
      pulls = await host.openPulls(lane, held.branch);
      say("host");
    } catch (e) {
      if (!(e instanceof Failed)) throw e;
      say("host", `cannot read the pull request and its checks: ${e.message}`);
    }
    const pull = pulls?.find((p) => p.branch === held.branch);
    if (pulls && !pull) {
      // Closed, or merged a moment ago: the next round reads main again before it asks the host.
      unread = unread.filter((u) => u !== "pull-request");
      if (gone) return tell(held, "closed");
      gone = true;
      return undefined;
    }
    gone = false;

    const conflicts = theirs === undefined ? null : await conflictsWithMain(lane, theirs);
    say("conflicts", conflicts === null ? "cannot tell whether the branch conflicts with main" : undefined);
    if (pull) say("checks", pull.allChecks ? undefined : "cannot read every check of the pull request");
    unread = [...(pull ? [] : (["pull-request"] as const)), ...(pull?.allChecks ? [] : (["checks"] as const)), ...(conflicts === null ? (["conflicts"] as const) : [])];
    if (conflicts && conflicts.length > 0) return { ...tell(held, "conflict"), conflicts };

    // After a push the host can list the older commit for a moment, with checks that no longer count.
    const failed = pull && pull.head === theirs ? pull.checks.filter((c) => c.state === "failed").map((c) => c.name) : [];
    return failed.length > 0 ? { ...tell(held, "checks-failed"), checks: [...new Set(failed)] } : undefined;
  };

  const tell = (c: StoredClaim, news: WatchOutput["news"]): WatchOutput => {
    const claim = view(c, news === "merged", Date.now(), news === "closed" ? new Map() : undefined);
    if (!claim) throw new Failed("error", "a landed claim has no view");
    return { ok: true, verb: "watch", news, claim, unread };
  };

  for (;;) {
    try {
      const news = await round();
      if (news) return news;
    } catch (e) {
      // The host's failures end in the round itself, so this one is origin's.
      if (!answered || !(e instanceof Failed) || e.reason !== "unreachable") throw e;
      say("origin", e.message);
    }
    await sleep(every * 1000);
  }
}
