"use client";
import { DateTime } from "luxon";
import type { PlannerCtx } from "./usePlanner";
import { fmtRange, fmtShortTime, isTaskOverdue, relativeDayLabel, weekFromToday } from "@/lib/time";
import { TaskChip, visibleAppointments } from "./WeekView";
import DayBar from "./DayBar";
import { MonthGrid } from "./DayPicker";
import { fallsOn } from "@/lib/occasions";

export default function WeekSidebar({
  ctx, day, setDay, onOpen, onOpenTask, dayView,
}: {
  dayView?: boolean; // beside Day or Hours: the day is already on the page, so only the calendar and activities show
  ctx: PlannerCtx;
  day: string;
  setDay: (d: string) => void;
  onOpen: (id: string) => void;
  onOpenTask: (id: string) => void;
}) {
  const { tz, typeById, tasks, types } = ctx;
  const d = DateTime.fromISO(day, { zone: tz });
  const ws = weekFromToday(day, tz);
  const we = ws.plus({ days: 7 });

  const dayStart = d.startOf("day");
  const dayEnd = dayStart.plus({ days: 1 });
  const appts = visibleAppointments(ctx)
    .filter((a) => a.status !== "cancelled" && DateTime.fromISO(a.starts_at) < dayEnd && DateTime.fromISO(a.ends_at) > dayStart)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const dayTasks = tasks.filter((t) => t.state === "pending" && (t.due_date === day || isTaskOverdue(t, tz)));

  return (
    <aside className="sidebar" aria-label="Overview">
      <section className="card">
        <div className="side-head">
          <h2>{d.toFormat("LLLL yyyy")}</h2>
          <div>
            <button className="icon-btn" aria-label="Previous month" onClick={() => setDay(d.minus({ months: 1 }).toISODate()!)}>‹</button>
            <button className="icon-btn" aria-label="Next month" onClick={() => setDay(d.plus({ months: 1 }).toISODate()!)}>›</button>
          </div>
        </div>
        {/* A dot under each date with a birthday or other occasion. */}
        <MonthGrid month={d} tz={tz} mark={(x) => `${(dayView ? +x === +d.startOf("day") : x >= ws && x < we) ? "is-week" : ""} ${ctx.occasions?.some((o) => fallsOn(o, x.toISODate()!)) ? "has-occasion" : ""}`} onPick={setDay} />
      </section>

      {!dayView && <section className="card">
        <div className="side-head">
          <h2>{relativeDayLabel(day, tz)}</h2>
          <span className="muted">{d.toFormat("ccc, d LLL")}</span>
        </div>
        {/* The chosen day at a glance, then each appointment by its start. */}
        <DayBar appts={appts} typeById={typeById} day={day} tz={tz} />
        {appts.length === 0 && <p className="empty">Nothing booked.</p>}
        {appts.map((a) => (
          <button key={a.id} className={`side-row act-${typeById.get(a.activity_type_id ?? "")?.color ?? "slate"}`} title={fmtRange(a.starts_at, a.ends_at, tz)} onClick={() => onOpen(a.id)}>
            <span className="side-time">{fmtShortTime(a.starts_at, tz)}</span>
            <span className="swatch" aria-hidden />
            <span className="grow side-what">{a.title}</span>
          </button>
        ))}
      </section>}

      {!dayView && dayTasks.length > 0 && (
        <section className="card">
          <div className="side-head"><h2>Tasks</h2><span className="bank-dots" role="img" aria-label={`${dayTasks.length} to do`}>{dayTasks.map((t) => <i key={t.id} className={isTaskOverdue(t, tz) ? "is-late" : ""} />)}</span></div>
          <div className="task-list-inline">
            {dayTasks.map((t) => <TaskChip key={t.id} task={t} tz={tz} onOpen={() => onOpenTask(t.id)} />)}
          </div>
        </section>
      )}

      <section className="card">
        <div className="side-head"><h2>Activities</h2></div>
        <div className="chips">
          {types.filter((t) => !t.archived_at).map((t) => (
            <span key={t.id} className={`side-type act-${t.color}`}><span className="swatch" aria-hidden />{t.name}</span>
          ))}
        </div>
      </section>
    </aside>
  );
}
