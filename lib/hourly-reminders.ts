import { DateTime } from "luxon";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeHourly, hourlyOf, hourlyTimes } from "./recurrence";

export interface HourlyTask {
  id: string;
  user_id: string;
  title: string;
  due_date: string;
  state: string;
  hourly: unknown;
  created_at: string;
}

export interface HourlyReminder {
  user_id: string;
  task_id: string;
  send_at: string;
  title: string;
  body: string;
  hourly: true;
}

/** How far back a missed hour is still sent (a late or skipped run), and how far ahead hours are written. */
export const HOURLY_GRACE_MIN = 5;
export const HOURLY_AHEAD_MIN = 65;

/**
 * The hourly reminders of pending tasks that fall between `from` and `to`, each counted in its owner's time zone
 * on the task's due day. An hour from before the task was made is not owed.
 */
export function hourlyReminders(tasks: HourlyTask[], zoneOf: (userId: string) => string, from: DateTime, to: DateTime): HourlyReminder[] {
  return tasks.flatMap((t) => {
    const rule = hourlyOf(t.hourly);
    if (!rule || t.state !== "pending") return [];
    const made = DateTime.fromISO(t.created_at);
    return hourlyTimes(rule, t.due_date, zoneOf(t.user_id))
      .filter((at) => at >= from && at <= to && !(at < made))
      .map((at) => ({ user_id: t.user_id, task_id: t.id, send_at: at.toUTC().toISO()!, title: t.title, body: `${describeHourly(rule)}. Mark it done to stop these.`, hourly: true as const }));
  });
}

/**
 * Writes the hourly reminders owed in the next hour that are not written yet; the sender then delivers them like
 * any other. Editing a task cancels its waiting ones (the tasks_reminder trigger) and the next run writes them again.
 * Returns 0 without complaint until 0028_hourly_reminders.sql has been run.
 */
export async function planHourlyReminders(admin: SupabaseClient, now = DateTime.now()) {
  const from = now.minus({ minutes: HOURLY_GRACE_MIN });
  const to = now.plus({ minutes: HOURLY_AHEAD_MIN });
  // A due date is a local day: a day either side of UTC's covers every time zone.
  const tasks = await admin
    .from("tasks").select("id, user_id, title, due_date, state, hourly, created_at")
    .eq("state", "pending").not("hourly", "is", null)
    .gte("due_date", now.toUTC().minus({ days: 1 }).toISODate()!).lte("due_date", now.toUTC().plus({ days: 1 }).toISODate()!);
  if (tasks.error) {
    if (tasks.error.code === "42703") return 0; // no hourly column yet
    throw new Error(tasks.error.message);
  }
  if (!tasks.data?.length) return 0;
  const owners = [...new Set(tasks.data.map((t) => t.user_id))];
  const profiles = await admin.from("profiles").select("user_id, time_zone").in("user_id", owners);
  if (profiles.error) throw new Error(profiles.error.message);
  const zones = new Map(profiles.data.map((p) => [p.user_id, p.time_zone || "UTC"]));
  const rows = hourlyReminders(tasks.data as HourlyTask[], (u) => zones.get(u) ?? "UTC", from, to);
  if (!rows.length) return 0;

  // Sent or waiting already: leave it. A cancelled one is written again, as the task was edited since.
  const have = await admin
    .from("reminders").select("task_id, send_at")
    .eq("hourly", true).neq("status", "cancelled").in("task_id", [...new Set(rows.map((r) => r.task_id))]).gte("send_at", from.toUTC().toISO()!);
  if (have.error) throw new Error(have.error.message);
  const key = (r: { task_id: string; send_at: string }) => `${r.task_id}@${Date.parse(r.send_at)}`;
  const known = new Set(have.data.map(key));
  const missing = rows.filter((r) => !known.has(key(r)));
  if (!missing.length) return 0;
  const { error } = await admin.from("reminders").insert(missing);
  // 23505: an overlapping run wrote them first (reminders_task_hourly). Anything still missing is written next minute.
  if (error && error.code !== "23505") throw new Error(error.message);
  return missing.length;
}
