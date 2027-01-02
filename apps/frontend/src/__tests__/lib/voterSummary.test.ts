import {
  ageOn,
  mailtoHref,
  searchedFieldDetails,
  telHref,
  voterRowLine,
  voterDateText,
} from "~/lib/voterSummary";
import { createMockVoterRecord } from "../utils/testUtils";

const RESIDENT = createMockVoterRecord({
  VRCNUM: "TEST000001",
  firstName: "ALEX",
  middleInitial: "Q",
  lastName: "SAMPLE",
  suffixName: "JR",
  houseNum: 100,
  street: "EXAMPLE ST",
  apartment: "2",
  city: "PITTSFORD",
  townCode: "080",
  L_T: "17",
  electionDistrict: 6,
  stateAssmblyDistrict: "136",
  telephone: "(555)010-0100",
  email: "alex@example.com",
  zipCode: "00000",
  DOB: new Date("1950-03-05T00:00:00Z"),
});

describe("ageOn", () => {
  const today = new Date(2026, 2, 5); // 5 March 2026, local
  it("turns over on the birthday, whatever the time zone", () => {
    expect(ageOn("1950-03-05T00:00:00.000Z", today)).toBe(76);
    expect(ageOn("1950-03-06T00:00:00.000Z", today)).toBe(75);
  });
  it("is null for a missing, invalid or future date", () => {
    expect(ageOn(null, today)).toBeNull();
    expect(ageOn("nope", today)).toBeNull();
    expect(ageOn("2030-01-01T00:00:00.000Z", today)).toBeNull();
  });
});

describe("voterRowLine", () => {
  it("is address, town, LD and ED, with the committee's town and LD", () => {
    expect(voterRowLine(RESIDENT, [])).toEqual([
      "100 EXAMPLE ST APT 2",
      "ROCHESTER",
      "LD 17",
      "ED 6",
    ]);
  });
  it("leaves out the LD in a town without wards", () => {
    expect(voterRowLine({ ...RESIDENT, L_T: "000" }, [])).toEqual([
      "100 EXAMPLE ST APT 2",
      "ROCHESTER",
      "ED 6",
    ]);
  });
  it("shows a half address, which the voter file codes as -1", () => {
    expect(voterRowLine({ ...RESIDENT, halfAddress: "-1" }, [])[0]).toBe(
      "100 1/2 EXAMPLE ST APT 2",
    );
  });
  it("falls back to the postal city when the town is unknown", () => {
    expect(voterRowLine({ ...RESIDENT, townCode: null }, [])[1]).toBe(
      "PITTSFORD",
    );
  });
  it("drops parts the record doesn't have", () => {
    expect(
      voterRowLine(
        {
          ...RESIDENT,
          houseNum: null,
          street: " ",
          apartment: null,
          L_T: null,
          electionDistrict: null,
        },
        [],
      ),
    ).toEqual(["ROCHESTER"]);
  });
  it("ends with searched fields the row doesn't already show", () => {
    expect(
      voterRowLine(RESIDENT, [
        "street",
        "party",
        "electionDistrict",
        "stateAssmblyDistrict",
        "telephone",
      ]).slice(4),
    ).toEqual(["Assembly 136", "(555)010-0100"]);
  });
});

describe("searchedFieldDetails", () => {
  it("shows the date of birth and voter ID when searched", () => {
    expect(searchedFieldDetails(RESIDENT, ["DOB", "VRCNUM"])).toEqual([
      "Born 3/5/1950",
      "ID TEST000001",
    ]);
  });
  it("shows a searched postal city only when the town is a different name", () => {
    expect(searchedFieldDetails(RESIDENT, ["city"])).toEqual([
      "City PITTSFORD",
    ]);
    expect(
      searchedFieldDetails({ ...RESIDENT, city: "ROCHESTER" }, ["city"]),
    ).toEqual([]);
  });
  it("shows a searched half address only when there is no street address", () => {
    const half = { ...RESIDENT, halfAddress: "-1" };
    expect(searchedFieldDetails(half, ["halfAddress"])).toEqual([]);
    expect(
      searchedFieldDetails({ ...half, street: null }, ["halfAddress"]),
    ).toEqual(["Half address 1/2"]);
  });
  it("skips blank values and the file's 0 half address", () => {
    expect(
      searchedFieldDetails({ ...RESIDENT, email: "", street: null, halfAddress: "0" }, [
        "email",
        "halfAddress",
      ]),
    ).toEqual([]);
  });
});

describe("contact links", () => {
  it("builds tel: from the digits", () => {
    expect(telHref("(555)010-0100")).toBe("tel:5550100100");
  });
  it("gives no link for a malformed number or address", () => {
    expect(telHref("(-55)010-0100")).toBeNull();
    expect(mailtoHref("not an email")).toBeNull();
    expect(mailtoHref("a@example.com?bcc=b@example.com")).toBeNull();
  });
  it("builds mailto:", () => {
    expect(mailtoHref("alex@example.com")).toBe("mailto:alex@example.com");
  });
});

// jest.globalSetup.cjs pins TZ=America/New_York, where formatting a UTC-midnight date in local
// time shows the previous day.
describe("voterDateText", () => {
  it("runs in a zone where local formatting would shift the day", () => {
    expect(new Date("1972-03-05T00:00:00.000Z").getDate()).toBe(4);
  });

  it.each([
    ["a UTC-midnight Date", new Date("1972-03-05T00:00:00.000Z"), "3/5/1972"],
    ["a UTC-midnight ISO string", "1972-03-05T00:00:00.000Z", "3/5/1972"],
    ["a plain day", "1972-03-05", "3/5/1972"],
    ["a Pacific-midnight row", "2003-05-26T07:00:00.000Z", "5/26/2003"],
    ["Pacific local mean time, before 1883", "1880-01-02T07:52:58.000Z", "1/2/1880"],
  ])("shows %s on its own day", (_, date, expected) => {
    expect(voterDateText(date)).toBe(expected);
  });

  it.each([null, undefined, "", "not a date", new Date(NaN)])(
    "shows nothing for %p",
    (date) => {
      expect(voterDateText(date)).toBeNull();
    },
  );
});
