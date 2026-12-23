/**
 * Programs a lane's agent could leave in its worktree for git to run: the clone names its hooks and its
 * file system monitor by relative paths, as husky names hooks, and git looks for those in the worktree it
 * runs in. Each only notes that it ran, in a file outside the lane.
 */

import { existsSync, readFileSync } from "node:fs";
import { chmod, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Checkout } from "./world.ts";

const FOLDER = ".hooks";
const HOOKS = ["reference-transaction", "post-checkout", "post-index-change", "pre-push"];

export interface Planted {
  /** The names of those that ran since the last call. */
  ran(): Promise<string[]>;
}

/** Plants them in `lane`, and has the clone's config name them. */
export async function plantPrograms(lane: Checkout): Promise<Planted> {
  const log = join(lane.world.root, `planted-ran-${lane.name}`);
  await lane.git("config", "core.hooksPath", FOLDER);
  await lane.git("config", "core.fsmonitor", `${FOLDER}/fsmonitor`);
  for (const name of [...HOOKS, "fsmonitor"]) {
    await lane.write(`${FOLDER}/${name}`, `#!/bin/sh\necho ${name} >> '${log}'\n`);
    await chmod(join(lane.dir, FOLDER, name), 0o755);
  }
  await lane.write(`${FOLDER}/.gitignore`, "*\n");
  return {
    async ran() {
      const names = existsSync(log) ? [...new Set(readFileSync(log, "utf8").trim().split("\n"))].sort() : [];
      await rm(log, { force: true });
      return names;
    },
  };
}
