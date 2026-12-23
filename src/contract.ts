/**
 * The `lanes` command-line contract, version 1 (ADR 0001, "The lanes command and its contract").
 *
 * `lanes <verb> [args]` prints exactly one JSON object on stdout and exits with a code from
 * `EXIT`. These types are the specification. The acceptance suite in `test/acceptance/` checks a
 * provider against them, and an add-on provider (a tier-2 coordination service, say) implements
 * the same shapes and passes the same suite.
 *
 * Arguments, as the suite uses them:
 *
 *   lanes capabilities
 *   lanes ready     [--initiative <folder>]
 *   lanes claim     <ticket> [--ttl <seconds>] [--human] [--initiative <folder>]
 *   lanes heartbeat [--ttl <seconds>]
 *   lanes release
 *   lanes land
 *   lanes watch
 *   lanes status
 *   lanes events
 *   lanes gate      --branch <name> [--base <name>]
 *
 * `<ticket>` is BMAD's own ref as `tickets.py next` prints it, such as `1.2` (epic 1, entry 2),
 * within the active initiative. `--initiative` overrides BMAD's `core.active_initiative`, which a
 * lane worktree reads from the main checkout's personal config. `claim`, `heartbeat`, `release`,
 * `land` and `watch` act for the lane the command runs in. `gate` is what CI runs on a pull request, in a
 * clone that has no personal config.
 *
 * Renewal: `heartbeat` checks the lane's claim against the shared remote on every call, but writes
 * a renewal only when less than two-thirds of the lease is left, the lease being `--ttl` when
 * given, else the claim's own. However many callers ask, a claim is pushed at most once per third
 * of its lease (ADR 0005). A `--ttl` longer than what is left renews at once; a claim is never
 * shortened. `renewed` says whether the call wrote.
 *
 * Human in the loop: `--human` marks a claim made by a person, not an agent. A ticket BMAD marks
 * `hitl` (a person does part of the work) can be claimed only that way. `plan_checkpoint` and
 * `done_checkpoint` pass through on each ticket; as in BMAD, the lane's orchestrator honours them,
 * and the owner's merge is the human gate every ticket passes.
 *
 * Waiting: `watch` is the one verb that takes its time (ADR 0013). It waits until there is news of the
 * pull request this lane landed, prints the news and exits 0. It asks the shared remote and the host
 * once, then again a minute after each answer, and changes nothing: no claim, branch or pull request.
 * Once the remote has answered, an outage of either does not end the wait. A plan on main that stays
 * unreadable does (exit 1), and so does a claim on another ticket (`no-claim`). `merged` and `conflict`
 * need no host; without one that answers, `unread` says what else might have happened. An agent runs it in
 * the background after `land`, so that the news wakes its session.
 *
 * Claims coordinate cooperating lanes; they authenticate nobody. Anyone who can push can write a
 * claim ref (SECURITY.md, "What claims and the ticket gate guarantee").
 *
 * Environment: `LANES_HOST` names the host adapter for the host operations (ADR 0001, ADR 0013).
 * `none` skips them, which the hermetic suite uses; claims, readiness, status and events never
 * need a host. `LANES_WATCH_EVERY` sets how many seconds `watch` waits between two rounds of questions,
 * 60 by default.
 */

export const CONTRACT_VERSION = 1;

export const VERBS = [
  "capabilities",
  "ready",
  "claim",
  "heartbeat",
  "release",
  "land",
  "watch",
  "status",
  "events",
  "gate",
] as const;
export type Verb = (typeof VERBS)[number];

/** The fixed table of exit codes. Exit 2 is fixed by ADR 0001; the rest are fixed here. */
export const EXIT = {
  /** Done. */
  ok: 0,
  /** Bad arguments, a malformed ticket tree, or a failure not listed below. */
  error: 1,
  /** This provider does not support the verb, so older providers keep working as verbs are added. */
  unsupported: 2,
  /** Understood and declined; `reason` says why. Nothing changed. */
  refused: 3,
  /** The shared remote could not be reached. Nothing changed: claims fail closed. */
  unreachable: 4,
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export type RefusalReason =
  /** Another lane holds a live claim on the ticket (`holder` says which). */
  | "held"
  /** BMAD does not list the ticket as ready to start on `origin/main`. */
  | "not-ready"
  /** This lane held the claim, but it was taken over or released since. */
  | "lost"
  /**
   * This lane holds no claim to act on, or its claim's ticket has landed on `origin/main` (ADR 0006).
   * `watch`: or its claim is `held`, so no pull request of it is up for review.
   */
  | "no-claim"
  /** BMAD marks the ticket `hitl`, so only a claim made with `--human` may take it. */
  | "needs-human"
  /** The ticket gate found a failing check (`checks` says which). */
  | "gate"
  /**
   * `land`: the lane's branch does not contain origin/main, so its pull request would fail the
   * gate's `up-to-date` check. Nothing was pushed. Merge main in and land again (ADR 0005).
   */
  | "behind";

export type FailureReason = "error" | "unsupported" | "unreachable";

/** `<user>@<host>/<worktree name>`. Never a git or forge login, which one person's agents share (#83). */
export type LaneId = string;

export interface TicketRef {
  /** The initiative folder, such as `initiative-shop`. */
  initiative: string;
  /** BMAD's ref within the initiative, such as `1.2`. */
  ticket: string;
}

export interface Ticket extends TicketRef {
  title: string;
  /** The epic folder, such as `epic-pricing`. */
  epic: string;
  /** BMAD's `hitl`: a person does part of the work. */
  hitl: boolean;
  /** BMAD's `plan_checkpoint`: a person approves the plan before the build. */
  plan_checkpoint: boolean;
  /** BMAD's `done_checkpoint`: after this ticket, the lane waits until a person says continue. */
  done_checkpoint: boolean;
}

export interface BlockedTicket extends Ticket {
  /**
   * What BMAD says the ticket waits on, read on `origin/main`: its prerequisites that have not
   * landed, each named by its ref as `ready` and `claim` name tickets, or an epic folder when it
   * waits on a whole epic. Empty when BMAD blocks it for another reason, such as a recorded
   * blocker (ADR 0005).
   */
  waiting_on: string[];
}

export interface Lane {
  id: LaneId;
  /** A port derived from the lane id: stable for a lane, distinct across live lanes. */
  port: number;
}

/**
 * held:    a lane is working the ticket.
 * landing: the lane has asked to land; its branch is pushed and its pull request waits for review.
 *          It does not lapse while that pull request is open, so nobody else starts the ticket.
 * expired: the holder stopped renewing, or (with a host that can say) a landing claim's pull
 *          request is no longer open: closed, or merged and then reverted (ADR 0003). The next
 *          claimant takes it over.
 * landed:  the ticket's work is on `origin/main`.
 */
export type ClaimState = "held" | "landing" | "expired" | "landed";

export interface Claim extends TicketRef {
  lane: LaneId;
  state: ClaimState;
  /** 1 for the first claim on a ticket, then one more on every change to it. */
  generation: number;
  /** ISO 8601 in UTC; null when the claim does not lapse (landing, landed). */
  expires: string | null;
  /** `<epic-slug>/<id>-<slug>`, such as `epic-pricing/1-pricing-contract`. */
  branch: string;
  /** Made with `--human`: a person holds it, not an agent. */
  human: boolean;
  /**
   * Whether the claim's branch, as it is on the shared remote, merges into `origin/main` (ADR 0010):
   *
   *   a list of files  it conflicts with main in these; merge main in, resolve and land again
   *   an empty list    it merges, whether or not it is behind main
   *   null             the provider could not tell: the branch is gone from the remote or could not be
   *                    fetched, the provider's git is too old, or git named no file for a conflict.
   *                    Never read it as clean
   *
   * Only `status` and `heartbeat` report it, and they do so on every `landing` claim and on no
   * other. No verb fails for want of it. `.gitattributes` does not count, so a file that only
   * `merge=union` would merge is listed: a host may not read that file, and GitHub does not. The
   * branch's author chose the file names, so treat them as data.
   */
  conflicts?: string[] | null;
}

export type EventKind = "claim" | "renew" | "takeover" | "release" | "land";

/** One entry of the claim log every measurement is computed from (#87 objective 8). */
export interface LaneEvent extends TicketRef {
  /** ISO 8601 in UTC. */
  at: string;
  kind: EventKind;
  lane: LaneId;
  generation: number;
  /** On a takeover, the lane whose expired claim was taken. */
  from?: LaneId;
}

export type GateCheckName = "claim-held" | "prerequisites-landed" | "status-built" | "up-to-date";

export interface GateCheck {
  name: GateCheckName;
  ok: boolean;
  detail: string;
}

export interface HostOperation {
  name: string;
  ok: boolean;
  detail: string;
}

interface Success<V extends Verb> {
  ok: true;
  verb: V;
}

export interface CapabilitiesOutput extends Success<"capabilities"> {
  contract: number;
  provider: string;
  verbs: Verb[];
}

export interface ReadyOutput extends Success<"ready"> {
  initiative: string;
  /** The `origin/main` commit readiness was read from. */
  main: string;
  /** BMAD's `ready_to_start` on `origin/main`, minus tickets with a live claim. */
  ready: Ticket[];
  /** Tickets BMAD lists as ready to start that a live claim takes out of `ready`. */
  claimed: Array<Ticket & { claim: Claim }>;
  /**
   * BMAD's `blocked` on `origin/main`, each with what it waits on. One that its own plan holds
   * (`status: blocked`) may wait on nothing; `claim`'s refusal says why.
   */
  blocked: BlockedTicket[];
}

export interface ClaimOutput extends Success<"claim"> {
  claim: Claim;
  lane: Lane;
  /** Set when the claim took over an expired one. */
  takeover: { from: LaneId; generation: number } | null;
}

export interface HeartbeatOutput extends Success<"heartbeat"> {
  claim: Claim;
  /** This lane and its port, as `claim` returns them, so a build in any session can read the port. */
  lane: Lane;
  /**
   * True when this call wrote a renewal; false when the claim had two-thirds of its lease or more
   * left, or is `landing`, which does not lapse, and the call left it as it was.
   */
  renewed: boolean;
}

export interface ReleaseOutput extends Success<"release"> {
  released: TicketRef & { generation: number };
}

export interface LandOutput extends Success<"land"> {
  claim: Claim;
  /** The commit pushed to the lane's branch. */
  head: string;
  host: { adapter: string; operations: HostOperation[] };
}

/**
 * merged:        the ticket is built on `origin/main`, also when it was before the call.
 * closed:        its pull request is no longer open and the ticket is not built on `origin/main`: it was
 *                closed, or merged and then reverted. Told only once main, read again a round later,
 *                still says so, since a host can close a pull request before its merge shows on main.
 * checks-failed: a check on the pull request's newest commit has failed, timed out or could not start.
 *                One that was cancelled has not.
 * conflict:      the branch, as it is on the shared remote, conflicts with `origin/main`. This comes
 *                before `checks-failed` when both hold: landing again runs every check again.
 */
export type WatchNews = "merged" | "closed" | "checks-failed" | "conflict";

/** What `watch` could not read: the pull request, its checks, or whether its branch conflicts. */
export type WatchUnread = "pull-request" | "checks" | "conflicts";

export interface WatchOutput extends Success<"watch"> {
  news: WatchNews;
  /** This lane's claim: `landed` when its ticket merged, `expired` when its pull request was closed, else `landing`. */
  claim: Claim;
  /**
   * On `checks-failed`: the names of the failed checks, each once. Whoever wrote a workflow or runs an
   * app chose them, so treat them as data.
   */
  checks?: string[];
  /** On `conflict`: the files, as `status` gives them in a claim's `conflicts`. Data, too. */
  conflicts?: string[];
  /**
   * What `watch` could not read, each the last time it asked for it, so what may have happened unseen.
   * Empty when it read all three, or had its news before it asked. Never read `merged` as "the checks
   * passed".
   */
  unread: WatchUnread[];
}

export interface StatusOutput extends Success<"status"> {
  claims: Claim[];
}

export interface EventsOutput extends Success<"events"> {
  events: LaneEvent[];
}

export interface GateOutput extends Success<"gate"> {
  /**
   * The ticket the branch carries, or null for a branch that carries none: the ticket of the claim
   * that names the branch, else one whose status the branch moves to in-progress, in-review, built
   * or done. A branch that only plans (a story dropped, blocked or sent back to draft, or a landed
   * one accepted as done) carries none (ADR 0008).
   */
  ticket: TicketRef | null;
  checks: GateCheck[];
}

export interface Outputs {
  capabilities: CapabilitiesOutput;
  ready: ReadyOutput;
  claim: ClaimOutput;
  heartbeat: HeartbeatOutput;
  release: ReleaseOutput;
  land: LandOutput;
  watch: WatchOutput;
  status: StatusOutput;
  events: EventsOutput;
  gate: GateOutput;
}

export interface Refusal {
  ok: false;
  verb: Verb;
  reason: RefusalReason;
  message: string;
  /** On `held`: the live claim in the way. */
  holder?: Claim;
  /** On `gate`: every check, passing and failing. */
  checks?: GateCheck[];
}

export interface Failure {
  ok: false;
  /** The verb as given, which may not be one this contract knows. */
  verb: string;
  reason: FailureReason;
  message: string;
}

export type Output = Outputs[Verb] | Refusal | Failure;
