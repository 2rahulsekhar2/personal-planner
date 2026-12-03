import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { comingUp, dateIn, fallsOn, nextDate, occasionReminders, whatItIs, whenFrom, type Occasion } from "@/lib/occasions";

const occ = (over: Partial<Occasion>): Occasion => ({
  id: "amma", user_id: "me", circle_id: null, name: "Amma", kind: "birthday", month: 12, day: 5, year: 1966, remind_days: [0, 1], notes: null,
  updated_at: "2026-01-01T00:00:00Z", ...over,
});

describe("occasion dates", () => {
  it("falls on the same day and month each year", () => {
    expect(dateIn(occ({}), 2027)).toBe("2027-12-05");
    expect(fallsOn(occ({}), "2030-12-05")).toBe(true);
    expect(fallsOn(occ({}), "2030-12-06")).toBe(false);
  });
  it("moves 29 February to the 28th in years without one", () => {
    const leap = occ({ month: 2, day: 29 });
    expect(dateIn(leap, 2027)).toBe("2027-02-28");
    expect(dateIn(leap, 2028)).toBe("2028-02-29");
  });
  it("finds the next date, today included", () => {
    expect(nextDate(occ({}), "2026-12-05")).toBe("2026-12-05");
    expect(nextDate(occ({}), "2026-12-06")).toBe("2027-12-05");
  });
  it("says what the day marks", () => {
    expect(whatItIs(occ({}), 2026)).toBe("Turns 60");
    expect(whatItIs(occ({ kind: "anniversary", year: 2016 }), 2026)).toBe("10th anniversary");
    expect(whatItIs(occ({ kind: "anniversary", year: 2015 }), 2026)).toBe("11th anniversary");
    expect(whatItIs(occ({ kind: "remembrance", year: 2025 }), 2026)).toBe("1 year");
    expect(whatItIs(occ({ year: null }), 2026)).toBe("");
  });
  it("says how far off it is", () => {
    expect(whenFrom("2026-12-03", "2026-12-03")).toBe("Today");
    expect(whenFrom("2026-12-03", "2026-12-04")).toBe("Tomorrow");
    expect(whenFrom("2026-12-03", "2026-12-06")).toBe("In 3 days");
  });
  it("lists the soonest first", () => {
    const list = comingUp([occ({ id: "a", month: 1, day: 2 }), occ({ id: "b", month: 12, day: 25 })], "2026-12-03");
    expect(list.map((x) => x.date)).toEqual(["2026-12-25", "2027-01-02"]);
  });
});

describe("occasion reminders", () => {
  const plan = (o: Occasion[], nowIso: string, recipients = (x: Occasion) => [x.user_id]) =>
    occasionReminders({ occasions: o, now: DateTime.fromISO(nowIso, { zone: "utc" }), recipients, zoneOf: () => "Asia/Kolkata" });

  it("plans the day before and the day itself, at 9 in the morning local time", () => {
    // 4 December, 6 PM in India: tomorrow's day-of reminder, and today's day-before one (9 AM passed, so now).
    const rows = plan([occ({})], "2026-12-04T12:30:00Z");
    expect(rows).toEqual([
      expect.objectContaining({ money_ref: expect.stringMatching(/^occasion:amma:2026-12-05:1:/), send_at: "2026-12-04T12:30:00.000Z", title: "🎂 Amma’s birthday is tomorrow" }),
      expect.objectContaining({ money_ref: expect.stringMatching(/^occasion:amma:2026-12-05:0:/), send_at: "2026-12-05T03:30:00.000Z", title: "🎂 Amma’s birthday is today", body: "Turns 60. A good day to call." }),
    ]);
  });
  it("tells everyone a shared occasion goes to", () => {
    const rows = plan([occ({ circle_id: "fam" })], "2026-12-05T01:00:00Z", () => ["me", "ravi"]);
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set(["me", "ravi"]));
  });
  it("writes a new reminder once the occasion is changed", () => {
    const [a] = plan([occ({ remind_days: [0] })], "2026-12-05T01:00:00Z");
    const [b] = plan([occ({ remind_days: [0], updated_at: "2026-12-04T00:00:00Z" })], "2026-12-05T01:00:00Z");
    expect(a.money_ref).not.toBe(b.money_ref);
  });
  it("has nothing to say on other days", () => {
    expect(plan([occ({})], "2026-11-20T05:00:00Z")).toEqual([]);
  });
});
