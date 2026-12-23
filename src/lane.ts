/**
 * Where a command runs: the lane's worktree, its git directories, and the lane id that names it
 * on the shared remote.
 */

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, join, resolve } from "node:path";
import { Failed } from "./errors.ts";
import { Git } from "./git.ts";

export interface Lane {
  git: Git;
  /** The worktree's top folder. */
  top: string;
  /** This worktree's own git directory. */
  gitDir: string;
  /** The git directory every worktree of the clone shares. */
  commonDir: string;
  /** `<user>@<host>/<worktree name>` (ADR 0001): never a git or forge login (#83). */
  id: string;
}

function part(s: string): string {
  return s.trim().replace(/[\s/@]+/g, "-") || "unknown";
}

export async function openLane(cwd: string): Promise<Lane> {
  const r = await new Git(cwd).run(["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]);
  const [top, gitDir, common] = r.stdout.trim().split("\n");
  if (r.code !== 0 || !top || !gitDir || !common) throw new Failed("error", `not inside a git worktree: ${cwd}`);
  return { git: new Git(top), top, gitDir, commonDir: resolve(cwd, common), id: laneIdFor(top) };
}

/** The lane id of the worktree at `top`, whether or not it exists yet: `<user>@<host>/<folder name>`. */
export function laneIdFor(top: string): string {
  const host = hostname().split(".")[0] ?? "";
  return `${part(userInfo().username)}@${part(host)}/${part(basename(top))}`;
}

/** `p` with its symlinks resolved, or only made absolute when nothing is there. */
export function real(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** The user's own cache folder for bmad-lanes: `$XDG_CACHE_HOME/bmad-lanes`, else `~/.cache/bmad-lanes`. */
export function cacheHome(): string {
  return join(process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache"), "bmad-lanes");
}

/**
 * The lane's own cache folder, `<cache home>/lanes/<key of its worktree>`, which `start` makes and
 * `close` deletes. Its `npm` and `uv` folders are the only caches the lane may write; its `env.sh`,
 * which points the lane's Bash commands at them, stays out of the lane's reach. The key is that of the
 * worktree's real path, so ask for it while the worktree is there.
 */
export function laneCacheOf(worktree: string): string {
  return join(cacheHome(), "lanes", createHash("sha256").update(real(worktree)).digest("hex").slice(0, 16));
}

/**
 * A port for the lane's runtime resources, derived from its lane id so it stays the same from
 * claim to claim, and moved past any port a live lane already uses.
 */
export function portFor(laneId: string, taken: ReadonlySet<number>): number {
  let h = 2166136261;
  for (const ch of laneId) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  let port = 20000 + (h % 20000);
  while (taken.has(port)) port = port === 39999 ? 20000 : port + 1;
  return port;
}

/** A ticket's ref, such as `1.2`, or a name BMAD gives one. */
export const TICKET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

/** BMAD's `title_slug` (tickets.py 7.3.0), so a lane branch reads like the plan file's name. */
export function titleSlug(title: string): string {
  const folded = title.normalize("NFKD").replace(/[^\x00-\x7f]/g, "");
  let slug = folded.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) {
    slug = title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
  }
  return slug.slice(0, 60).replace(/-+$/, "") || "untitled";
}

/** A ticket's lane branch, `<epic-slug>/<id>-<slug>` (ADR 0001, "Lanes"). */
export function laneBranch(epic: string, ref: string, title: string): string {
  const id = ref.slice(ref.lastIndexOf(".") + 1);
  return `${epic}/${id}-${titleSlug(title)}`;
}
