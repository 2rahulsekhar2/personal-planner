import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { describeHourly, hourlyOf, hourlyTimes, HOURLY_ALL_DAY } from "@/lib/recurrence";
import { hourlyReminders, type HourlyTask } from "@/lib/hourly-reminders";

const local = (ts: DateTime[], tz: string) => ts.map((t) => t.setZone(tz).toFormat("HH:mm"));

describe("hourly times", () => {
  it("fires every hour from the start time to the end time, both included", () => {
    expect(local(hourlyTimes({ every: 1, from: "09:00", to: "18:00" }, "2026-12-01", "Asia/Kolkata"), "Asia/Kolkata")).toEqual(
      ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"],
    );
  });
  it("counts every N hours from the start, and stops before passing the end", () => {
    expect(local(hourlyTimes({ every: 3, from: "08:30", to: "20:00" }, "2026-12-01", "UTC"), "UTC")).toEqual(["08:30", "11:30", "14:30", "17:30"]);
  });
  it("covers the whole day when all day", () => {
    const all = hourlyTimes({ every: 1, ...HOURLY_ALL_DAY }, "2026-12-01", "UTC");
    expect(all).toHaveLength(24);
    expect(all[0].toUTC().toISO()).toBe("2026-12-01T00:00:00.000Z");
  });
  it("keeps the wall clock on a daylight-saving day, with no hour twice", () => {
    // London springs forward at 1 AM on 29 March 2026: 01:00 does not exist.
    const t = hourlyTimes({ every: 1, from: "00:00", to: "04:00" }, "2026-03-29", "Europe/London");
    expect(local(t, "Europe/London")).toEqual(["00:00", "02:00", "03:00", "04:00"]);
    expect(new Set(t.map(Number)).size).toBe(t.length);
  });
  it("gives nothing for a rule that is not one", () => {
    expect(hourlyTimes({ every: 1, from: "18:00", to: "09:00" }, "2026-12-01", "UTC")).toEqual([]);
    expect(hourlyOf(null)).toBeNull();
    expect(hourlyOf({ every: 2, from: "9:00", to: "18:00" })).toBeNull();
    expect(hourlyOf({ every: 40, from: "09:00", to: "18:00" })).toEqual({ every: 12, from: "09:00", to: "18:00" });
  });
  it("reads back as a sentence", () => {
    expect(describeHourly({ every: 1, from: "09:00", to: "18:00" })).toBe("Every hour, 9 AM to 6 PM");
    expect(describeHourly({ every: 2, from: "09:30", to: "17:00" })).toBe("Every 2 hours, 9:30 AM to 5 PM");
    expect(describeHourly({ every: 3, ...HOURLY_ALL_DAY })).toBe("Every 3 hours, all day");
  });
});

describe("hourly reminders to write", () => {
  const task = (over: Partial<HourlyTask> = {}): HourlyTask => ({
    id: "t1", user_id: "me", title: "Drink water", due_date: "2026-12-01", state: "pending",
    hourly: { every: 1, from: "09:00", to: "18:00" }, created_at: "2026-11-30T00:00:00Z", ...over,
  });
  const zone = () => "Asia/Kolkata";
  // 10:58 AM in India: the window reaches back 5 minutes and on to 12:03 PM.
  const now = DateTime.fromISO("2026-12-01T05:28:00Z");
  const from = now.minus({ minutes: 5 }), to = now.plus({ minutes: 65 });

  it("writes the hours in the window, in the owner's time zone", () => {
    expect(hourlyReminders([task()], zone, from, to)).toEqual([
      { user_id: "me", task_id: "t1", send_at: "2026-12-01T05:30:00.000Z", title: "Drink water", body: "Every hour, 9 AM to 6 PM. Mark it done to stop these.", hourly: true },
      { user_id: "me", task_id: "t1", send_at: "2026-12-01T06:30:00.000Z", title: "Drink water", body: "Every hour, 9 AM to 6 PM. Mark it done to stop these.", hourly: true },
    ]);
  });
  it("writes nothing for a task that is done, has no hourly rule, or is due another day", () => {
    expect(hourlyReminders([task({ state: "completed" }), task({ hourly: null }), task({ due_date: "2026-12-02" })], zone, from, to)).toEqual([]);
  });
  it("skips an hour from before the task was made", () => {
    // Made at 11:10 AM: the 11 AM reminder is not owed, noon is.
    const rows = hourlyReminders([task({ created_at: "2026-12-01T05:40:00Z" })], zone, from, to);
    expect(rows.map((r) => r.send_at)).toEqual(["2026-12-01T06:30:00.000Z"]);
  });
});
