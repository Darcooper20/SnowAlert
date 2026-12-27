import { describe, expect, it } from "vitest";
import { PASSES } from "../data/passes";
import { CARDS, PROGRAMS, TRANSFERS } from "../data/hotels";
import { seal, sessionValid, signSession, unseal } from "../src/crypto";
import { milesBetween } from "../src/geo";
import { hotelsNear, programMatches } from "../src/hotels";
import { emailText, PARSERS } from "../src/parsers";
import { coverage, datesBetween } from "../src/pass";
import { DEFAULT_SETTINGS, cleanSettings } from "../src/settings";
import { emptyBalance, mergeBalance } from "../src/wallet";

const base = { ...DEFAULT_SETTINGS, passId: "ikon-base" };
const at = (resort: string | undefined, date: string, s = base) => coverage({ id: "x", resort }, date, s);

describe("pass coverage", () => {
  it("defaults to a 3 hour drive and a 6 inch storm", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ maxHours: 3, thresholdIn: 6 });
  });
  it.each([
    ["2026-12-25", "covered"], ["2026-12-26", "blackout"], ["2026-12-30", "blackout"], ["2026-12-31", "covered"],
    ["2027-01-15", "covered"], ["2027-01-16", "blackout"], ["2027-01-17", "blackout"], ["2027-01-18", "covered"],
    ["2027-02-12", "covered"], ["2027-02-13", "blackout"], ["2027-02-14", "blackout"], ["2027-02-15", "covered"],
    ["2027-07-01", "unverified"],
  ])("Ikon Base on %s is %s", (date, state) => expect(at("stratton", date).state).toBe(state));
  it("counts shared days and required reservations", () => {
    const s = { ...base, daysUsed: { "killington-pico": 5 } };
    expect(at("pico", "2027-01-05", s).state).toBe("no-days");
    expect(at("loon", "2027-01-05").label).toBe("On your pass, 5 of 5 days left, reservation required");
  });
  it("never guesses for a pass without checked rules", () => {
    expect(at("stratton", "2027-01-05", { ...base, passId: "epic" }).state).toBe("unverified");
    expect(at(undefined, "2027-01-05").state).toBe("off-pass");
  });
  it("has 15 unlimited resorts and unique keys", () => {
    const { resorts } = PASSES.find((p) => p.id === "ikon-base")!.rules!;
    expect(resorts.filter((r) => r.days === null)).toHaveLength(15);
    expect(new Set(resorts.map((r) => r.key)).size).toBe(resorts.length);
  });
  it("lists each local date a storm touches", () => {
    const start = Date.UTC(2026, 11, 31, 3) / 1000; // Dec 30, 10 PM Eastern
    expect(datesBetween(start, start + 5 * 3600, "America/New_York")).toEqual(["2026-12-30", "2026-12-31"]);
    expect(datesBetween(start, start + 2 * 3600, "America/New_York")).toEqual(["2026-12-30"]);
  });
});

describe("email parsing (invented examples)", () => {
  it("reads Hyatt, ignoring base points and nights", () => {
    const t = emailText("Hi Pat\n\nExplorist |\n12,345\nCurrent Points\n\n9,999\nLifetime Base\nPoints\n( https://x.test/a )", false);
    expect(PARSERS.hyatt!.parse(t)).toEqual({ status: "Explorist", points: 12345 });
  });
  it("reads both Hilton layouts", () => {
    expect(PARSERS.hilton!.parse(emailText("Silver\nMember #000000000 ( # )1,234 Points****", false))).toEqual({ status: "Silver", points: 1234 });
    expect(PARSERS.hilton!.parse(emailText("Current Tier\n------\n\nGold\n\nPoints Balance\n-----\n\n0\n", false))).toEqual({ status: "Gold", points: 0 });
  });
  it("reads the IHG tier held, not the one advertised", () => {
    const t = emailText("SIGN IN\n\n|\n\n Gold Elite\n\nLock in\nDiamond Elite\nstatus", false);
    expect(PARSERS.ihg!.parse(t)).toEqual({ status: "Gold Elite" });
    expect(PARSERS.ihg!.parse("Upgrade to Diamond Elite")).toEqual({});
  });
  it("reads Citi from HTML", () => {
    const t = emailText("<style>9 Points as of 1/1/2020</style><a href='x'>4,321&nbsp;Points as of 01/02/2027</a>", true);
    expect(PARSERS.citi!.parse(t)).toEqual({ points: 4321 });
  });
  it("does not treat points earned or offered as a balance", () => {
    const t = "You earned 50,000 points this year. Earn up to 3,000 Bonus Points. Use your 2,468 ThankYou Points";
    for (const p of Object.values(PARSERS)) expect(p.parse(t)).toEqual({});
  });
});

describe("wallet", () => {
  const manual = mergeBalance(emptyBalance("hyatt"), { points: 100, at: 50, source: "manual" });
  it("keeps a manual balance until a newer email", () => {
    expect(mergeBalance(manual, { points: 7, at: 49, source: "email" }).points).toBe(100);
    expect(mergeBalance(manual, { points: 7, at: 51, source: "email" })).toMatchObject({ points: 7, pointsSource: "email" });
  });
  it("leaves points alone when an email has only a status", () => {
    expect(mergeBalance(manual, { status: "Globalist", at: 99, source: "email" })).toMatchObject({ points: 100, pointsAt: 50, status: "Globalist" });
  });
});

describe("hotels", () => {
  const w = (program: string, points: number | null, status: string | null = null) => ({ ...emptyBalance(program), points, status });
  it("ranks status and points over either alone, then transfers, then cards", () => {
    const m = programMatches([w("hyatt", 10, "Globalist"), w("ihg", null, "Gold Elite"), w("hilton", 5, "Member"), w("bilt", 9)], ["amex-platinum"], "2027-01-02");
    expect([...m.values()].map((x) => [x.program, x.rank]).sort()).toEqual([["hilton", 3], ["hyatt", 5], ["ihg", 4], ["marriott", 2], ["wyndham", 2]]);
  });
  it("uses the Bilt to Hyatt rate in force on the day", () => {
    const text = (d: string) => programMatches([w("bilt", 9)], [], d).get("hyatt")!.reasons;
    expect(text("2026-12-31")).toEqual(["Can transfer from Bilt Rewards (1:1)"]);
    expect(text("2027-01-01")).toEqual(["Can transfer from Bilt Rewards (4:3)"]);
  });
  it("shows nothing without a benefit, and respects the radius", () => {
    const h = [{ name: "A", brand: "Hyatt", program: "hyatt", lat: 41, lon: -75 }, { name: "B", brand: "Hyatt", program: "hyatt", lat: 41, lon: -74 }];
    expect(hotelsNear({ lat: 41, lon: -75 }, 30, h, programMatches([], [], "2027-01-01"))).toEqual([]);
    expect(hotelsNear({ lat: 41, lon: -75 }, 30, h, programMatches([w("hyatt", 1)], [], "2027-01-01")).map((x) => x.name)).toEqual(["A"]);
  });
  it("only references programs that exist", () => {
    const ids = [...TRANSFERS.flatMap((t) => [t.from, t.to]), ...CARDS.flatMap((c) => c.benefits.flatMap((b) => b.program ?? []))];
    expect(ids.filter((id) => !PROGRAMS[id])).toEqual([]);
  });
});

describe("security helpers", () => {
  it("accepts only an untouched, unexpired session", async () => {
    const t = await signSession("k", 100);
    expect(await sessionValid("k", t, 99)).toBe(true);
    expect(await sessionValid("k", t, 100)).toBe(false);
    expect(await sessionValid("other", t, 99)).toBe(false);
    expect(await sessionValid("k", t.replace("100.", "999."), 99)).toBe(false);
    expect(await sessionValid("k", undefined, 99)).toBe(false);
  });
  it("round-trips an encrypted token", async () => {
    const key = "A".repeat(43);
    const sealed = await seal(key, "token");
    expect(sealed).not.toContain("token");
    expect(await unseal(key, sealed)).toBe("token");
  });
});

it("cleanSettings clamps numbers and drops unknown values", () => {
  const s = cleanSettings(DEFAULT_SETTINGS, { maxHours: 99, thresholdIn: "x", passId: "bogus", cards: ["amex-gold", "nope"], junk: 1 });
  expect(s).toMatchObject({ maxHours: 8, thresholdIn: 6, passId: DEFAULT_SETTINGS.passId, cards: ["amex-gold"] });
  expect(s).not.toHaveProperty("junk");
});

it("milesBetween is about right for one degree of latitude", () => {
  expect(milesBetween({ lat: 40, lon: -75 }, { lat: 41, lon: -75 })).toBeCloseTo(69.1, 1);
});
