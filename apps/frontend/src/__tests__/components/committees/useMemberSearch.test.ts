/** The member search hook's request ordering; its screen is in CommitteeWorkspace.memberSearch.test.tsx. */
import { act, renderHook, waitFor } from "@testing-library/react";

import { useMemberSearch } from "~/app/committees/workspace/useMemberSearch";
import { fetchJsonResponse, installFetchMock } from "../../utils/mocks";

/** Answers each search when the test says so, even one the hook has aborted. */
function serveOnDemand() {
  const replies: Array<(response: ReturnType<typeof fetchJsonResponse>) => void> = [];
  const fetchMock = installFetchMock(
    () => new Promise((resolve) => replies.push(resolve)),
  );
  return { replies, fetchMock };
}

const found = (truncated: boolean) => fetchJsonResponse({ hits: [], truncated });

it("ignores a reply to the request before a reload, even for the same query", async () => {
  const { replies } = serveOnDemand();
  const { result } = renderHook(() => useMemberSearch("smith"));
  await waitFor(() => expect(replies).toHaveLength(1));
  act(() => result.current.reload());
  await waitFor(() => expect(replies).toHaveLength(2));

  await act(async () => replies[1]!(found(true)));
  expect(result.current.state).toEqual({ status: "ready", hits: [], truncated: true });

  await act(async () => replies[0]!(found(false)));
  expect(result.current.state).toEqual({ status: "ready", hits: [], truncated: true });
});

it("stays idle when the reply lands after the query was cleared", async () => {
  const { replies } = serveOnDemand();
  const { result, rerender } = renderHook(({ q }) => useMemberSearch(q), {
    initialProps: { q: "smith" },
  });
  await waitFor(() => expect(replies).toHaveLength(1));
  rerender({ q: "" });

  await act(async () => replies[0]!(found(false)));
  expect(result.current.state).toEqual({ status: "idle" });
});
