/**
 * A stand-in for the few GitHub endpoints the host adapter calls, on 127.0.0.1, with every request
 * recorded. Shapes follow GitHub's docs (REST "Pulls" and "Rules", GraphQL
 * `markPullRequestReadyForReview`), cut down to the fields lanes reads. The GraphQL list of pull
 * requests with their checks has the shape GitHub gave for this repository's and cli/cli's, and for a
 * repository that is not there, on 2026-12-23. A ruleset read back has the
 * shape of lanes-todo's, read with `gh api` on 2026-12-17.
 */

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A check run as GraphQL gives it: GitHub lists every run of one check on a commit, the older ones too. */
export interface FakeRun {
  name: string;
  /** Left out: COMPLETED when there is a conclusion, else IN_PROGRESS. */
  status?: string;
  conclusion?: string;
  startedAt?: string | null;
  /** The app that ran it, github-actions when left out, and for a workflow's job its workflow and event. */
  app?: string;
  workflow?: string;
  event?: string;
}

/** A commit status, which an integration posts by name. */
export interface FakeStatus {
  context: string;
  state: string;
  createdAt?: string;
}

export interface FakePull {
  number: number;
  node_id: string;
  html_url: string;
  draft: boolean;
  state: "open" | "closed";
  title: string;
  body: string;
  head: { ref: string; repo: { full_name: string } };
  /** `repo` as GitHub gives it; left out, lanes goes by the name in origin's address. */
  base: { ref: string; repo?: { full_name: string } };
  checks: Array<FakeRun | FakeStatus>;
  /** The commit GitHub has for the head branch, when it is not the one `tipOf` gives. */
  oid?: string;
}

export interface FakeRuleset {
  id: number;
  name: string;
  body: Record<string, unknown>;
}

export interface Seen {
  method: string;
  path: string;
  at: number;
  headers: IncomingMessage["headers"];
  body: unknown;
}

export class FakeGitHub {
  readonly owner: string;
  readonly repo: string;
  readonly pulls: FakePull[] = [];
  readonly rulesets: FakeRuleset[] = [];
  readonly seen: Seen[] = [];
  /** Answer the next request matching `method path-prefix` with this status instead. */
  readonly failNext = new Map<string, number>();
  /** Cut the connection half way through the next answer. */
  cutNext = false;
  /** Run once before the next pull request list is answered: something happening meanwhile. */
  beforeNextList: (() => Promise<void>) | undefined;
  /** The commit a branch is at on the remote, for the list of pull requests with their checks. */
  tipOf: (branch: string) => string = () => "0".repeat(40);
  /** Run once before the next such list is answered. */
  beforeNextChecks: (() => Promise<void>) | undefined;
  /** How many pull requests, and how many checks of one, a page of that list holds. */
  pageSize = 50;
  checksSize = 100;
  /**
   * The token may not read checks: GitHub gives the rest, null in their place, and an error for each. A
   * fine-grained token is refused all of them, or with "Commit statuses" each check run (cli/cli#12597).
   */
  withhold: "all" | "runs" | undefined;
  private server: Server | undefined;
  private port = 0;

  constructor(owner: string, repo: string) {
    this.owner = owner;
    this.repo = repo;
  }

  get api(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get graphql(): string {
    return `${this.api}/graphql`;
  }

  /** The environment that points lanes at this fake, as GitHub Actions would point it at GitHub. */
  env(token: string | null = "test-token"): Record<string, string> {
    return {
      LANES_HOST: "github",
      GITHUB_API_URL: this.api,
      GITHUB_GRAPHQL_URL: this.graphql,
      GITHUB_REPOSITORY: `${this.owner}/${this.repo}`,
      ...(token ? { GH_TOKEN: token } : {}),
    };
  }

  addPull(head: string, draft: boolean, from = `${this.owner}/${this.repo}`): FakePull {
    const n = this.pulls.length + 1;
    const p: FakePull = {
      number: n,
      node_id: `PR_node_${n}`,
      html_url: `https://github.example/${this.owner}/${this.repo}/pull/${n}`,
      draft,
      state: "open",
      title: `pull ${n}`,
      body: "",
      head: { ref: head, repo: { full_name: from } },
      base: { ref: "main" },
      checks: [],
    };
    this.pulls.push(p);
    return p;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8").on("data", (d: string) => {
        raw += d;
      });
      req.on("end", () => {
        void (async () => {
          const url = new URL(req.url ?? "/", this.api);
          const body: unknown = raw ? JSON.parse(raw) : undefined;
          this.seen.push({ method: req.method ?? "", path: url.pathname, at: Date.now(), headers: req.headers, body });
          const hook = this.beforeNextList;
          if (hook && req.method === "GET" && url.pathname.endsWith("/pulls")) {
            this.beforeNextList = undefined;
            await hook();
          }
          const before = this.beforeNextChecks;
          if (before && isPullList(body)) {
            this.beforeNextChecks = undefined;
            await before();
          }
          const [status, out] = this.answer(req.method ?? "", url, body);
          const text = JSON.stringify(out);
          res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
          if (this.cutNext) {
            this.cutNext = false;
            res.write(text.slice(0, text.length / 2), () => res.destroy());
          } else res.end(text);
        })();
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private answer(method: string, url: URL, body: unknown): [number, unknown] {
    for (const [key, status] of this.failNext) {
      const [m, prefix] = key.split(" ");
      if (m === method && prefix && url.pathname.startsWith(prefix)) {
        this.failNext.delete(key);
        return [status, { message: "the fake was told to fail" }];
      }
    }
    if (url.pathname === "/graphql" && method === "POST") return this.graphqlAnswer(body);
    const rulesets = `/repos/${this.owner}/${this.repo}/rulesets`;
    if (url.pathname === rulesets && method === "GET") return [200, this.rulesets.map((r) => ({ id: r.id, name: r.name }))];
    if (url.pathname === rulesets && method === "POST") {
      const b = body as Record<string, unknown>;
      if (typeof b["name"] !== "string" || b["enforcement"] === undefined) return [422, { message: "Validation Failed" }];
      const r: FakeRuleset = { id: 100 + this.rulesets.length, name: b["name"], body: b };
      this.rulesets.push(r);
      return [201, { id: r.id, name: r.name, _links: { html: { href: `https://github.example/${this.owner}/${this.repo}/rules/${r.id}` } } }];
    }
    const one = url.pathname.startsWith(`${rulesets}/`) ? this.rulesets.find((r) => `${rulesets}/${r.id}` === url.pathname) : undefined;
    if (one && method === "GET") {
      // "Get a repository ruleset": the whole ruleset, its rules with each check's integration_id.
      return [200, { ...one.body, id: one.id, name: one.name, source_type: "Repository", source: `${this.owner}/${this.repo}` }];
    }
    if (one && method === "PUT") {
      one.body = body as Record<string, unknown>;
      return [200, { id: one.id, name: one.name, _links: { html: { href: `https://github.example/${this.owner}/${this.repo}/rules/${one.id}` } } }];
    }
    const pulls = `/repos/${this.owner}/${this.repo}/pulls`;
    if (url.pathname === pulls && method === "GET") {
      const head = url.searchParams.get("head");
      const state = url.searchParams.get("state") ?? "open";
      return [200, this.pulls.filter((p) => (state === "all" || p.state === state) && (!head || `${this.owner}:${p.head.ref}` === head))];
    }
    if (url.pathname === pulls && method === "POST") {
      const b = body as { title?: string; head?: string; base?: string; body?: string; draft?: boolean };
      if (!b.title || !b.head || !b.base) return [422, { message: "Validation Failed" }];
      if (this.pulls.some((p) => p.state === "open" && p.head.ref === b.head)) {
        return [422, { message: `A pull request already exists for ${this.owner}:${b.head}.` }];
      }
      const p = this.addPull(b.head, b.draft === true);
      p.title = b.title;
      p.body = b.body ?? "";
      p.base = { ref: b.base };
      return [201, p];
    }
    return [404, { message: "Not Found" }];
  }

  /** How often, and when, lanes asked for the pull requests with their checks. */
  get lists(): Seen[] {
    return this.seen.filter((s) => isPullList(s.body));
  }

  private graphqlAnswer(body: unknown): [number, unknown] {
    const b = body as { query?: string; variables?: { id?: string; owner?: string; repo?: string; branch?: string | null; after?: string | null } };
    if (isPullList(body)) {
      const { owner, repo, branch, after } = b.variables ?? {};
      if (owner !== this.owner || repo !== this.repo) {
        // GitHub answers 200, with the error beside the null.
        return [200, { data: { repository: null }, errors: [{ type: "NOT_FOUND", path: ["repository"], message: `Could not resolve to a Repository with the name '${owner}/${repo}'.` }] }];
      }
      const all = this.pulls.filter((p) => p.state === "open" && (!branch || p.head.ref === branch));
      const from = after ? Number(after) : 0;
      const to = from + this.pageSize;
      const nodes = all.slice(from, to).map((p) => this.pullNode(p));
      const data = { repository: { pullRequests: { pageInfo: { hasNextPage: to < all.length, endCursor: nodes.length > 0 ? String(to) : null }, nodes } } };
      if (!this.withhold) return [200, { data }];
      const paths: Array<Array<string | number>> = [];
      for (const [i, n] of nodes.entries()) {
        const path = ["repository", "pullRequests", "nodes", i, "statusCheckRollup"];
        const checks = (n["statusCheckRollup"] as { contexts: { nodes: unknown[] } } | null)?.contexts.nodes;
        if (this.withhold === "all") n["statusCheckRollup"] = null;
        else checks?.fill(null);
        paths.push(...(this.withhold === "all" ? [path] : (checks ?? []).map((_, j) => [...path, "contexts", "nodes", j])));
      }
      return [200, { data, errors: paths.map((path) => ({ type: "FORBIDDEN", path, message: "Resource not accessible by personal access token" })) }];
    }
    if (b.query?.includes("markPullRequestReadyForReview")) {
      const p = this.pulls.find((x) => x.node_id === b.variables?.id);
      if (!p) return [200, { errors: [{ message: `Could not resolve to a node with the global id of '${b.variables?.id}'` }] }];
      p.draft = false;
      return [200, { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } }];
    }
    return [200, { errors: [{ message: "the fake does not know this query" }] }];
  }

  private pullNode(p: FakePull): Record<string, unknown> {
    const oid = p.oid ?? this.tipOf(p.head.ref);
    const contexts = p.checks.map((c) =>
      "context" in c
        ? { __typename: "StatusContext", createdAt: "2026-12-23T12:00:00Z", ...c }
        : {
            __typename: "CheckRun",
            name: c.name,
            status: c.status ?? (c.conclusion ? "COMPLETED" : "IN_PROGRESS"),
            conclusion: c.conclusion ?? null,
            startedAt: c.startedAt === undefined ? "2026-12-23T12:00:00Z" : c.startedAt,
            checkSuite: {
              app: { slug: c.app ?? "github-actions" },
              workflowRun: c.app ? null : { event: c.event ?? "pull_request", workflow: { name: c.workflow ?? "CI" } },
            },
          },
    );
    return {
      url: p.html_url,
      isDraft: p.draft,
      isCrossRepository: p.head.repo.full_name !== `${this.owner}/${this.repo}`,
      headRefName: p.head.ref,
      headRefOid: oid,
      // Null until the commit has a check or a status.
      statusCheckRollup: contexts.length === 0 ? null : { contexts: { pageInfo: { hasNextPage: contexts.length > this.checksSize }, nodes: contexts.slice(0, this.checksSize) } },
    };
  }
}

function isPullList(body: unknown): boolean {
  return /\bpullRequests\(/.test((body as { query?: string } | undefined)?.query ?? "");
}
