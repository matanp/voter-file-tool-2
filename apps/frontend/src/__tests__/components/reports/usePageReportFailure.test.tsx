/** Where a full-page form's failed request is shown, and what it says. */
import { act, render, renderHook, screen } from "@testing-library/react";
import { ReportFormFailure } from "~/components/reports/ReportFormFailure";
import {
  keepUnstartedReports,
  useUnstartedReports,
} from "~/components/reports/unstartedReports";
import { usePageReportFailure } from "~/components/reports/usePageReportFailure";
import { ApiError, RequestTimeoutError } from "~/lib/apiError";

const renderForm = () =>
  renderHook(() =>
    usePageReportFailure({ type: "VoterList", href: "/voter-list-reports" }),
  );
const inTopBar = () => renderHook(() => useUnstartedReports()).result.current;
const refused = new ApiError(403, "Admins only", { error: "Admins only" });

beforeEach(() => keepUnstartedReports(() => false));

it("is shown by the form while it's open", () => {
  const { result } = renderForm();
  act(() => result.current.onStartError(refused));
  expect(result.current.failure).toBe("Admins only");
  expect(inTopBar()).toEqual([]);
});

it("says the report may have started when there was no answer", () => {
  const { result } = renderForm();
  act(() => result.current.onStartError(new RequestTimeoutError()));
  expect(result.current.failure).toMatch(/may still have started/);
  render(<ReportFormFailure message={result.current.failure!} />);
  expect(screen.getByRole("alert")).toHaveTextContent(
    /^The report may not have started/,
  );
});

it.each([
  ["refused", refused],
  ["noAnswer", new RequestTimeoutError()],
])("goes to the top bar once the user has left (%s)", (failure, error) => {
  const { result, unmount } = renderForm();
  unmount();
  act(() => result.current.onStartError(error));
  expect(inTopBar()).toEqual([
    expect.objectContaining({
      type: "VoterList",
      href: "/voter-list-reports",
      failure,
    }),
  ]);
});
