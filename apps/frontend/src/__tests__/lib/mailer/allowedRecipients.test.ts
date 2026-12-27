import { mayEmail, parseAllowedTo } from "~/lib/mailer/allowedRecipients";

const ALEX = "alex@example.test";
let logged: jest.SpyInstance;
beforeEach(() => {
  logged = jest.spyOn(console, "error").mockReset();
});
afterEach(() => jest.restoreAllMocks());

it.each([undefined, "", "   "])("allows nobody when it is %p", (setting) => {
  expect(mayEmail(parseAllowedTo(setting), ALEX)).toBe(false);
  expect(logged).not.toHaveBeenCalled();
});

it.each(["*", " * "])("allows everyone when it is %p", (setting) => {
  expect(mayEmail(parseAllowedTo(setting), ALEX)).toBe(true);
});

it("allows only the listed addresses, ignoring case and spaces", () => {
  const allowed = parseAllowedTo(" Alex@Example.test ,sam@example.test");

  expect(mayEmail(allowed, ALEX)).toBe(true);
  expect(mayEmail(allowed, "SAM@example.test")).toBe(true);
  expect(mayEmail(allowed, "alex@example.test.evil.test")).toBe(false);
  expect(mayEmail(allowed, "pat@example.test")).toBe(false);
});

it.each([
  `${ALEX},`,
  `${ALEX}, sam`,
  `${ALEX},*`,
  `${ALEX}; sam@example.test`,
  `"${ALEX}"`,
  "*@example.test",
  '"*"',
  "**",
  "true",
  "everyone",
])("allows nobody when it is %p, and logs no address", (setting) => {
  expect(mayEmail(parseAllowedTo(setting), ALEX)).toBe(false);
  expect(logged).toHaveBeenCalledTimes(1);
  expect(String(logged.mock.calls[0])).not.toContain(ALEX);
});
