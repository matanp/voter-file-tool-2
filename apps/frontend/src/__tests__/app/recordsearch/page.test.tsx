import type { ReactElement } from "react";
import type { DropdownLists } from "@prisma/client";
import RecordSearch from "~/app/recordsearch/page";
import { createMockDropdownLists } from "../../utils/searchTestUtils";
import { prismaMock } from "../../utils/mocks";

jest.mock("~/app/recordsearch/RecordsList", () => ({
  RecordsList: () => null,
}));

describe("record search page", () => {
  it("leaves grouped spellings out of the City dropdown", async () => {
    prismaMock.dropdownLists.findFirst.mockResolvedValue(
      createMockDropdownLists({
        city: ["W HENRIETTA", "WEBSTER", "WEST HENRIETTA"],
      }),
    );
    (prismaMock.voterValueAlias.findMany as jest.Mock).mockResolvedValue([
      { variant: "W HENRIETTA" },
    ]);

    const page = (await (RecordSearch as () => Promise<unknown>)()) as ReactElement<{
      children: ReactElement<{ dropdownList: DropdownLists }>;
    }>;

    expect(page.props.children.props.dropdownList.city).toEqual([
      "WEBSTER",
      "WEST HENRIETTA",
    ]);
  });
});
