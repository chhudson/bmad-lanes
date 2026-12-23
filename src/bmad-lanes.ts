#!/usr/bin/env node
/**
 * `bmad-lanes`: sets a project up for lanes. Run as `npx bmad-lanes <command>` at the root of a
 * BMAD 7 project's git checkout.
 *
 *   install   write the files bmad-lanes owns: the ticket-gate workflow, `.lanes/lanes`, and a
 *             section of AGENTS.md
 *   update    the same, for a project that has it already
 *   protect   on GitHub, require pull requests and the ticket gate on main
 *   lane      a new lane: a worktree of this clone in .lanes/worktrees/<name>
 *   start     start a lane: make it if need be, claim its ticket here, open its session
 *   close     take a finished lane down: its worktree, its landed branches and its cache
 *   next      say what needs the person: the first thing in full, and how many follow
 *   remove-v0 take bmad-beads-template v0 out of a project (UPGRADING.md, steps 2 and 3)
 *
 * Exit 0 done, 1 error, 3 refused (nothing written or removed), 4 (start, close, next) the remote
 * could not be reached.
 * `--json` prints one JSON object instead.
 */

import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { close, CloseStopped, closingLines } from "./close.ts";
import { EXIT } from "./contract.ts";
import { Failed } from "./errors.ts";
import { install, InstallRefused, type InstallResult } from "./install.ts";
import { next, nextLines } from "./next.ts";
import { VERSION } from "./package-info.ts";
import { protect } from "./protect.ts";
import { removeV0, RemoveV0Refused, type RemoveV0Result } from "./remove-v0.ts";
import { start, StartStopped } from "./start.ts";
import { newLane } from "./worktree.ts";

const HELP = `bmad-lanes ${VERSION}: parallel lanes for a BMAD 7 project

usage: npx bmad-lanes <command> [options]

  install [--dry-run] [--force]   write the files bmad-lanes owns into this repository
  update  [--dry-run] [--force]   the same, for a repository that has them already
  protect [--require-check <name>]...
                                  on GitHub, require pull requests and the ticket gate on
                                  main; add your own checks, such as your tests
  lane <name> [--initiative <folder>]
                                  a new lane: a worktree of this clone in
                                  .lanes/worktrees/<name>, at a fresh origin/main
  start <lane> <ticket> [--auto | --human] [--terminal <kind>] [--space <name>]
                        [--model <name>] [--initiative <folder>] [--dry-run]
  start <lane> --loop [--terminal <kind>] [--space <name>] [--model <name>] [--dry-run]
                                  start a lane: make its worktree if need be, claim the
                                  ticket here, then open Claude Code on it under the lane
                                  policy (--loop: the ready tickets one after another,
                                  each claimed as the loop reaches it)
  close [<lane>] [--dry-run]      take a finished lane down: its worktree, the branches of the
                                  tickets it landed, here and on origin, and its cache; it
                                  refuses, and says why, when anything would be lost
                                  (no name: every finished lane)
  next                            say what needs you, the first thing in full: a session that
                                  waits for an answer, a pull request to merge, a lane that
                                  stopped, a finished lane to close (--json: all of them)
  remove-v0 [--dry-run] [--archive <file>]
                                  take bmad-beads-template v0 out of this project:
                                  archive beads, remove v0's files, stage it all,
                                  commit nothing (UPGRADING.md, steps 2 and 3)

  --terminal  where start opens the session: herdr, tmux, iterm, terminal, bg or none
              (default: LANES_TERMINAL, else none, which prints the command)
  --space     the Herdr space start opens the lane in, by name or id (default: the one
              start runs in; at a terminal, start asks when there are several)
  --model     the model start opens Claude Code on, such as opus
              (default: LANES_MODEL, else Claude Code's own default)
  --human     start: BMAD's developer agent builds with a person in the chat; --auto (the
              default) has her build on her own
  --archive   where remove-v0 puts the beads archive (outside the repository)
  --force     replace owned files that were edited by hand or not written by bmad-lanes
  --dry-run   say what would change, and write or remove nothing
  --json      print one JSON object
  --version   print the version
`;

function printInstall(r: InstallResult): void {
  const width = Math.max(...r.changes.map((c) => c.action.length));
  console.log(`bmad-lanes ${r.version}${r.dryRun ? " (dry run: nothing written)" : ""} in ${r.root}`);
  for (const c of r.changes) console.log(`  ${c.action.padEnd(width)}  ${c.path}  ${c.detail}`);
  for (const n of r.notes) console.log(`note: ${n}`);
}

function printRemoveV0(r: RemoveV0Result): void {
  console.log(`bmad-lanes remove-v0${r.dryRun ? " (dry run: nothing changed)" : ""} in ${r.root}`);
  if (r.archive) console.log(`  beads archive: ${r.archive.path}${r.archive.made ? (r.dryRun ? " (would be made with bd export)" : " (made with bd export)") : " (already there; used as it is)"}`);
  const width = Math.max(0, ...r.changes.map((c) => c.action.length));
  for (const c of r.changes) console.log(`  ${c.action.padEnd(width)}  ${c.path}  ${c.detail}`);
  if (r.byHand.length) {
    console.log("by hand:");
    for (const f of r.byHand) console.log(`  ${f.path}: ${f.detail}`);
  }
  if (r.mentions.length) {
    console.log("still mentions beads or the bridge:");
    for (const m of r.mentions.slice(0, 40)) console.log(`  ${m}`);
    if (r.mentions.length > 40) console.log(`  ... and ${r.mentions.length - 40} more (--json lists them all)`);
  }
  if (r.openWork.length) {
    console.log("open beads that are not stories (UPGRADING.md step 6):");
    for (const w of r.openWork) console.log(`  ${w.id}  ${w.type}  ${w.labels.join(",")}  ${w.title}`);
  }
  if (r.memories.length) console.log(`memories (bd memories): ${r.memories.join(", ")}`);
  if (r.heldStories.length) {
    console.log("stories that open beads hold back (UPGRADING.md step 6 marks each one blocked):");
    for (const h of r.heldStories) console.log(`  ${h.ref ? `Story ${h.ref}` : h.story}  held by ${h.by} (${h.byType}): ${h.byTitle}`);
  }
  for (const n of r.notes) console.log(`note: ${n}`);
}

/** One question at the terminal. Null when the person closes it, with Ctrl-C or Ctrl-D. */
function askPerson(question: string): Promise<string | null> {
  return new Promise((answered) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let line: string | null = null;
    rl.once("close", () => {
      if (line === null) process.stdout.write("\n");
      answered(line);
    });
    rl.question(question, (typed) => {
      line = typed;
      rl.close();
    });
  });
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      force: { type: "boolean" },
      "dry-run": { type: "boolean" },
      json: { type: "boolean" },
      "require-check": { type: "string", multiple: true },
      initiative: { type: "string" },
      auto: { type: "boolean" },
      human: { type: "boolean" },
      loop: { type: "boolean" },
      terminal: { type: "string" },
      space: { type: "string" },
      model: { type: "string" },
      archive: { type: "string" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const json = values.json ?? false;
  const say = (out: unknown, text: () => void): void => {
    if (json) process.stdout.write(`${JSON.stringify(out)}\n`);
    else text();
  };
  if (values.version) {
    say({ ok: true, version: VERSION }, () => console.log(VERSION));
    return EXIT.ok;
  }
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    process.stdout.write(HELP);
    return command || values.help ? EXIT.ok : EXIT.error;
  }
  const takes = command === "lane" ? 1 : 0;
  if (command !== "start" && command !== "close" && rest.length !== takes) {
    throw new Failed("error", takes ? `usage: bmad-lanes lane <name>` : `bmad-lanes ${command} takes no arguments, got "${rest.join(" ")}"`);
  }

  switch (command) {
    case "install":
    case "update": {
      try {
        const r = await install(process.cwd(), { mode: command, force: values.force ?? false, dryRun: values["dry-run"] ?? false });
        say(r, () => printInstall(r));
        return EXIT.ok;
      } catch (e) {
        if (!(e instanceof InstallRefused)) throw e;
        say({ ...e.result, message: e.message }, () => {
          printInstall(e.result);
          console.log(e.message);
        });
        return EXIT.refused;
      }
    }
    case "protect": {
      const r = await protect(process.cwd(), { checks: values["require-check"] ?? [] });
      say(r, () => {
        console.log(`main requires: pull requests, and the checks ${r.checks.map((c) => `"${c}"`).join(", ")} on an up-to-date branch`);
        for (const op of r.operations) console.log(`  ${op.name}  ${op.detail}`);
        for (const n of r.notes) console.log(`note: ${n}`);
      });
      return EXIT.ok;
    }
    case "remove-v0": {
      try {
        const r = await removeV0(process.cwd(), { dryRun: values["dry-run"] ?? false, archive: values.archive });
        say(r, () => printRemoveV0(r));
        return EXIT.ok;
      } catch (e) {
        if (!(e instanceof RemoveV0Refused)) throw e;
        say({ ...e.result, message: e.message }, () => console.log(`bmad-lanes remove-v0: ${e.message}`));
        return EXIT.refused;
      }
    }
    case "lane": {
      const r = await newLane(process.cwd(), rest[0] ?? "", { initiative: values.initiative });
      say(r, () => {
        console.log(`lane ${r.lane} at ${r.path}, detached at origin/main ${r.main.slice(0, 12)}`);
        console.log(`  initiative: ${r.initiative ?? "(none; see the note)"}`);
        for (const h of r.hook) console.log(`  ${h.action}  ${h.path}  ${h.detail}`);
        for (const n of r.notes) console.log(`note: ${n}`);
        console.log(`next: cd ${r.path} && .lanes/lanes ready`);
      });
      return EXIT.ok;
    }
    case "start": {
      if (values.auto && values.human) throw new Failed("error", "--auto and --human exclude each other");
      if (rest.length < 1 || rest.length > 2) throw new Failed("error", "usage: bmad-lanes start <lane> <ticket> [--auto | --human], or bmad-lanes start <lane> --loop");
      try {
        const r = await start(process.cwd(), {
          lane: rest[0] ?? "",
          ticket: rest[1] ?? null,
          loop: values.loop ?? false,
          human: values.human ?? false,
          terminal: values.terminal,
          space: values.space,
          model: values.model,
          initiative: values.initiative,
          dryRun: values["dry-run"] ?? false,
          say: (line) => {
            if (!json) console.log(line);
          },
          ask: !json && process.stdin.isTTY && process.stdout.isTTY ? askPerson : undefined,
        });
        say(r, () => {
          for (const n of r.notes) console.log(`note: ${n}`);
        });
        return EXIT.ok;
      } catch (e) {
        if (!(e instanceof StartStopped)) throw e;
        say(e.result, () => {
          for (const n of e.result.notes) console.log(`note: ${n}`);
          console.error(`bmad-lanes start: ${e.message}`);
        });
        return e.code;
      }
    }
    case "close": {
      if (rest.length > 1) throw new Failed("error", "usage: bmad-lanes close [<lane>] [--dry-run]: one lane, or no name for every finished one");
      const named = rest.length === 1;
      const dryRun = values["dry-run"] ?? false;
      try {
        const r = await close(process.cwd(), {
          lane: rest[0] ?? null,
          dryRun,
          done: (l) => {
            if (json) return;
            const stopped = l.failure !== null || (named && l.unfinished.length > 0);
            (stopped ? console.error : console.log)(closingLines(l, { dryRun, named }).join("\n"));
          },
        });
        say(r, () => {
          if (r.lanes.length === 0) console.log("there are no lanes here to close");
          if (r.lanes.some((l) => l.unfinished.length > 0)) console.log("bmad-lanes close <lane> says how to remove an unfinished one by hand");
          if (r.lanes.some((l) => l.removed.length > 0)) {
            console.log(`Claude Code sessions: close sees those of one account, ${r.claudeConfigDir ? `CLAUDE_CONFIG_DIR=${r.claudeConfigDir}` : "the default folder's (CLAUDE_CONFIG_DIR is not set)"}`);
          }
        });
        return EXIT.ok;
      } catch (e) {
        if (!(e instanceof CloseStopped)) throw e;
        say(e.result, () => {
          // What stopped a lane has been printed with it.
          if (e.result.lanes.length === 0) console.error(`bmad-lanes close: ${e.message}`);
        });
        return e.code;
      }
    }
    case "next": {
      try {
        const r = await next(process.cwd());
        say(r, () => console.log(nextLines(r).join("\n")));
        return EXIT.ok;
      } catch (e) {
        if (!(e instanceof Failed) || e.reason !== "unreachable") throw e;
        say({ ok: false, command: "next", message: e.message }, () => console.error(`bmad-lanes next: ${e.message}`));
        return EXIT.unreachable;
      }
    }
    default:
      throw new Failed("error", `bmad-lanes has no command "${command}"; see bmad-lanes --help`);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  const message = e instanceof Error ? e.message : String(e);
  if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify({ ok: false, message })}\n`);
  else console.error(`bmad-lanes: ${message}`);
  process.exitCode = EXIT.error;
}
