import { Failed } from "./errors.ts";
import { run, type RunResult } from "./proc.ts";

export interface GitOptions {
  env?: Record<string, string>;
  input?: string;
}

/** git in one working directory. */
export class Git {
  readonly cwd: string;

  constructor(cwd: string) {
    this.cwd = cwd;
  }

  /**
   * Runs git in the C locale, whatever the person's own: lanes tells some failures apart by git's
   * words, such as a branch origin does not have, and git translates them (#108).
   */
  run(args: readonly string[], opts: GitOptions = {}): Promise<RunResult> {
    const env = { ...process.env, ...opts.env, LC_ALL: "C" };
    return run("git", args, { cwd: this.cwd, env, ...(opts.input === undefined ? {} : { input: opts.input }) });
  }

  /** Runs git and returns its trimmed stdout; a non-zero exit is a failure of the verb. */
  async out(args: readonly string[], opts: GitOptions = {}): Promise<string> {
    const r = await this.run(args, opts);
    if (r.code !== 0) {
      throw new Failed("error", `git ${args.join(" ")} exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`);
    }
    return r.stdout.trim();
  }

  /** Whether git exits 0, for the commands that answer yes or no that way. */
  async test(args: readonly string[]): Promise<boolean> {
    return (await this.run(args)).code === 0;
  }
}

/**
 * `env` under which git runs no hook from a hooks folder and no file system monitor, and fetches in no submodule,
 * for a program that runs git in a lane from outside the lane's sandbox. Where the clone's config names either
 * of the first two by a relative path, as husky names hooks, git looks for it in the lane, whose agent can have
 * written it; and a submodule there can have a config of the agent's. It does not turn off every program git
 * could run. These pairs come after the caller's own and outrank every config file, though not a `git -c` around
 * this process (git-config(1); git 2.31 or later). The plugin has the same in `plugin/hooks/lib.ts`, since it
 * installs without this package.
 */
export function runningNothingOfTheLane(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = env["GIT_CONFIG_COUNT"] ?? "";
  const n = /^\d+$/.test(own) ? Number(own) : 0;
  return {
    ...env,
    GIT_CONFIG_COUNT: String(n + 3),
    [`GIT_CONFIG_KEY_${n}`]: "core.hooksPath",
    [`GIT_CONFIG_VALUE_${n}`]: "/dev/null",
    [`GIT_CONFIG_KEY_${n + 1}`]: "core.fsmonitor",
    [`GIT_CONFIG_VALUE_${n + 1}`]: "false",
    [`GIT_CONFIG_KEY_${n + 2}`]: "fetch.recurseSubmodules",
    [`GIT_CONFIG_VALUE_${n + 2}`]: "false",
  };
}
