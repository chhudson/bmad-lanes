/**
 * The Claude Code sessions running in a lane (ADR 0011). `claude agents --json` prints every live
 * session with its folder, whichever terminal it runs in, and background sessions that are still
 * working or blocked. It lists those of the configuration folder it runs under, so it runs with the
 * CLAUDE_CONFIG_DIR the lane will use.
 */

import { real, TICKET } from "./lane.ts";
import { firstLine, run } from "./proc.ts";

/** Whether a session waits for the person, is at work, or has ended its turn. */
export type Doing = "waits" | "works" | "idle";

/** A session's fields, each checked: `null` where the list gave none, or something else. */
export interface RunningSession {
  /** Its folder. */
  cwd: string | null;
  name: string | null;
  pid: number | null;
  /** `busy`, `waiting` or `idle`, or a background session's `blocked` and the like. */
  status: string | null;
  /** Null for a state this version does not know. */
  doing: Doing | null;
  /** Of one that waits: for what, in Claude Code's words, such as `input needed`. It never gives the question. */
  waitingFor: string | null;
  startedAt: Date | null;
  /** What `claude attach` takes, for a background session. */
  attach: string | null;
}

/**
 * What a session does. `status` is that of its process. Of a background session `state` says more: one
 * that is `working` can have an idle process between two steps, and one that is `blocked` none at all
 * (code.claude.com/docs/en/agent-view, "List sessions as JSON", read 2026-12-23).
 */
function doing(status: unknown, state: unknown): Doing | null {
  if (status === "waiting" || state === "blocked") return "waits";
  if (status === "busy" || state === "working") return "works";
  return status === "idle" || state === "done" || state === "failed" || state === "stopped" ? "idle" : null;
}

function checked(s: Record<string, unknown>): RunningSession {
  const like = (v: unknown, shape: RegExp): string | null => (typeof v === "string" && shape.test(v) ? v : null);
  const started = typeof s["startedAt"] === "number" ? new Date(s["startedAt"]) : null;
  return {
    cwd: typeof s["cwd"] === "string" ? s["cwd"] : null,
    name: typeof s["name"] === "string" ? s["name"] : null,
    pid: typeof s["pid"] === "number" && Number.isInteger(s["pid"]) ? s["pid"] : null,
    status: like(s["status"] ?? s["state"], /^[a-z]{1,20}$/),
    doing: doing(s["status"], s["state"]),
    // Two or three plain words, whichever a later version adds; never a sentence somebody wrote.
    waitingFor: s["status"] === "waiting" ? like(s["waitingFor"], /^[a-z]{1,20}(?: [a-z]{1,20}){0,2}$/) : null,
    startedAt: started && !Number.isNaN(started.getTime()) ? started : null,
    attach: s["kind"] === "background" ? like(s["id"], /^[0-9A-Za-z][0-9A-Za-z-]{0,63}$/) : null,
  };
}

/**
 * Every session of the account in use; or, as `unknown`, why Claude Code could not say.
 *
 * With `whole`, a list that lacks the session this runs in is no answer either. Claude Code names that
 * session's process in CLAUDE_PID. Its sandbox hides other processes from a command, and there the list
 * leaves out every live session and exits 0 (measured with 2.1.357 on macOS, 2026-12-23).
 */
export async function sessions(cwd: string, opts: { whole?: boolean } = {}): Promise<RunningSession[] | { unknown: string }> {
  const r = await run("claude", ["agents", "--json"], { cwd });
  let list: unknown;
  try {
    list = JSON.parse(r.stdout);
  } catch {
    list = undefined;
  }
  if (r.code !== 0 || !Array.isArray(list)) return { unknown: firstLine(r.stderr) || `it exited ${r.code} and printed no list` };
  const all = (list as unknown[]).filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null);
  const caller = process.env["CLAUDE_PID"];
  if (opts.whole && caller && !all.some((s) => String(s["pid"]) === caller)) {
    return { unknown: "its list lacks even the session this command runs in, as happens in Claude Code's sandbox" };
  }
  return all.map(checked);
}

/** Those of `list` whose folder is `worktree` or inside it. */
export function within(worktree: string, list: readonly RunningSession[]): RunningSession[] {
  const top = `${real(worktree)}/`;
  return list.filter((s) => s.cwd !== null && `${real(s.cwd)}/`.startsWith(top));
}

/** The sessions in `worktree`, as `sessions` and `within` give them. */
export async function sessionsIn(worktree: string, cwd: string, opts: { whole?: boolean } = {}): Promise<RunningSession[] | { unknown: string }> {
  const all = await sessions(cwd, opts);
  return Array.isArray(all) ? within(worktree, all) : all;
}

/**
 * One session, for the person to find. Claude can name a session after what it has read, and
 * /lanes:start puts this in front of Claude, so the name is given only when `ours` knows it.
 */
function describeSession(s: RunningSession, ours: (name: string) => boolean): string {
  const facts = [
    s.pid === null ? null : `process ${s.pid}`,
    s.status,
    s.startedAt === null ? null : `since ${s.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
  ].filter((f) => f !== null);
  return `${s.name !== null && ours(s.name) ? ` "${s.name}"` : ""}${facts.length > 0 ? ` (${facts.join(", ")})` : ""}`;
}

/** The sessions running in `lane`, for the person to find: which they are, and the way back to the first. */
export function describeSessions(lane: string, first: RunningSession, others: readonly RunningSession[]): { which: string; back: string } {
  // The names `start` gives.
  const ticket = `${lane} · ticket `;
  const ours = (name: string): boolean => name === `${lane} · loop` || (name.startsWith(ticket) && TICKET.test(name.slice(ticket.length)));
  const more = others.length > 0 ? `, and ${others.length} more` : "";
  return { which: `${describeSession(first, ours)}${more}`, back: first.attach ? `open it with claude attach ${first.attach}` : "go back to it" };
}
