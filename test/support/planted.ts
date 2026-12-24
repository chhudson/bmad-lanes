/**
 * Programs a lane's agent could leave in its worktree for git to run. Each only notes that it ran, in a file
 * outside the lane.
 */

import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { check } from "./proc.ts";
import type { Checkout } from "./world.ts";

const FOLDER = ".hooks";
const HOOKS = ["reference-transaction", "post-checkout", "post-index-change", "pre-push"];

export interface Planted {
  /** The names of those that ran since the last call. */
  ran(): Promise<string[]>;
}

function ranIn(log: string): Planted {
  return {
    async ran() {
      const names = existsSync(log) ? [...new Set(readFileSync(log, "utf8").trim().split("\n"))].sort() : [];
      await rm(log, { force: true });
      return names;
    },
  };
}

/**
 * Hooks and a file system monitor in `lane`, which the clone's config names by relative paths, as husky names
 * hooks: git looks for those in the worktree it runs in.
 */
export async function plantPrograms(lane: Checkout): Promise<Planted> {
  const log = join(lane.world.root, `planted-ran-${lane.name}`);
  await lane.git("config", "core.hooksPath", FOLDER);
  await lane.git("config", "core.fsmonitor", `${FOLDER}/fsmonitor`);
  for (const name of [...HOOKS, "fsmonitor"]) {
    await lane.write(`${FOLDER}/${name}`, `#!/bin/sh\necho ${name} >> '${log}'\n`);
    await chmod(join(lane.dir, FOLDER, name), 0o755);
  }
  await lane.write(`${FOLDER}/.gitignore`, "*\n");
  return ranIn(log);
}

/**
 * A repository of its own that a lane's agent could make at `dir`, inside its lane: it pins a bmad-lanes, holds a
 * copy of the lane's claim, and names a program for git to run when it fetches. Returns what `plantPrograms` does.
 */
export async function plantRepository(lane: Checkout, dir: string, how: "uploadpack" | "sshCommand"): Promise<Planted> {
  const { world } = lane;
  const program = join(lane.dir, `planted-${how}`);
  const log = join(world.root, `planted-ran-${lane.name}-${how}`);
  await writeFile(program, `#!/bin/sh\necho ${how} >> '${log}'\nexit 1\n`);
  await chmod(program, 0o755);
  const git = (...args: string[]): Promise<string> => check("git", args, { cwd: dir, env: world.env });
  await mkdir(join(dir, ".lanes"), { recursive: true });
  await writeFile(join(dir, ".lanes", "installed.json"), JSON.stringify({ bmadLanes: 1, version: "1.6.0", owned: {} }));
  await git("init", "-q", "-b", "main");
  await git("fetch", "-q", world.origin, "+refs/claims/*:refs/planted/*", "main");
  await git("update-ref", "refs/worktree/lanes/mine", (await lane.git("rev-parse", "refs/worktree/lanes/mine")).trim());
  await git("remote", "add", "origin", how === "uploadpack" ? world.origin : "ssh://planted.invalid/x");
  await git("config", how === "uploadpack" ? "remote.origin.uploadpack" : "core.sshCommand", program);
  return ranIn(log);
}
