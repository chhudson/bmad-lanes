/**
 * The clone `bmad-lanes start`, `close` and `next` act on, found and checked by reading files, before any
 * git runs. Before 1.1.0's lane policy a lane's agent could rewrite the pointers git follows to a git
 * folder, and so to a config of its choosing, and git outside the sandbox would have obeyed it
 * (security reviews of fea5a7c and d5efcb0).
 */

import { existsSync, realpathSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { Failed } from "./errors.ts";
import { WORKTREES } from "./install.ts";
import { real } from "./lane.ts";

/** The command that asks, as its messages name it. */
export type Asker = "start" | "close" | "next";

export interface Clone {
  /** The main checkout. */
  root: string;
  /** Its git folder. */
  gitDir: string;
  /** Each worktree's `.git` path, resolved, with its record in the main checkout's git folder. */
  records: Map<string, string>;
}

/**
 * The main checkout whose lane `cwd` is in, or null when it is in none. Neither `start` nor `close` runs
 * inside a lane, where the nearest git folder above could be a repository a lane's agent made. The outermost
 * `.lanes/worktrees/` counts, since a lane can hold folders of that name too.
 */
export function mainCheckoutAround(cwd: string): string | null {
  const path = `${real(cwd)}/`;
  const at = path.indexOf(`/${WORKTREES}/`);
  return at < 0 ? null : path.slice(0, at) || "/";
}

/** The clone whose main checkout `cwd` is in, its pointer files checked. No git runs. */
export async function checkedClone(cwd: string, asker: Asker): Promise<Clone> {
  const gitDir = gitFolderAbove(cwd);
  if (!gitDir) throw new Failed("error", `not inside a git checkout: ${cwd}`);
  checkMainGitDir(gitDir, asker);
  return { root: resolve(gitDir, ".."), gitDir, records: await checkedRecords(gitDir, asker) };
}

/** The git folder of the checkout `cwd` is in, found by reading files: the nearest `.git` folder above it. */
function gitFolderAbove(cwd: string): string | null {
  for (let dir = real(cwd); ; dir = resolve(dir, "..")) {
    const candidate = join(dir, ".git");
    try {
      if (statSync(candidate).isDirectory()) return candidate;
    } catch {
      // not here
    }
    if (dir === resolve(dir, "..")) return null;
  }
}

/**
 * Checks that git in the clone follows no pointer a lane could have rewritten before 1.1.0's policy
 * closed them: no `commondir` in the main checkout's git folder, where git never writes one. Git
 * would follow it to another git folder's config, so this runs before any git does.
 */
function checkMainGitDir(gitDir: string, asker: Asker): void {
  if (existsSync(join(gitDir, "commondir"))) {
    throw new Failed(
      "error",
      `${join(gitDir, "commondir")} exists, and git never writes one in a main checkout's git folder: it points this clone's git at another git folder, and so at another config. Look at it and remove it, then run ${asker} again`,
    );
  }
}

/**
 * A pointer file's path as git reads one: the whole file less its trailing CR and LF, after
 * `prefix`. Anything else (padding, a second line, a missing prefix) is not a pointer git follows
 * there, so it is no pointer here either.
 */
function pointer(text: string, prefix: string): string | null {
  const body = text.replace(/[\r\n]+$/, "");
  if (!body.startsWith(prefix)) return null;
  const path = body.slice(prefix.length);
  return path !== "" && !/[\r\n]/.test(path) && path === path.trim() ? path : null;
}

async function readPointer(file: string, prefix = ""): Promise<string | null> {
  try {
    return pointer(await readFile(file, "utf8"), prefix);
  } catch {
    return null;
  }
}

/** `path` from `folder` as the system finds it, every symlink followed where it stands; null when nothing is there. */
function found(folder: string, path: string): string | null {
  try {
    return realpathSync.native(isAbsolute(path) ? path : `${folder}/${path}`);
  } catch {
    return null;
  }
}

/** Every folder under `<gitDir>/worktrees`, whatever state its record is in. */
export async function recordFolders(gitDir: string): Promise<string[]> {
  const records = join(gitDir, "worktrees");
  try {
    return (await readdir(records)).map((n) => join(records, n));
  } catch {
    return [];
  }
}

/**
 * Every worktree's git folder the main checkout records, each checked as files, never through git
 * in a worktree, whose `.git` file a lane could have rewritten before 1.1.0: the worktree's `.git`
 * file names the record, which is no symlink, and the record's `commondir` leads back to `gitDir`. A record whose
 * worktree is gone is skipped, as `git worktree prune` would remove it. Returns each worktree's
 * `.git` path, resolved, with its record.
 */
export async function checkedRecords(gitDir: string, asker: Asker): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const d of await recordFolders(gitDir)) {
    const back = await readPointer(join(d, "gitdir"));
    if (back === null) continue;
    const dotGit = resolve(d, back);
    if (!existsSync(dotGit)) continue;
    const points = await readPointer(dotGit, "gitdir: ");
    const common = await readPointer(join(d, "commondir"));
    const worktree = dotGit.replace(/\/\.git$/, "");
    const main = found(gitDir, ".");
    // The record itself, not a symlink in its place: git would go on from wherever that leads.
    const record = main === null ? null : join(main, "worktrees", basename(d));
    if (points === null || common === null || record === null || found(d, ".") !== record || found(worktree, points) !== record || found(d, common) !== main) {
      throw new Failed(
        "error",
        `the git pointers of ${worktree} disagree with the main checkout's record of it, ${d}: git outside the sandbox would follow them to another git folder, and so to another config. Look at that lane, or remove it with git worktree remove --force, then run ${asker} again`,
      );
    }
    out.set(real(dotGit), d);
  }
  return out;
}
