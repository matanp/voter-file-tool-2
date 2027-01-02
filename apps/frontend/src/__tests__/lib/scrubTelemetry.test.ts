import type { ErrorEvent, Event } from "@sentry/nextjs";
import {
  scrubInviteTokens,
  scrubSentryEvent,
  sentryScrubOptions,
} from "~/lib/scrubTelemetry";

const TOKEN = "0123456789abcdef".repeat(4);

describe("scrubInviteTokens", () => {
  it.each([
    [`/auth/invite/${TOKEN}`, "/auth/invite/:token"],
    [
      `GET /api/auth/invite/${TOKEN}/apply?x=1`,
      "GET /api/auth/invite/:token/apply?x=1",
    ],
    [
      `https://site.test/auth/invite/${TOKEN}#top`,
      "https://site.test/auth/invite/:token#top",
    ],
    [
      `/api/auth/signin?callbackUrl=%2Fauth%2Finvite%2F${TOKEN}&a=b`,
      "/api/auth/signin?callbackUrl=%2Fauth%2Finvite%2F:token&a=b",
    ],
    [`next=%252Fauth%252Finvite%252F${TOKEN}`, "next=%252Fauth%252Finvite%252F:token"],
    // A token cut short by an SDK's length limit.
    [`/auth/invite/${TOKEN.slice(0, 40)}`, "/auth/invite/:token"],
    [`/auth/invite/[token]?nxtPtoken=${TOKEN}`, "/auth/invite/[token]?nxtPtoken=:token"],
    [`${TOKEN.toUpperCase()} and ${TOKEN}`, ":token and :token"],
  ])("scrubs %s", (input, expected) => {
    expect(scrubInviteTokens(input)).toBe(expected);
  });

  it("scrubs the bare token in Next's router-state header", () => {
    const state = encodeURIComponent(
      JSON.stringify(["", { children: ["invite", { children: [["token", TOKEN, "d"]] }] }]),
    );
    expect(scrubInviteTokens(state)).not.toContain(TOKEN.slice(0, 16));
  });

  it.each([
    "/auth/invite/[token]",
    "/auth/invite/%5Btoken%5D/page.js",
    "/api/auth/invite/pending",
    "/admin/users?tab=invites",
    "/committees?town=MENDON",
    "0123456789abcdef0123456789abcdef",
  ])("leaves %s alone", (text) => {
    expect(scrubInviteTokens(text)).toBe(text);
  });

  it("reaches nested values, arrays and keys without changing the input", () => {
    const url = `https://site.test/auth/invite/${TOKEN}`;
    const input = {
      $set_once: { $initial_current_url: url },
      $heatmap_data: { [url]: [{ x: 1 }] },
      list: [url, 3, null],
    };
    const before = JSON.stringify(input);
    expect(scrubInviteTokens(input)).toEqual({
      $set_once: { $initial_current_url: "https://site.test/auth/invite/:token" },
      $heatmap_data: { "https://site.test/auth/invite/:token": [{ x: 1 }] },
      list: ["https://site.test/auth/invite/:token", 3, null],
    });
    expect(JSON.stringify(input)).toBe(before);
  });

  it("keeps dates and survives cycles", () => {
    const at = new Date(0);
    const input: Record<string, unknown> = { at };
    input.self = input;
    const output = scrubInviteTokens(input);
    expect(output.at).toBe(at);
    expect(output.self).toBe(output);
  });
});

function requestEvent(type: "transaction" | undefined): Event {
  return {
    type,
    transaction: `GET /auth/invite/${TOKEN}`,
    request: {
      method: "POST",
      url: `https://site.test/api/auth/invite/${TOKEN}/apply`,
      cookies: { "authjs.session-token": "s3cret" },
      data: '{"lastName":"Private"}',
      headers: {
        Cookie: "authjs.session-token=s3cret",
        authorization: "Bearer s3cret",
        "x-vercel-oidc-token": "s3cret",
        forwarded: "for=192.0.2.1;proto=https;sig=s3cret",
        "x-vercel-sc-headers": '{"Authorization":"Bearer s3cret"}',
        referer: `https://site.test/auth/invite/${TOKEN}`,
        "user-agent": "jest",
      },
    },
    breadcrumbs: [
      { category: "navigation", data: { to: `/auth/invite/${TOKEN}` } },
    ],
    contexts: { trace: { trace_id: "t", span_id: "s", data: { "http.target": `/auth/invite/${TOKEN}` } } },
    spans: [
      {
        span_id: "a",
        trace_id: "t",
        start_timestamp: 1,
        description: `GET /api/auth/invite/${TOKEN}`,
        data: { "http.url": `https://site.test/api/auth/invite/${TOKEN}` },
      },
    ],
    sdkProcessingMetadata: {
      dynamicSamplingContext: { transaction: `/auth/invite/${TOKEN}` },
      spanCountBeforeProcessing: 1,
    },
  };
}

describe("scrubSentryEvent", () => {
  it.each([
    ["an error", undefined, sentryScrubOptions.beforeSend],
    ["a transaction", "transaction", sentryScrubOptions.beforeSendTransaction],
  ] as const)(
    "removes cookies, credentials, the body and tokens from %s",
    (_name, type, hook) => {
      const scrubbed = hook(requestEvent(type) as ErrorEvent);
      const sent = JSON.stringify(scrubbed);
      expect(sent).not.toContain("s3cret");
      expect(sent).not.toContain("Private");
      expect(sent).not.toContain(TOKEN);
      expect(scrubbed?.request).toEqual({
        method: "POST",
        url: "https://site.test/api/auth/invite/:token/apply",
        headers: {
          referer: "https://site.test/auth/invite/:token",
          "user-agent": "jest",
        },
      });
      expect(scrubbed?.spans?.[0]?.description).toBe(
        "GET /api/auth/invite/:token",
      );
      expect(scrubbed?.sdkProcessingMetadata?.spanCountBeforeProcessing).toBe(1);
    },
  );

  it("keeps real stack frames and drops lines of the message", () => {
    const frame = (filename: string, fn?: string) => ({
      filename,
      function: fn,
      lineno: 1,
    });
    const real = [
      frame("/var/task/.next/server/app/page.js", "async Module.load"),
      frame("app:///_next/static/chunks/1.js", "Object.a [as b]"),
      frame("webpack-internal:///(rsc)/./src/x.ts", "new Thing"),
      frame("node:internal/process/task_queues", "process.processTicksAndRejections"),
      frame("<anonymous>", "Array.map"),
      frame("index 0", "async Promise.all"),
      frame("C:\\app\\x.js", "?"),
      frame("https://site.example/_next/static/chunks/1.js?dpl=dpl_a1", "d"),
      frame("/var/task/node_modules/x/y.mjs", "e"),
      frame("node:internal/streams/end-of-stream", "Readable.onclose"),
    ];
    const scrubbed = scrubSentryEvent({
      exception: {
        values: [
          {
            type: "Jane Voterly",
            value: "x",
            stacktrace: {
              frames: [
                ...real,
                { ...frame("/a.js", "f"), vars: { name: "Voterly" } },
                frame("/b.js", "value is Jane Voterly"),
                frame("/b.js", "VOTERLY,JANE,"),
                frame('or near "Voterly"'),
                { filename: "/o Jane Voterly" },
                { filename: "/02/1950", function: "born" },
                frame("/o Jane Voterly"),
                frame("/02/1950 10:30"),
                frame("/Jane"),
                frame("/12 Elm Street, Jane Voterly"),
                frame("/Elm Street"),
                frame("https://site.example/recordsearch?lastName=Voterly"),
                frame("https://r2.example/Voterly.pdf"),
                frame("app:///recordsearch", "$RS"),
                frame("Voterly", "line 1, value is Jane"),
              ],
            },
          },
        ],
      },
    });
    expect(scrubbed?.exception?.values).toEqual([
      {
        type: "Error",
        value: "x",
        stacktrace: { frames: [...real, frame("/a.js", "f"), frame("/b.js", "?"), frame("/b.js", "?")] },
      },
    ]);
  });

  it("cleans messages, console breadcrumbs and thrown values", () => {
    const click = { category: "ui.click", message: "button.save" };
    const scrubbed = scrubSentryEvent({
      message: "Report job lost",
      logentry: { message: 'bad row "Voterly"', params: ["Voterly"] },
      exception: {
        values: [
          {
            type: "UnhandledRejection",
            value:
              "Non-Error promise rejection captured with value: Jane\nVoterly",
          },
        ],
      },
      breadcrumbs: [
        click,
        {
          category: "console",
          level: "error",
          message: 'Search failed: Error: no match for "Voterly"',
          data: { logger: "console", arguments: [{ lastName: "Voterly" }] },
        },
        {
          category: "console",
          message: "getting presigned for  uploads/17-jane-voterly.csv",
        },
      ],
      extra: {
        reportId: "r1",
        __serialized__: { lastName: "Voterly" },
        arguments: ["Voterly"],
      },
    });
    expect(scrubbed).toEqual({
      message: "Report job lost",
      logentry: { message: "bad row" },
      exception: {
        values: [
          {
            type: "UnhandledRejection",
            value: "Non-Error promise rejection captured with value:",
          },
        ],
      },
      breadcrumbs: [
        click,
        {
          category: "console",
          level: "error",
          message: "Search failed: Error: no match for",
          data: { logger: "console" },
        },
        {
          category: "console",
          message: "getting presigned for  [file]",
          data: {},
        },
      ],
      extra: { reportId: "r1" },
    });
  });

  it("cleans a captured message", () => {
    expect(scrubSentryEvent({ message: 'no voter "Voterly"' })).toEqual({
      message: "no voter",
    });
  });

  it.each([
    [
      "Failed to fetch https://site.example.app/recordsearch?lastName=Voterly. Falling back",
      "Failed to fetch [url] Falling back",
    ],
    ['bad row "P/O.Box Voterly"', "bad row"],
    [`getting presigned for  uploads/${"voterly-".repeat(40)}.csv`, "getting presigned for  [file]"],
    [
      "Error getting file metadata for csv-uploads/1766900000000-jane-voterlycsv: NotFound",
      "Error getting file metadata for [file]: NotFound",
    ],
    [
      "Saved voter-file-uploads/1766900000000-jane-voterlytxt for import",
      "Saved [file] for import",
    ],
    ['[POST /api/example] "Voterly"', "[POST /api/example]"],
  ])("cleans the console output %j", (message, expected) => {
    const event = { breadcrumbs: [{ category: "console", message }] };
    expect(scrubSentryEvent(event)?.breadcrumbs?.[0]?.message).toBe(expected);
  });

  it.each([
    [{ code: "P2002" }, "P2002"],
    [{ errorCode: "P1001" }, "P1001"],
    [new Error("x", { cause: { code: "ECONNREFUSED" } }), "ECONNREFUSED"],
    [{ code: "Jane Voterly" }, undefined],
    ["Voterly", undefined],
  ])("tags the code of %p", (originalException, code) => {
    const scrubbed = scrubSentryEvent({ tags: { a: "b" } }, { originalException });
    expect(scrubbed?.tags).toEqual({ a: "b", ...(code && { error_code: code }) });
  });

  it("drops the event when scrubbing fails", () => {
    const event = {
      get request(): never {
        throw new Error("boom");
      },
    };
    expect(scrubSentryEvent(event)).toBeNull();
  });
});
