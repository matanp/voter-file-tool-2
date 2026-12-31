import type { NodeOptions } from "@sentry/nextjs";

type SpanJSON = Parameters<NonNullable<NodeOptions["beforeSendSpan"]>>[0];

interface PrismaTracingHelper {
  getTraceParent: (context?: unknown) => string;
}

/**
 * Stops Prisma from appending the trace id to the SQL it runs. The id differs
 * on every call, so Postgres would prepare each query again, which costs a
 * round trip, and runs of one query wouldn't group in Sentry.
 *
 * The 5.15 engine adds the comment only when the sampled flag is written `01`,
 * but records its spans for `1` too. That is undocumented, so an upgrade can
 * change it. Call this after `Sentry.init`, which creates the helper.
 */
export function keepTraceIdOutOfSql(): void {
  const { PRISMA_INSTRUMENTATION: instrumentation } = globalThis as {
    PRISMA_INSTRUMENTATION?: { helper?: PrismaTracingHelper };
  };
  const helper = instrumentation?.helper;
  if (!helper) return;
  const getTraceParent = helper.getTraceParent.bind(helper);
  helper.getTraceParent = (context) =>
    getTraceParent(context).replace(/-01$/, "-1");
}

const PLACEHOLDER_LIST = /(\$\d+)(?:,\$\d+)+/g;

/**
 * Shortens a query span: `IN ($1,$2,$3)` becomes `IN ($1)`, and the second
 * copy of the SQL is dropped. Sentry rejects a whole trace over 1 MB, which a
 * large import could reach. The result must stay valid SQL: Sentry parses it to
 * find the table names.
 */
export function shortenQuerySpan(span: SpanJSON): SpanJSON {
  if (span.op !== "db") return span;
  const { "db.statement": statement, ...data } = span.data ?? {};
  return {
    ...span,
    description: span.description?.replace(PLACEHOLDER_LIST, "$1"),
    data: statement === span.description ? data : span.data,
  };
}
