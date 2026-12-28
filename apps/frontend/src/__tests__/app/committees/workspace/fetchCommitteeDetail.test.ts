/** The message a failed detail request carries, for replies with and without a readable one. */
import { fetchCommitteeDetail } from "~/app/committees/workspace/useCommitteeDetail";
import { fetchJsonResponse, installFetchMock } from "../../../utils/mocks";

const load = () => fetchCommitteeDetail(7, new AbortController().signal);

it.each([
  ["the reply's error", { error: "Data integrity error" }, "Data integrity error"],
  ["the status when it has none", {}, "Failed to load committee (status 500)"],
  ["the status when it isn't text", { error: { code: "500" } }, "Failed to load committee (status 500)"],
  ["the status for a null reply", null, "Failed to load committee (status 500)"],
])("uses %s", async (_label, body, message) => {
  installFetchMock(async () => fetchJsonResponse(body, 500));
  await expect(load()).rejects.toThrow(message);
});

it("uses the status when the reply isn't JSON", async () => {
  installFetchMock(async () => ({
    ...fetchJsonResponse(null, 502),
    json: () => Promise.reject(new SyntaxError("Unexpected token <")),
  }));
  await expect(load()).rejects.toThrow("Failed to load committee (status 502)");
});
