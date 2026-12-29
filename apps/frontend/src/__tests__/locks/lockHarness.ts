/**
 * Runs real routes against real PostgreSQL in a forced order. Each route runs as a named
 * actor; Prisma middleware can hold an actor just before a chosen query, with the locks its
 * transaction already has, while the others run into them.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { type Prisma, PrismaClient } from "@prisma/client";
import type { NextRequest } from "next/server";

type Query = { model?: string; action: string; sql: string };
type Pause = {
  actor: string;
  matches: (query: Query) => boolean;
  /** Which matching query to stop before, counted from 1. */
  nth: number;
  seen: number;
  reached: () => void;
  released: Promise<void>;
};
/** Changes a query before it runs, to try a fix without touching app code. */
export type Rewrite = {
  /** Runs `FOR UPDATE` as `FOR NO KEY UPDATE` in raw queries on these tables. */
  noKeyOn?: string[];
  /** Committee ids an actor locks, lowest first, at the start of each of its transactions. */
  lockFirst?: Record<string, number[]>;
  /** Drops the no-op SET of key columns from the roster import's committee upsert. */
  emptyCommitteeUpsert?: boolean;
};

const actors = new AsyncLocalStorage<string>();

export class LockHarness {
  readonly observer = new PrismaClient();
  private pauses: Pause[] = [];
  private releases: Array<() => void> = [];
  private rewrite: Rewrite = {};
  /** Actors whose query PostgreSQL aborted to break a deadlock. */
  victims: string[] = [];
  /** Locks weakened so far, so a variant can't pass without having changed anything. */
  weakened = 0;
  lockedFirst = 0;
  /** Every other database error, as "actor: code". */
  otherErrors: string[] = [];

  constructor(prisma: PrismaClient) {
    const begin = prisma.$transaction.bind(prisma) as (work: unknown, options?: unknown) => unknown;
    const lockingBegin = (work: unknown, options?: unknown) => {
      const ids = this.rewrite.lockFirst?.[actors.getStore() ?? ""];
      if (!ids || typeof work !== "function") return begin(work, options);
      return begin(async (tx: Prisma.TransactionClient) => {
        for (const id of [...ids].sort((left, right) => left - right)) {
          await tx.$queryRaw`SELECT id FROM "CommitteeList" WHERE id = ${id} FOR NO KEY UPDATE`;
          this.lockedFirst += 1;
        }
        return (work as (tx: Prisma.TransactionClient) => unknown)(tx);
      }, options);
    };
    Object.defineProperty(prisma, "$transaction", { value: lockingBegin, configurable: true });

    prisma.$use(async (params, next) => {
      const actor = actors.getStore() ?? "setup";
      const args = params.args as { query?: unknown; update?: unknown } | undefined;
      const isRaw = params.action === "queryRaw" || params.action === "executeRaw";
      const sql = isRaw ? rawSql(params.args) : "";
      for (const pause of this.pauses) {
        if (pause.actor !== actor) continue;
        if (!pause.matches({ model: params.model, action: params.action, sql })) continue;
        pause.seen += 1;
        if (pause.seen !== pause.nth) continue;
        pause.reached();
        await pause.released;
      }
      const tables = this.rewrite.noKeyOn ?? [];
      if (sql.includes("FOR UPDATE") && tables.some((table) => sql.includes(`FROM "${table}"`))) {
        params.args = weaken(params.args);
        this.weakened += 1;
      }
      if (
        this.rewrite.emptyCommitteeUpsert &&
        params.model === "CommitteeList" &&
        params.action === "upsert" &&
        args
      ) {
        args.update = {};
      }
      try {
        return (await next(params)) as unknown;
      } catch (error) {
        const text = `${(error as { code?: string }).code ?? ""} ${String(error)}`;
        if (/40P01|deadlock detected|P2034/.test(text)) this.victims.push(actor);
        else this.otherErrors.push(`${actor}: ${(error as { code?: string }).code ?? "error"}`);
        throw error;
      }
    });
  }

  reset(rewrite: Rewrite = {}): void {
    this.pauses = [];
    this.releases = [];
    this.victims = [];
    this.otherErrors = [];
    this.weakened = 0;
    this.lockedFirst = 0;
    this.rewrite = rewrite;
  }

  /** Lets every held actor go, so a failed test doesn't leave a transaction open. */
  releaseAll(): void {
    this.releases.forEach((release) => release());
  }

  /** Waits for transactions a failed test left behind, which would block the next TRUNCATE. */
  async idle(): Promise<void> {
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const rows = await this.observer.$queryRaw<Array<{ open: bigint }>>`
        SELECT COUNT(*) AS open FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() AND xact_start IS NOT NULL`;
      if (Number(rows[0]?.open ?? 0) === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("A transaction from the previous test is still open");
  }

  run<T>(actor: string, work: () => Promise<T>): Promise<T> {
    return actors.run(actor, async () => work());
  }

  holdBefore(actor: string, matches: (query: Query) => boolean, nth = 1) {
    let reached!: () => void;
    let release!: () => void;
    const whenReached = new Promise<void>((resolve) => (reached = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    this.pauses.push({ actor, matches, nth, seen: 0, reached, released });
    this.releases.push(release);
    return { reached: within(whenReached, `${actor} never reached its pause`), release };
  }

  /** Resolves once `count` connections to this database are waiting for a lock. */
  async waiters(count: number): Promise<void> {
    for (let attempt = 0; attempt < 160; attempt += 1) {
      if ((await this.waiting()) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`Expected ${count} connections waiting for a lock, saw ${await this.waiting()}`);
  }

  async waiting(): Promise<number> {
    const rows = await this.observer.$queryRaw<Array<{ waiting: bigint }>>`
      SELECT COUNT(*) AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    return Number(rows[0]?.waiting ?? 0);
  }
}

function within<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 4_000);
    }),
  ]);
}

/** Middleware gets a tagged raw query as [fragments, ...values]. */
function rawSql(args: unknown): string {
  const [fragments] = args as [unknown];
  return Array.isArray(fragments) ? fragments.join("?") : String(fragments);
}

function weaken(args: unknown): unknown {
  const [fragments, ...values] = args as [string[], ...unknown[]];
  return [fragments.map((text) => text.replace("FOR UPDATE", "FOR NO KEY UPDATE")), ...values];
}

export function request(body: unknown): NextRequest {
  return {
    json: async () => body,
    method: "POST",
    url: "http://localhost/api/lock-check",
  } as unknown as NextRequest;
}

export const locks =
  (table: string) =>
  ({ sql }: Query) =>
    sql.includes(`FROM "${table}"`) && sql.includes("FOR UPDATE");

export const calls =
  (model: string, action: string) =>
  (query: Query) =>
    query.model === model && query.action === action;
