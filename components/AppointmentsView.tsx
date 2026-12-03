"use client";
import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { APPT_FIELDS, type PlannerCtx } from "./usePlanner";
import type { Appointment } from "@/lib/types";
import { fmtRange, todayISO } from "@/lib/time";
import DateRow from "./DateRow";

const AHEAD_DAYS = 90;

/** Every appointment of mine in the next three months, soonest first, in the same rows as Occasions. */
export default function AppointmentsView({ ctx, onOpen, onNew }: { ctx: PlannerCtx; onOpen: (a: Appointment) => void; onNew: () => void }) {
  const { supabase, tz, typeById, placeById, userId } = ctx;
  const today = todayISO(tz);
  const [list, setList] = useState<Appointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The calendar holds only the weeks around the one in view, so this page reads its own stretch. It reads again
  // whenever the calendar does (a save anywhere), so it never shows a stale list.
  useEffect(() => {
    let live = true;
    (async () => {
      const from = DateTime.fromISO(today, { zone: tz }).startOf("day");
      const query = (fields: string) => supabase.from("appointments").select(fields)
        .gte("ends_at", from.toUTC().toISO()!).lt("starts_at", from.plus({ days: AHEAD_DAYS }).toUTC().toISO()!).order("starts_at").limit(300);
      let res = await query(`${APPT_FIELDS}, custom_activity, custom_place, circle_id, participants:appointment_participants(user_id)`);
      if (res.error) res = await query(APPT_FIELDS); // before the sharing migrations
      if (!live) return;
      if (res.error) return setError(res.error.message);
      setList((res.data ?? []) as unknown as Appointment[]);
    })();
    return () => { live = false; };
  }, [supabase, tz, today, ctx.appointments]);

  const mine = (list ?? []).filter((a) => a.status !== "cancelled" && (a.user_id === userId || a.participants?.some((p) => p.user_id === userId)));

  return (
    <div className="page">
      <div className="page-head">
        <h1>Appointments</h1>
        <button className="btn btn-primary" onClick={onNew}>New appointment</button>
      </div>
      {error && <div className="alert alert-error" role="alert">Couldn’t load appointments: {error}</div>}
      {list && mine.length === 0 && (
        <div className="card empty">
          <p>Nothing booked in the next three months.</p>
          <button className="btn" onClick={onNew}>Book something</button>
        </div>
      )}
      {mine.length > 0 && (
        <ul className="date-list">
          {mine.map((a) => {
            const start = DateTime.fromISO(a.starts_at).setZone(tz);
            const place = placeById.get(a.place_id ?? "")?.name ?? a.custom_place;
            return (
              <li key={a.id}>
                <DateRow date={start.toISODate()!} today={today} tone={`act-${typeById.get(a.activity_type_id ?? "")?.color ?? "slate"}`} tentative={a.status === "tentative"}
                  onClick={() => onOpen(a)} title={a.title}
                  detail={[start.toFormat("cccc"), fmtRange(a.starts_at, a.ends_at, tz), place, a.status === "tentative" && "Tentative"].filter(Boolean).join(" · ")} />
              </li>
            );
          })}
        </ul>
      )}
      {mine.length > 0 && <p className="hint">Showing the next three months.</p>}
    </div>
  );
}
