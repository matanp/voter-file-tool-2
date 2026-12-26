import { AsyncLocalStorage } from "node:async_hooks";
import type { PrismaClient } from "@prisma/client";

const insideTransaction = new AsyncLocalStorage<true>();
let escapedWrites: string[] = [];

/** `$queryRaw` counts as a write: the app uses it for row locks and `UPDATE … RETURNING`. */
const CLIENT_WRITE = /^\$(transaction|executeRaw|queryRaw)/;
const MODEL_WRITE = /^(create|update|upsert|delete)/;

function refuse(call: string): () => never {
  return () => {
    escapedWrites.push(call);
    throw new Error(
      `prisma.${call} was called inside a $transaction callback, so it would not roll back. Use the callback's client.`,
    );
  };
}

/**
 * Wraps the mock client that app code imports as `~/lib/prisma`. While a
 * `$transaction` callback runs, writes through the wrapper throw; writes through
 * the callback's own client, which is `client` itself, work. Only calls made by
 * the callback count, so another write running at the same time is allowed.
 */
export function guardTransactions<Client extends PrismaClient>(
  client: Client,
): Client {
  return new Proxy(client, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop);
      if (typeof prop !== "string") return value;

      if (insideTransaction.getStore() && CLIENT_WRITE.test(prop)) {
        return refuse(prop);
      }
      if (prop === "$transaction") {
        const transaction = value as (...args: unknown[]) => unknown;
        return (work: unknown, ...options: unknown[]) =>
          transaction(
            typeof work === "function"
              ? (tx: unknown) =>
                  insideTransaction.run(true, () => work(tx) as unknown)
              : work,
            ...options,
          );
      }
      if (
        prop.startsWith("$") ||
        value === null ||
        (typeof value !== "object" && typeof value !== "function")
      ) {
        return value;
      }
      return new Proxy(value, {
        get(model, method) {
          return typeof method === "string" &&
            MODEL_WRITE.test(method) &&
            insideTransaction.getStore()
            ? refuse(`${prop}.${method}`)
            : (Reflect.get(model, method) as unknown);
        },
      });
    },
  });
}

/** The refused writes since the last call, such as `committeeTerm.updateMany`. */
export function takeEscapedWrites(): string[] {
  const taken = escapedWrites;
  escapedWrites = [];
  return taken;
}
