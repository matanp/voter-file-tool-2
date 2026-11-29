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
    // Like the real SDK, run the `loaded` callback during init.
    init: (_key: string, config: { loaded?: (ph: unknown) => void }) => {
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
  maskReadableAttribute,
} from "~/components/providers/PostHog";
import { QA_TAGS_STORAGE_KEY, addQaTags, resolveQaTags } from "~/lib/qaTags";

function event(properties: Record<string, unknown> = {}): CaptureResult {
  return { uuid: "e1", event: "$pageview", properties } as CaptureResult;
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
    mockIdentify.mockClear();
    window.sessionStorage.clear();
    mockReset.mockClear();
    mockUserState = "anonymous";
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

  it("re-identifies when person properties change", () => {
    mockUseSession.mockReturnValue(authed("Admin"));
    const { rerender } = render(<Provider>x</Provider>);

    mockUseSession.mockReturnValue(authed("Leader"));
    rerender(<Provider>x</Provider>);

    expect(mockIdentify).toHaveBeenCalledTimes(2);
  });

  it("tags a ?qa_agent tab and saves the tag for the tab", () => {
    expect(resolveQaTags("?qa_agent=1", window.sessionStorage)).toEqual({
      qa_agent: true,
    });
    expect(window.sessionStorage.getItem(QA_TAGS_STORAGE_KEY)).toBe(
      JSON.stringify({ qa_agent: true }),
    );
  });

  it("does not tag ordinary visits", () => {
    expect(resolveQaTags("?q=smith", window.sessionStorage)).toEqual({});
    expect(window.sessionStorage.getItem(QA_TAGS_STORAGE_KEY)).toBeNull();
  });

  it("tags a tab with a ?qa_run id", () => {
    expect(
      resolveQaTags(
        "?qa_agent=1&qa_run=pilot-us01-sonnet-d",
        window.sessionStorage,
      ),
    ).toEqual({ qa_agent: true, qa_run: "pilot-us01-sonnet-d" });
  });

  it("treats a valid qa_run alone as agent traffic", () => {
    const id = "a".repeat(64);
    expect(resolveQaTags(`?qa_run=${id}`, window.sessionStorage)).toEqual({
      qa_agent: true,
      qa_run: id,
    });
  });

  it.each([
    ["empty", ""],
    ["too long", "a".repeat(65)],
    ["spaced", "run 1"],
    ["markup", "<script>"],
  ])("ignores a qa_run id that is %s", (_label, value) => {
    expect(
      resolveQaTags(
        `?qa_agent=1&qa_run=${encodeURIComponent(value)}`,
        window.sessionStorage,
      ),
    ).toEqual({ qa_agent: true });
  });

  it("does not tag a visit whose only tag is an invalid qa_run", () => {
    expect(resolveQaTags("?qa_run=run%201", window.sessionStorage)).toEqual({});
  });

  it("keeps the tab's tags on later loads without params", () => {
    resolveQaTags("?qa_agent=1&qa_run=run-a", window.sessionStorage);
    expect(resolveQaTags("?town=X", window.sessionStorage)).toEqual({
      qa_agent: true,
      qa_run: "run-a",
    });
  });

  it("replaces the tab's tags when it is opened for a new run", () => {
    resolveQaTags("?qa_agent=1&qa_run=run-a", window.sessionStorage);
    expect(resolveQaTags("?qa_run=run-b", window.sessionStorage)).toEqual({
      qa_agent: true,
      qa_run: "run-b",
    });
  });

  it("tags from the URL alone when storage is unavailable", () => {
    expect(resolveQaTags("?qa_run=run-a", null)).toEqual({
      qa_agent: true,
      qa_run: "run-a",
    });
  });

  it("ignores a corrupt saved value", () => {
    window.sessionStorage.setItem(QA_TAGS_STORAGE_KEY, "{not json");
    expect(resolveQaTags("", window.sessionStorage)).toEqual({});
  });

  it("stamps the tags onto events, keeping their own properties", () => {
    const tagged = addQaTags({ qa_agent: true, qa_run: "run-a" })(
      event({ $pathname: "/committees" }),
    );
    expect(tagged?.properties).toEqual({
      $pathname: "/committees",
      qa_agent: true,
      qa_run: "run-a",
    });
  });

  it("leaves events from untagged tabs alone, and passes null through", () => {
    const hook = addQaTags({});
    expect(hook(event({ a: 1 }))?.properties).toEqual({ a: 1 });
    expect(addQaTags({ qa_agent: true })(null)).toBeNull();
  });

  it("wires the hook into init so every event is tagged", () => {
    const { default: client } = jest.requireMock<{
      default: { initConfigs: Array<{ before_send?: unknown }> };
    }>("posthog-js");
    expect(typeof client.initConfigs[0]?.before_send).toBe("function");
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
    const { default: client } = jest.requireMock<{
      default: { initConfigs: unknown[] };
    }>("posthog-js");
    expect(client.initConfigs[0]).toEqual(
      expect.objectContaining({
        mask_all_text: true,
        mask_all_element_attributes: true,
        enable_recording_console_log: false,
        session_recording: expect.objectContaining({
          maskAllInputs: true,
          maskTextSelector: "*",
          maskAttributeFn: maskReadableAttribute,
        }) as unknown,
      }),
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
