/**
 * Which Herdr space a lane's tab opens in (ADR 0009). `herdr-app do tab.new` with no space uses the
 * one the window shows when the call arrives, which need not be the one `start` was typed in: a
 * claim takes seconds, and a person looks elsewhere meanwhile.
 *
 * Spaces on another machine are left out: their tabs run there, and a lane's worktree is here.
 */

import { homedir } from "node:os";
import { Failed } from "./errors.ts";
import { launch } from "./terminals.ts";

export interface Space {
  id: string;
  name: string;
}

interface Listed extends Space {
  folder: string;
  /** The window shows it. */
  shown: boolean;
  /** It holds the terminal `start` runs in. */
  here: boolean;
  remote: boolean;
}

/** Asks a person one question and returns the line they typed, or null when they closed the prompt. */
export type Ask = (question: string) => Promise<string | null>;

function holds(x: unknown, terminal: string): boolean {
  if (Array.isArray(x)) return x.some((y) => holds(y, terminal));
  if (typeof x !== "object" || x === null) return false;
  return Object.entries(x).some(([k, v]) => (k === "terminal" && v === terminal) || holds(v, terminal));
}

/** The spaces in the Herdr window, or undefined when `herdr-app ls` cannot say. */
async function listSpaces(cwd: string): Promise<Listed[] | undefined> {
  const r = await launch("herdr-app", ["ls"], cwd);
  if (typeof r === "string" || r.code !== 0) return undefined;
  let spaces: unknown;
  try {
    spaces = (JSON.parse(r.stdout) as { spaces?: unknown } | null)?.spaces;
  } catch {
    return undefined;
  }
  if (!Array.isArray(spaces)) return undefined;
  const me = process.env["HC_TERMINAL_ID"];
  return (spaces as Array<Record<string, unknown>>).flatMap((s) => {
    if (typeof s?.["id"] !== "string") return [];
    const text = (v: unknown): string => (typeof v === "string" ? v : "");
    const remote = Boolean(s["machine"]);
    return [{ id: s["id"], name: text(s["name"]) || s["id"], folder: text(s["folder"]), shown: s["active"] === true, here: !remote && Boolean(me) && holds(s["tabs"], me ?? ""), remote }];
  });
}

function named(spaces: Listed[], want: string): Listed {
  const lower = want.toLowerCase();
  const byId = spaces.filter((s) => s.id === want);
  const exact = spaces.filter((s) => s.name === want);
  const found = byId.length > 0 ? byId : exact.length > 0 ? exact : spaces.filter((s) => s.name.toLowerCase() === lower);
  const local = found.filter((s) => !s.remote);
  const [one] = local;
  if (one && local.length === 1) return one;
  if (one) throw new Failed("error", `${local.length} Herdr spaces are named "${want}": pass one's id to --space instead: ${local.map((s) => s.id).join(", ")}`);
  if (found.length > 0) throw new Failed("error", `the Herdr space "${want}" is on another machine, where this lane's worktree is not: pass --space a space on this one`);
  const known = spaces.filter((s) => !s.remote).map((s) => s.name);
  throw new Failed("error", `Herdr has no space "${want}"; the ones on this machine: ${known.join(", ") || "none"}`);
}

async function pick(spaces: Listed[], first: Listed, ask: Ask, say: (line: string) => void): Promise<Listed> {
  const width = Math.max(...spaces.map((s) => s.name.length));
  const home = homedir();
  const short = (p: string): string => (p === home || p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
  say("  Herdr spaces a lane can open in:");
  spaces.forEach((s, i) => say(`    ${i + 1}  ${s.name.padEnd(width)}  ${short(s.folder)}${s.here ? "  (this terminal)" : ""}`.trimEnd()));
  for (;;) {
    const answer = await ask(`  Open the lane in which space? Enter for ${first.name}, or a number: `);
    if (answer === null) throw new Failed("error", "no Herdr space was chosen, so start stopped there. Nothing was made or claimed");
    if (answer.trim() === "") return first;
    const chosen = /^\d+$/.test(answer.trim()) ? spaces[Number(answer.trim()) - 1] : undefined;
    if (chosen) return chosen;
    say(`  "${answer.trim()}" is not one of 1 to ${spaces.length}`);
  }
}

/**
 * The space to open a lane in: `want` (`--space`), else the one a person picks when `ask` is given,
 * offered the space this terminal is in, or the one the window shows when it is in none. Null when
 * Herdr lists no space here, which leaves the choice to Herdr.
 */
export async function chooseSpace(cwd: string, o: { want: string | undefined; ask: Ask | undefined; say: (line: string) => void }): Promise<Space | null> {
  const all = await listSpaces(cwd);
  if (o.want !== undefined && !all) throw new Failed("error", `cannot look up the Herdr space "${o.want}": herdr-app ls did not answer. Is the Herdr window open?`);
  const spaces = (all ?? []).filter((s) => !s.remote);
  let space: Listed | undefined;
  let why: string;
  let asked = false;
  if (o.want !== undefined) {
    space = named(all ?? [], o.want);
    why = "as --space says";
  } else {
    space = spaces.find((s) => s.here) ?? spaces.find((s) => s.shown);
    if (!space) return null;
    why = space.here ? "where this terminal is" : "which the Herdr window shows";
    if (o.ask && spaces.length > 1) {
      asked = true;
      const chosen = await pick(spaces, space, o.ask, o.say);
      if (chosen !== space) why = "as you picked";
      space = chosen;
    }
  }
  const others = asked ? [] : spaces.filter((s) => s !== space).map((s) => s.name);
  o.say(`  space     ${space.name}, ${why}${others.length > 0 ? `; --space takes another: ${others.join(", ")}` : ""}`);
  return { id: space.id, name: space.name };
}
