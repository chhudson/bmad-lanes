/**
 * The Claude Code sessions running in a lane (ADR 0011). `claude agents --json` prints every live
 * session with its folder, whichever terminal it runs in, and background sessions that are still
 * working or blocked. It lists those of the configuration folder it runs under, so it runs with the
 * CLAUDE_CONFIG_DIR the lane will use.
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { firstLine, run } from "./proc.ts";

/** A session's fields, each checked: `null` where the list gave none, or something else. */
export interface RunningSession {
  name: string | null;
  pid: number | null;
  /** `busy` or `idle`, or a background session's `blocked` and the like. */
  status: string | null;
  startedAt: Date | null;
  /** What `claude attach` takes, for a background session. */
  attach: string | null;
}

function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function checked(s: Record<string, unknown>): RunningSession {
  const like = (v: unknown, shape: RegExp): string | null => (typeof v === "string" && shape.test(v) ? v : null);
  const started = typeof s["startedAt"] === "number" ? new Date(s["startedAt"]) : null;
  return {
    name: typeof s["name"] === "string" ? s["name"] : null,
    pid: typeof s["pid"] === "number" && Number.isInteger(s["pid"]) ? s["pid"] : null,
    status: like(s["status"] ?? s["state"], /^[a-z]{1,20}$/),
    startedAt: started && !Number.isNaN(started.getTime()) ? started : null,
    attach: s["kind"] === "background" ? like(s["id"], /^[0-9A-Za-z][0-9A-Za-z-]{0,63}$/) : null,
  };
}

/** The sessions whose folder is `worktree` or inside it; or, as `unknown`, why Claude Code could not say. */
export async function sessionsIn(worktree: string, cwd: string): Promise<RunningSession[] | { unknown: string }> {
  const r = await run("claude", ["agents", "--json"], { cwd });
  let list: unknown;
  try {
    list = JSON.parse(r.stdout);
  } catch {
    list = undefined;
  }
  if (r.code !== 0 || !Array.isArray(list)) return { unknown: firstLine(r.stderr) || `it exited ${r.code} and printed no list` };
  const top = `${real(worktree)}/`;
  return (list as unknown[])
    .filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null)
    .filter((s) => typeof s["cwd"] === "string" && `${real(s["cwd"])}/`.startsWith(top))
    .map(checked);
}

/**
 * One session, for the person to find. Claude can name a session after what it has read, and
 * /lanes:start puts this in front of Claude, so the name is given only when `ours` knows it.
 */
export function describeSession(s: RunningSession, ours: (name: string) => boolean): string {
  const facts = [
    s.pid === null ? null : `process ${s.pid}`,
    s.status,
    s.startedAt === null ? null : `since ${s.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
  ].filter((f) => f !== null);
  return `${s.name !== null && ours(s.name) ? ` "${s.name}"` : ""}${facts.length > 0 ? ` (${facts.join(", ")})` : ""}`;
}
