/**
 * Runs `start` with a person's answers given in advance, since a test has no terminal to type them
 * in: `node start-asked.ts '<answers as a JSON array>' <lane> <ticket> [--space <name>] [--dry-run]`.
 * An answer of null is the person closing the prompt. Prints `{ asked, said, code, result }`.
 */

import { parseArgs } from "node:util";
import { start, StartStopped, type StartResult } from "../../src/start.ts";

const [answersJson = "[]", ...args] = process.argv.slice(2);
const answers = JSON.parse(answersJson) as Array<string | null>;
const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { space: { type: "string" }, "dry-run": { type: "boolean" } } });
const asked: string[] = [];
const said: string[] = [];
let code = 0;
let result: StartResult & { message?: string };
try {
  result = await start(process.cwd(), {
    lane: positionals[0] ?? "",
    ticket: positionals[1] ?? null,
    loop: false,
    human: false,
    terminal: "herdr",
    space: values.space,
    model: undefined,
    initiative: undefined,
    dryRun: values["dry-run"] ?? false,
    say: (line) => said.push(line),
    ask: async (question) => {
      asked.push(question);
      if (answers.length === 0) throw new Error(`no answer left for: ${question}`);
      return answers.shift() ?? null;
    },
  });
} catch (e) {
  if (!(e instanceof StartStopped)) throw e;
  code = e.code;
  result = { ...e.result, message: e.message };
}
process.stdout.write(`${JSON.stringify({ asked, said, code, result })}\n`);
