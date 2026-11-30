import { describe, expect, it } from "vitest";
import { timelineRows, toLines, trackAt, type Way } from "@/lib/money-timeline";

const today = "2026-11-30";
const salary: Way = { freq: "monthly", start: "2026-12-01", end: null, amount: 50000, percent: 0 };

describe("timelineRows", () => {
  it("runs on with no end date", () => {
    const { rows, endless } = timelineRows([salary], today);
    expect(endless).toBe(true);
    expect(rows[0]).toEqual({ t: "year", year: "2026" });
    expect(rows[1]).toMatchObject({ t: "start", date: "2026-12-01", amount: 50000 });
    expect(rows.some((r) => r.t === "end")).toBe(false);
  });

  it("shows a change of amount and folds the dates between", () => {
    const { rows } = timelineRows([{ ...salary, steps: [{ from: "2027-06-01", amount: 60000 }] }], today);
    expect(rows).toContainEqual({ t: "change", date: "2027-06-01", way: 0, amount: 60000 });
    expect(rows).toContainEqual({ t: "gap", count: 3, to: "2027-05-01" }); // Mar, Apr, May
    expect(rows.find((r) => r.t === "pay" && r.date === "2027-06-01")).toMatchObject({ amount: 60000 });
  });

  it("ends on the end date and counts every time", () => {
    const { rows, count, endless } = timelineRows([{ ...salary, end: "2027-11-30" }], today);
    expect(endless).toBe(false);
    expect(count).toBe(12);
    expect(rows.at(-1)).toMatchObject({ t: "end", date: "2027-11-30", amount: null });
  });

  it("shows the first date of each yearly raise", () => {
    const { rows } = timelineRows([{ ...salary, percent: 10 }], today);
    expect(rows).toContainEqual({ t: "pay", date: "2027-12-01", way: 0, amount: 55000, raised: true });
  });

  it("follows chosen weekdays", () => {
    const { rows } = timelineRows([{ ...salary, freq: "weekly", on: { weekdays: [1, 3] } }], today); // 1 Dec 2026 is a Tuesday
    expect(rows.filter((r) => r.t === "start" || r.t === "pay").map((r) => "date" in r && r.date).slice(0, 3)).toEqual(["2026-12-02", "2026-12-07", "2026-12-09"]);
  });

  it("puts every way on one line, each in date order", () => {
    const bonus: Way = { freq: "once", start: "2027-03-15", end: null, amount: 100000, percent: 0 };
    const { rows, ways } = timelineRows([salary, bonus, { ...salary, start: "" }], today);
    expect(ways).toHaveLength(2); // a way with no date yet is left out
    const dated = rows.filter((r): r is Extract<typeof r, { way: number }> => "way" in r);
    expect(dated.find((r) => r.way === 1)).toMatchObject({ t: "start", date: "2027-03-15", amount: 100000 });
    expect(dated.map((r) => r.date)).toEqual([...dated.map((r) => r.date)].sort());
  });
});

describe("timelineRows until", () => {
  it("shows every date up to the day asked, past the usual year", () => {
    const { rows } = timelineRows([salary], today, "2028-06-30");
    const dated = rows.filter((r) => r.t === "start" || r.t === "pay");
    expect(rows.some((r) => r.t === "gap")).toBe(false);
    expect(dated).toHaveLength(19); // Dec 2026 to Jun 2028
  });
});

describe("toLines", () => {
  it("puts every way due on one date into one stop with their total", () => {
    const { rows } = timelineRows([salary, { ...salary, amount: 20000 }], today);
    const first = toLines(rows).find((l) => l.t === "stop");
    expect(first).toMatchObject({ date: "2026-12-01", total: 70000, stops: [{ way: 0, t: "start" }, { way: 1, t: "start" }] });
  });

  it("runs a track between its start and end only", () => {
    const w = { ...salary, end: "2027-01-01" };
    expect(trackAt(w, "2026-12-01")).toEqual({ up: false, down: true });
    expect(trackAt(w, "2026-12-15")).toEqual({ up: true, down: true });
    expect(trackAt(w, "2027-01-01")).toEqual({ up: true, down: false });
  });
});
