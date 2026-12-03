import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sendToUser } from "@/lib/push-server";
import { planBillReminders } from "@/lib/money-reminders";
import { planHourlyReminders } from "@/lib/hourly-reminders";
import { planOccasionReminders } from "@/lib/occasion-reminders";

export const dynamic = "force-dynamic";

/**
 * Called every minute by a scheduler (Supabase pg_cron, see supabase/cron.sql).
 * Reminders are claimed atomically in Postgres, so overlapping runs never
 * double-send; a reminder that crashes mid-send is retried after 5 minutes.
 *
 * In the first minutes of each hour it also writes the reminders for bills falling due today and tomorrow, and
 * for occasions (birthdays and the like) whose reminders fall today or tomorrow.
 * Those are then delivered like any other. Writing them twice changes nothing.
 * Every run also writes the hourly reminders of tasks due in the coming hour (lib/hourly-reminders.ts).
 */
async function run(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = supabaseAdmin();
  if (new Date().getUTCMinutes() < 5) {
    // A failure here (Money not set up in this database, say) must never hold up appointment and task reminders.
    await planBillReminders(admin).catch((e) => console.error("bill reminders not planned", e));
    // Birthdays and other occasions, the same way: today's and tomorrow's, written once an hour.
    await planOccasionReminders(admin).catch((e) => console.error("occasion reminders not planned", e));
  }
  // Every run writes the next hour of tasks' hourly reminders. Like bills, a failure must not hold up the rest.
  await planHourlyReminders(admin).catch((e) => console.error("hourly reminders not planned", e));
  const { data: due, error } = await admin.rpc("claim_due_reminders", { batch_size: 100 });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let sent = 0;
  for (const r of due ?? []) {
    try {
      const res = await sendToUser(admin, r.user_id, {
        title: r.title,
        body: r.body,
        tag: r.id,
        url: "/",
      });
      // Only mark sent if still 'sending' (it may have been cancelled meanwhile).
      await admin
        .from("reminders")
        .update({ status: res.delivered > 0 ? "sent" : "failed", sent_at: new Date().toISOString() })
        .eq("id", r.id)
        .eq("status", "sending");
      sent += res.delivered;
    } catch {
      // Leave as 'sending'; claim_due_reminders retries it later (max 3 attempts).
    }
  }
  return NextResponse.json({ claimed: due?.length ?? 0, delivered: sent });
}

export const GET = run;
export const POST = run;
