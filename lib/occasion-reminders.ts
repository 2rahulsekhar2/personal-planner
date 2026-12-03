import { DateTime } from "luxon";
import type { SupabaseClient } from "@supabase/supabase-js";
import { occasionReminders, type Occasion } from "./occasions";

/**
 * Writes the occasion reminders owed today and tomorrow that are not yet written. Safe to run again and again: a
 * reminder already there is left as it is. Throws when the database is behind (0029 not run).
 */
export async function planOccasionReminders(admin: SupabaseClient, now = DateTime.now()) {
  const need = async <T>(q: PromiseLike<{ data: T | null; error: { message: string } | null }>) => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data as T;
  };
  // shortcut: reads every occasion on each run, fine for a few families; filter by month and day in SQL if this grows
  const [occasions, members, profiles] = await Promise.all([
    need(admin.from("occasions").select("id, user_id, circle_id, name, kind, month, day, year, remind_days, notes, updated_at")),
    need(admin.from("circle_members").select("circle_id, user_id, expires_at")),
    need(admin.from("profiles").select("user_id, time_zone")),
  ]);
  type Member = { circle_id: string; user_id: string; expires_at: string | null };
  const current = (members as Member[]).filter((m) => !m.expires_at || Date.parse(m.expires_at) > now.toMillis());
  const zones = new Map((profiles as { user_id: string; time_zone: string | null }[]).map((p) => [p.user_id, p.time_zone || "UTC"]));
  const rows = occasionReminders({
    occasions: occasions as Occasion[], now,
    // Shared: everyone in the circle now, viewers too, as a birthday is worth knowing either way. Otherwise the owner.
    recipients: (o) => (o.circle_id ? [...new Set([o.user_id, ...current.filter((m) => m.circle_id === o.circle_id).map((m) => m.user_id)])] : [o.user_id]),
    zoneOf: (u) => zones.get(u) ?? "UTC",
  });
  if (rows.length) await need(admin.from("reminders").upsert(rows, { onConflict: "user_id,money_ref", ignoreDuplicates: true }));
  return rows.length;
}
