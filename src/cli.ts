#!/usr/bin/env node
/**
 * `lanes <verb> [args]`: one JSON object on stdout, and an exit code from the contract's table
 * (src/contract.ts). Errors never escape as stack traces: each becomes a Failure or a Refusal.
 * `lanes --help` alone prints text: it is this provider's help for a person, not part of the
 * contract, and no verb is named `--help`.
 */

import { parseArgs } from "node:util";
import { CONTRACT_VERSION, EXIT, VERBS, type ExitCode, type Failure, type Output, type Refusal, type Verb } from "./contract.ts";
import { Failed, Refused } from "./errors.ts";
import { VERSION } from "./package-info.ts";
import * as verbs from "./verbs.ts";
import { watch } from "./watch.ts";

const HELP = `lanes, from bmad-lanes ${VERSION}: claims, readiness and landing for a BMAD 7 lane (contract ${CONTRACT_VERSION})

usage: lanes <verb> [options]

  ready     [--initiative <folder>]
                     the tickets ready to start on origin/main that no lane holds, and what
                     the others wait on
  claim     <ticket> [--ttl <seconds>] [--human] [--initiative <folder>]
                     claim a ticket, such as 1.2, for this lane and switch to its branch
                     (--human: a person claims it, not an agent)
  heartbeat [--ttl <seconds>]
                     renew this lane's claim when renewal is due, and print the lane's port
  release            give this lane's ticket up
  land               push the lane's branch, and open its pull request or mark it ready
  watch              wait for news of this lane's landed pull request (merged, closed, a failed
                     check, a conflict with main), print it and exit
  status             every claim, and the lane that holds it
  events             the history of every claim
  gate      --branch <name> [--base <name>]
                     the ticket gate on a branch, as CI runs it on a pull request
  capabilities       the contract version and the verbs this provider supports

claim, heartbeat, release, land and watch act for the lane whose worktree they run in. Every verb
prints one JSON object. Exit codes: 0 done, 1 error, 2 verb not supported, 3 refused (the
reason is in "reason"), 4 the shared remote could not be reached, and nothing changed.

The Lanes section of the project's AGENTS.md says how a lane claims, builds and lands a ticket.
`;

const OPTIONS = {
  ttl: { type: "string" },
  human: { type: "boolean" },
  initiative: { type: "string" },
  branch: { type: "string" },
  base: { type: "string" },
} as const;

function seconds(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Failed("error", `--ttl must be a whole number of seconds, got "${value}"`);
  return n;
}

async function dispatch(verb: Verb, argv: string[]): Promise<Output> {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  const cwd = process.cwd();
  const none = (): void => {
    if (positionals.length > 0) throw new Failed("error", `lanes ${verb} takes no ticket, got "${positionals.join(" ")}"`);
  };
  switch (verb) {
    case "capabilities":
      none();
      return verbs.capabilities();
    case "ready":
      none();
      return verbs.ready(cwd, { initiative: values.initiative });
    case "claim": {
      const [ticket, ...rest] = positionals;
      if (!ticket || rest.length > 0) throw new Failed("error", "usage: lanes claim <ticket> [--ttl <seconds>] [--human] [--initiative <folder>]");
      return verbs.claim(cwd, ticket, { ttl: seconds(values.ttl), human: values.human ?? false, initiative: values.initiative });
    }
    case "heartbeat":
      none();
      return verbs.heartbeat(cwd, { ttl: seconds(values.ttl) });
    case "release":
      none();
      return verbs.release(cwd);
    case "land":
      none();
      return verbs.land(cwd);
    case "watch":
      none();
      return watch(cwd);
    case "status":
      none();
      return verbs.status(cwd);
    case "events":
      none();
      return verbs.events(cwd);
    case "gate":
      none();
      if (!values.branch) throw new Failed("error", "usage: lanes gate --branch <name> [--base <name>]");
      return verbs.gate(cwd, { branch: values.branch, base: values.base });
  }
}

async function main(argv: string[]): Promise<ExitCode> {
  const given = argv[0] ?? "";
  const say = (out: Output): void => {
    process.stdout.write(`${JSON.stringify(out)}\n`);
  };
  if (argv.length === 1 && (given === "--help" || given === "-h")) {
    process.stdout.write(HELP);
    return EXIT.ok;
  }
  if (!(VERBS as readonly string[]).includes(given)) {
    const out: Failure = {
      ok: false,
      verb: given,
      reason: "unsupported",
      message: `lanes does not know the verb "${given}": lanes --help lists the verbs it knows`,
    };
    say(out);
    return EXIT.unsupported;
  }
  const verb = given as Verb;
  try {
    say(await dispatch(verb, argv.slice(1)));
    return EXIT.ok;
  } catch (e) {
    if (e instanceof Refused) {
      const out: Refusal = {
        ok: false,
        verb,
        reason: e.reason,
        message: e.message,
        ...(e.holder ? { holder: e.holder } : {}),
        ...(e.checks ? { checks: e.checks } : {}),
      };
      say(out);
      return EXIT.refused;
    }
    const reason = e instanceof Failed ? e.reason : "error";
    const message = e instanceof Error ? e.message : String(e);
    say({ ok: false, verb, reason, message });
    return EXIT[reason];
  }
}

process.exitCode = await main(process.argv.slice(2));
