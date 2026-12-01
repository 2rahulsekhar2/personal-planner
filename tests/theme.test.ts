import { describe, expect, it } from "vitest";
import { clockOf, dialPoint, hourAt, partOfDay, SKY_RING, skyColorAt, skyDarkness, themeAt } from "@/lib/theme";

describe("theme by the hour", () => {
  it("is light while the sun is up, 6 AM to 6 PM", () => {
    expect([5.75, 6, 12, 17.75, 18, 23].map(themeAt)).toEqual(["dark", "light", "light", "light", "dark", "dark"]);
  });
  it("darkens the background sky by its own hour, easing through dawn and dusk", () => {
    expect(skyDarkness(12)).toBe(0);
    expect(skyDarkness(0)).toBe(1);
    expect(skyDarkness(6)).toBeCloseTo(0.5);
    expect(skyDarkness(18)).toBeCloseTo(0.5);
    expect(skyDarkness(5)).toBeGreaterThan(skyDarkness(7));
  });
  it("names the part of the day and the time", () => {
    expect(partOfDay(18.5)).toBe("Dusk");
    expect(clockOf(18.5)).toBe("6:30 PM");
    expect(clockOf(0)).toBe("12:00 AM");
    expect(clockOf(12.25)).toBe("12:15 PM");
  });
});

describe("the sky dial", () => {
  const r = 100;
  const round = (p: { x: number; y: number }) => ({ x: Math.round(p.x) + 0, y: Math.round(p.y) + 0 });
  it("puts midnight at the bottom, sunrise on the left, noon at the top, sunset on the right", () => {
    expect(round(dialPoint(0, r))).toEqual({ x: 0, y: 100 });
    expect(round(dialPoint(6, r))).toEqual({ x: -100, y: 0 });
    expect(round(dialPoint(12, r))).toEqual({ x: 0, y: -100 });
    expect(round(dialPoint(18, r))).toEqual({ x: 100, y: 0 });
  });
  it("reads an hour back from a point, to the quarter hour", () => {
    for (const h of [0, 3.25, 6, 9.5, 12, 18.75, 23.75]) {
      const p = dialPoint(h, r);
      expect(hourAt(p.x, p.y)).toBe(h);
    }
    expect(hourAt(-100, 1)).toBe(6); // a hair below the left edge still snaps to 6 AM
  });
  it("colours the ring and the face from the sky's stops", () => {
    expect(skyColorAt(0)).toBe("#0b0f2e");
    expect(skyColorAt(12)).toBe("#d9ecff");
    expect(skyColorAt(23.99)).toMatch(/^#[0-9a-f]{6}$/);
    expect(SKY_RING.startsWith("conic-gradient(#d9ecff 0deg")).toBe(true);
    expect(SKY_RING.endsWith("#d9ecff 360deg)")).toBe(true);
  });
});
