import type { spanToJSON } from "@sentry/nextjs";

type SpanJSON = ReturnType<typeof spanToJSON>;

const TRACE_COMMENT = /\s*\/\* traceparent='[^']*' \*\/\s*$/;

/**
 * Removes the trace id that Prisma's tracing appends to a query's SQL. It
 * differs on every call, so runs of one query wouldn't group in Sentry.
 */
export function stripTraceComment(span: SpanJSON): SpanJSON {
  const statement = span.data["db.statement"];
  return {
    ...span,
    description: span.description?.replace(TRACE_COMMENT, ""),
    data:
      typeof statement === "string"
        ? { ...span.data, "db.statement": statement.replace(TRACE_COMMENT, "") }
        : span.data,
  };
}
