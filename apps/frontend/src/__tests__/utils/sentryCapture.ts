import type * as Sentry from "@sentry/nextjs";

type ServerSdk = Pick<typeof Sentry, "flush" | "getCurrentScope">;
type Envelope = [unknown, [{ type: string }, unknown][]];

/**
 * An invented voter. It lives here because an event quotes the source lines
 * around each stack frame, so a test that spelled the values out would find them.
 */
export const VOTER = {
  VRCNUM: "12345678",
  lastName: "Voterly",
  firstName: "Jane",
  street: "Elm Street",
};
export const VOTER_VALUES = new RegExp(Object.values(VOTER).join("|"), "i");

/**
 * Starts the real server SDK with this app's own `sentry.server.config`, but
 * keeps what it would send. The test file has to mock "@sentry/nextjs" with
 * `sentryWithTransport`, so that the config gets the transport.
 *
 * Test files run in one process can see each other's client, and the SDK won't
 * start while there is one. So this drops any earlier client, and the test file
 * has to call `stop` when it ends.
 */
export function startServerSentry(sdk: ServerSdk) {
  process.env.NEXT_PUBLIC_SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
  const dropClient = () => sdk.getCurrentScope().setClient(undefined);
  dropClient();
  jest.requireActual("../../../sentry.server.config");
  return {
    stop: dropClient,
    /** The error events sent since the last call. */
    async takeEvents(): Promise<Sentry.ErrorEvent[]> {
      await sdk.flush(2000);
      return sentEvents.splice(0);
    },
  };
}

const sentEvents: Sentry.ErrorEvent[] = [];

const transport = () => ({
  send: (envelope: Envelope) => {
    for (const [header, payload] of envelope[1]) {
      if (header.type === "event") {
        // As it goes over the wire.
        sentEvents.push(
          JSON.parse(JSON.stringify(payload)) as Sentry.ErrorEvent,
        );
      }
    }
    return Promise.resolve({});
  },
  flush: () => Promise.resolve(true),
});

/** The real SDK, sending to `takeEvents` instead of the network. */
export function sentryWithTransport(): typeof Sentry {
  const actual = jest.requireActual<typeof Sentry>("@sentry/nextjs");
  return {
    ...actual,
    init: (options) => actual.init({ ...options, transport }),
  };
}
