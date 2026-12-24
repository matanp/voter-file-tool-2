import { render } from "@testing-library/react";

const mockIdentify = jest.fn<void, unknown[]>();
const mockReset = jest.fn<void, []>();
const mockRegister = jest.fn<void, unknown[]>();
const mockUseSession = jest.fn<unknown, []>();

/** PostHog's persisted `$user_state`, which survives reloads. */
let mockUserState: "anonymous" | "identified" = "anonymous";

jest.mock("posthog-js", () => {
  const client = {
    /** Configs passed to init (it runs at import, before test-scope consts exist). */
    initConfigs: [] as unknown[],
    initKeys: [] as string[],
    // Like the real SDK, run the `loaded` callback during init.
    init: (key: string, config: { loaded?: (ph: unknown) => void }) => {
      client.initKeys.push(key);
      client.initConfigs.push(config);
      config.loaded?.(client);
    },
    identify: (...args: unknown[]) => {
      mockUserState = "identified";
      mockIdentify(...args);
    },
    get_property: (name: string) =>
      name === "$user_state" ? mockUserState : undefined,
    reset: () => {
      mockUserState = "anonymous";
      mockReset();
    },
    register: (...args: unknown[]) => {
      mockRegister(...args);
    },
  };
  return { __esModule: true, default: client };
});
jest.mock("posthog-js/react", () => ({
  PostHogProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
jest.mock("next-auth/react", () => ({
  useSession: () => mockUseSession(),
}));

import type { CaptureResult } from "posthog-js";
import {
  CSPostHogProvider as Provider,
  isLocalHost,
  maskReadableAttribute,
} from "~/components/providers/PostHog";

function event(properties: Record<string, unknown> = {}): CaptureResult {
  return { uuid: "e1", event: "$pageview", properties } as CaptureResult;
}

interface MockClient {
  initConfigs: Array<{
    before_send?: (e: CaptureResult | null) => CaptureResult | null;
  }>;
  initKeys: string[];
}
const mockClient = () =>
  jest.requireMock<{ default: MockClient }>("posthog-js").default;

const ORIGINAL_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
function setKey(key: string | undefined) {
  if (key === undefined) delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  else process.env.NEXT_PUBLIC_POSTHOG_KEY = key;
}

/** Re-evaluates the module, as a full page load does, and returns its init call count. */
function loadModule(key: string | undefined): number {
  setKey(key);
  const before = mockClient().initKeys.length;
  jest.isolateModules(() => {
    jest.requireActual("~/components/providers/PostHog");
  });
  return mockClient().initKeys.length - before;
}

function authed(privilegeLevel = "Admin") {
  return {
    status: "authenticated",
    data: {
      user: { id: "u1", name: "Ada", email: "ada@example.com" },
      privilegeLevel,
    },
  };
}

describe("CSPostHogProvider", () => {
  beforeEach(() => {
    setKey("phc_test");
    mockIdentify.mockClear();
    mockRegister.mockClear();
    window.sessionStorage.clear();
    mockReset.mockClear();
    mockUserState = "anonymous";
  });
  afterAll(() => setKey(ORIGINAL_KEY));

  it("initializes with the project key when one is set", () => {
    expect(loadModule("phc_test")).toBe(1);
    expect(mockClient().initKeys.at(-1)).toBe("phc_test");
  });

  it("does not initialize when the key is empty or unset", () => {
    expect(loadModule("")).toBe(0);
    expect(loadModule(undefined)).toBe(0);
  });

  it("does not identify, register or reset when the key is empty", () => {
    setKey("");
    mockUseSession.mockReturnValue(authed());
    const { rerender } = render(<Provider>x</Provider>);
    expect(mockIdentify).not.toHaveBeenCalled();
    expect(mockRegister).not.toHaveBeenCalled();

    mockUserState = "identified";
    mockUseSession.mockReturnValue({ status: "unauthenticated", data: null });
    rerender(<Provider>x</Provider>);
    expect(mockReset).not.toHaveBeenCalled();
  });

  it("does not re-identify when a refetch returns an equal session", () => {
    mockUseSession.mockReturnValue(authed());
    const { rerender } = render(<Provider>x</Provider>);

    // A refetch yields a new, structurally equal session object.
    mockUseSession.mockReturnValue(authed());
    rerender(<Provider>x</Provider>);

    expect(mockIdentify).toHaveBeenCalledTimes(1);
    expect(mockIdentify).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ privilegeLevel: "Admin" }),
    );
    expect(mockRegister).toHaveBeenCalledWith({ privilege_level: "Admin" });
  });

  it("marks a user on a local host as DEV, even outside next dev", () => {
    // jsdom's host is localhost and NODE_ENV is "test".
    mockUseSession.mockReturnValue(authed());
    render(<Provider>x</Provider>);
    expect(mockIdentify).toHaveBeenCalledWith("u1", {
      name: "DEV - Ada",
      email: "DEV - ada@example.com",
      privilegeLevel: "Admin",
      devMode: true,
    });
  });

  it.each([
    ["localhost", true],
    ["ust.localhost", true],
    ["127.0.0.1", true],
    ["[::1]", true],
    ["opensourcepolitics.online", false],
    ["voter-file-tool-git-main.vercel.app", false],
    ["localhost.example.com", false],
    ["notlocalhost", false],
  ])("isLocalHost(%s) is %s", (host, expected) => {
    expect(isLocalHost(host)).toBe(expected);
  });

  it("re-identifies when person properties change", () => {
    mockUseSession.mockReturnValue(authed("Admin"));
    const { rerender } = render(<Provider>x</Provider>);

    mockUseSession.mockReturnValue(authed("Leader"));
    rerender(<Provider>x</Provider>);

    expect(mockIdentify).toHaveBeenCalledTimes(2);
  });

  it("builds the before_send hook from the page URL and the tab's storage", () => {
    const hookAfterLoadAt = (path: string) => {
      window.history.replaceState(null, "", path);
      loadModule("phc_test");
      const hook = mockClient().initConfigs.at(-1)?.before_send;
      if (!hook) throw new Error("no before_send hook");
      return hook;
    };
    const tags = { qa_agent: true, qa_run: "run-a" };

    expect(hookAfterLoadAt("/?qa_run=run-a")(event())?.properties).toEqual(
      tags,
    );
    // A later full load in the same tab, without params, stays tagged.
    expect(hookAfterLoadAt("/committees")(event())?.properties).toEqual(tags);
    window.history.replaceState(null, "", "/");
  });

  it("keeps invite tokens out of events and replays", () => {
    const token = "ab".repeat(32);
    loadModule("phc_test");
    const config = mockClient().initConfigs.at(-1) as {
      before_send: (e: CaptureResult) => CaptureResult | null;
      logs: { beforeSend: () => unknown };
      session_recording: {
        maskAttributeFn: typeof maskReadableAttribute;
        maskCapturedNetworkRequestFn: (r: { name: string }) => { name: string };
      };
    };
    // Flags requests carry the first URL and skip before_send.
    expect(config).toHaveProperty("advanced_disable_feature_flags", true);
    expect(config.logs.beforeSend()).toBeNull();
    const sent = config.before_send({
      ...event({ $current_url: `https://site.test/auth/invite/${token}` }),
      $set_once: { $initial_pathname: `/auth/invite/${token}` },
    });
    expect(sent?.properties.$current_url).toBe(
      "https://site.test/auth/invite/:token",
    );
    expect(sent?.$set_once).toEqual({
      $initial_pathname: "/auth/invite/:token",
    });

    const replay = config.session_recording;
    expect(replay.maskAttributeFn("href", `/auth/invite/${token}`)).toBe(
      "/auth/invite/:token",
    );
    expect(
      replay.maskCapturedNetworkRequestFn({ name: `/api/auth/invite/${token}` }),
    ).toEqual({ name: "/api/auth/invite/:token" });
  });

  it("resets PostHog when an identified session ends", () => {
    mockUseSession.mockReturnValue(authed());
    const { rerender } = render(<Provider>x</Provider>);

    mockUseSession.mockReturnValue({ status: "unauthenticated", data: null });
    rerender(<Provider>x</Provider>);
    expect(mockReset).toHaveBeenCalledTimes(1);

    // Signing back in identifies again, even as the same user.
    mockUseSession.mockReturnValue(authed());
    rerender(<Provider>x</Provider>);
    expect(mockIdentify).toHaveBeenCalledTimes(2);
  });

  it("resets a person whose session expired between visits", () => {
    // Identified on an earlier visit; the session expired before this load.
    mockUserState = "identified";
    mockUseSession.mockReturnValue({ status: "unauthenticated", data: null });
    const { rerender } = render(<Provider>x</Provider>);
    expect(mockReset).toHaveBeenCalledTimes(1);

    rerender(<Provider>x</Provider>);
    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it("does not reset again after signOutEverywhere already did", () => {
    mockUseSession.mockReturnValue(authed());
    const { rerender } = render(<Provider>x</Provider>);

    // signOutEverywhere({ redirect: false }) resets, then the session ends.
    jest
      .requireMock<{ default: { reset: () => void } }>("posthog-js")
      .default.reset();
    mockUseSession.mockReturnValue({ status: "unauthenticated", data: null });
    rerender(<Provider>x</Provider>);
    expect(mockReset).toHaveBeenCalledTimes(1);
  });

  it("does not reset anonymous visitors", () => {
    mockUseSession.mockReturnValue({ status: "unauthenticated", data: null });
    render(<Provider>x</Provider>);
    expect(mockReset).not.toHaveBeenCalled();
  });

  it("masks all on-screen text in replays and autocapture", () => {
    loadModule("phc_test");
    expect(mockClient().initConfigs.at(-1)).toEqual(
      expect.objectContaining({
        mask_all_text: true,
        mask_all_element_attributes: true,
        enable_recording_console_log: false,
        session_recording: expect.objectContaining({
          maskAllInputs: true,
          maskTextSelector: "*",
          // The reloaded module's own copy of maskReadableAttribute.
          maskAttributeFn: expect.any(Function) as unknown,
        }) as unknown,
      }),
    );
    const config = mockClient().initConfigs.at(-1) as {
      session_recording: { maskAttributeFn: typeof maskReadableAttribute };
    };
    expect(config.session_recording.maskAttributeFn("title", "Jane")).toBe(
      "****",
    );
  });

  it("masks readable attributes in replays but keeps layout ones", () => {
    expect(maskReadableAttribute("aria-label", "Remove MAIN ST")).toBe(
      "**************",
    );
    expect(maskReadableAttribute("title", "Jane")).toBe("****");
    expect(maskReadableAttribute("class", "flex gap-1")).toBe("flex gap-1");
    expect(maskReadableAttribute("href", "/committees?town=X")).toBe(
      "/committees?town=X",
    );
  });
});
