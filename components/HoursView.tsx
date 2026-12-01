"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DateTime } from "luxon";
import DayPicker from "./DayPicker";
import SlotMenu, { type Slot } from "./SlotMenu";
import type { PlannerCtx } from "./usePlanner";
import { fmtClock, fmtRange, fmtShortTime, isTaskOverdue, relativeDayLabel, todayISO } from "@/lib/time";
import { hourlyOf, hourlyTimes } from "@/lib/recurrence";
import { visibleAppointments } from "./WeekView";

const BELL = <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" /></svg>;
// Hours shown even when nothing is on; the night outside them folds away unless something is there.
const DAY_FROM = 6;
const DAY_TO = 22;
const pad = (n: number) => String(n).padStart(2, "0");

// One day, hour by hour: what is on in each hour, and when the hourly reminders fire.
// A rail runs down the hours; each reminder is a mark on it at its minute. An appointment is a card in the hour it
// starts and a bar in its colour through the hours it runs on.
export default function HoursView({
  ctx, day, setDay, onOpen, onOpenTask, onCreate, onCreateTask, toggle, whoOf, scopeBar,
}: {
  ctx: PlannerCtx;
  day: string;
  setDay: (d: string) => void;
  onOpen: (id: string) => void;
  onOpenTask: (id: string) => void;
  onCreate: (date: string, start: string, end: string) => void;
  onCreateTask: (date: string, time: string) => void;
  toggle: React.ReactNode;
  whoOf: (userId: string) => { color: string; letter: string; email: string } | undefined;
  scopeBar: React.ReactNode;
}) {
  const { tz, typeById, tasks } = ctx;
  const d = DateTime.fromISO(day, { zone: tz });
  const dayStart = d.startOf("day");
  const dayEnd = dayStart.plus({ days: 1 });
  const today = todayISO(tz);
  const now = DateTime.now().setZone(tz);
  const nowHour = day === today ? now.hour : -1;
  const [night, setNight] = useState(false); // the folded night hours are open
  const [slot, setSlot] = useState<Slot | null>(null);
  const closeSlot = useCallback(() => setSlot(null), []);

  const appts = visibleAppointments(ctx)
    .map((a) => ({ a, s: DateTime.fromISO(a.starts_at).setZone(tz), e: DateTime.fromISO(a.ends_at).setZone(tz) }))
    .filter(({ s, e }) => s < dayEnd && e > dayStart)
    .sort((x, y) => +x.s - +y.s);
  const dayTasks = tasks.filter((t) => t.due_date === day && t.state !== "dismissed");
  const anyTime = dayTasks.filter((t) => !t.due_time);
  const pings = tasks
    .filter((t) => t.due_date === day && t.state === "pending")
    .flatMap((t) => { const r = hourlyOf(t.hourly); return r ? hourlyTimes(r, day, tz).map((at) => ({ t, at })) : []; })
    .sort((x, y) => +x.at - +y.at);

  const hours = Array.from({ length: 24 }, (_, h) => {
    const from = dayStart.set({ hour: h });
    const to = h === 23 ? dayEnd : dayStart.set({ hour: h + 1 });
    return {
      h, from,
      starts: appts.filter(({ s }) => (h === 0 ? s < to : s >= from && s < to)),
      runs: appts.filter(({ s, e }) => s < to && e > from),
      due: dayTasks.filter((t) => t.due_time && Number(t.due_time.slice(0, 2)) === h),
      pings: pings.filter(({ at }) => at >= from && at < to),
    };
  });
  const busy = hours.filter((x) => x.runs.length || x.due.length || x.pings.length || x.h === nowHour).map((x) => x.h);
  const first = Math.min(DAY_FROM, ...busy);
  const last = Math.max(DAY_TO - 1, ...busy);
  const shown = night ? hours : hours.filter((x) => x.h >= first && x.h <= last);

  // Today opens at the hour it is now.
  const listRef = useRef<HTMLOListElement>(null);
  // On a tablet or computer the day fits the window: the list takes the height left under the heading and its hours
  // share it. A phone scrolls as usual.
  const [fitH, setFitH] = useState<number | null>(null);
  const hasAnyTime = anyTime.length > 0, hasScope = !!scopeBar;
  useLayoutEffect(() => {
    const fit = () => {
      const el = listRef.current, content = el?.closest(".content");
      if (!el || !content || !matchMedia("(min-width: 768px)").matches) return setFitH(null);
      const top = el.getBoundingClientRect().top + window.scrollY;
      const reserved = parseFloat(getComputedStyle(content).paddingBottom) + 6; // the content padding, plus a little air
      setFitH(Math.max(320, Math.floor(window.innerHeight - top - reserved)));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [hasAnyTime, hasScope]);
  useEffect(() => {
    if (day === today) listRef.current?.querySelector(".hour-row.is-now")?.scrollIntoView({ block: "nearest" });
  }, [day, today]);

  const clock = (h: number) => DateTime.fromObject({ hour: h }).toFormat("h a");
  const add = (e: React.MouseEvent, h: number) => {
    const r = e.currentTarget.getBoundingClientRect();
    setSlot({ iso: day, start: `${pad(h)}:00`, end: `${pad((h + 1) % 24)}:00`, x: e.clientX || r.left, y: e.clientY || r.bottom });
  };
  const fold = (where: "before" | "after") => {
    const [a, b] = where === "before" ? [0, first] : [last + 1, 24];
    if (night || a >= b) return null;
    return (
      <li className="hour-fold">
        <button type="button" onClick={() => setNight(true)}>
          {a === 0 ? "Midnight" : clock(a)} to {b === 24 ? "midnight" : clock(b)}, nothing on <span className="muted">Show</span>
        </button>
      </li>
    );
  };

  return (
    <div className="agenda hours">
      <div className="toolbar">
        <div className="toolbar-group">
          <button className="btn" onClick={() => setDay(d.minus({ days: 1 }).toISODate()!)} aria-label="Previous day">‹</button>
          <button className="btn" onClick={() => setDay(d.plus({ days: 1 }).toISODate()!)} aria-label="Next day">›</button>
        </div>
        <span className="toolbar-end">{toggle}</span>
      </div>
      {scopeBar}

      <h1 className="agenda-heading">
        <DayPicker day={day} tz={tz} onPick={setDay} className="heading-pick">
          {relativeDayLabel(day, tz)} <span className="muted">{d.toFormat(d.year === now.year ? "cccc, d LLLL" : "cccc, d LLLL yyyy")}</span><span className="heading-caret" aria-hidden>▾</span>
        </DayPicker>
      </h1>

      {anyTime.length > 0 && (
        <div className="hours-anytime">
          <span className="muted">Any time</span>
          {anyTime.map((t) => (
            <button key={t.id} className={`hours-task ${t.state !== "pending" ? "is-done" : ""} ${isTaskOverdue(t, tz) ? "is-overdue" : ""}`} onClick={() => onOpenTask(t.id)}>{t.title}</button>
          ))}
        </div>
      )}

      <ol className={`hours-list ${fitH ? "is-fit" : ""}`} style={fitH ? { height: fitH } : undefined} ref={listRef} aria-label="Hours">
        {fold("before")}
        {shown.map((x) => {
          const empty = !x.runs.length && !x.due.length && !x.pings.length;
          const past = day < today || (day === today && x.h < now.hour);
          return (
            <li key={x.h} className={`hour-row ${x.h === nowHour ? "is-now" : ""} ${past ? "is-past" : ""} ${empty ? "is-empty" : ""}`}>
              <span className="hour-mark">
                <time dateTime={x.from.toISO()!}>{clock(x.h)}</time>
                {/* The reminders, as marks on the rail at their minute. */}
                {x.pings.map(({ t, at }) => <i key={t.id + at.minute} className="hour-ping-mark" style={{ top: `calc(13px + ${at.minute / 60} * (100% - 18px))` }} aria-hidden />)}
              </span>
              <span className="hour-runs" aria-hidden>
                {x.runs.map(({ a }) => <i key={a.id} className={`act-${typeById.get(a.activity_type_id ?? "")?.color ?? "slate"} status-${a.status}`} />)}
              </span>
              <div className="hour-body">
                {x.h === nowHour && <div className="now-line" style={{ top: `${(now.minute / 60) * 100}%` }} aria-hidden />}
                {x.pings.length > 0 && (
                  <div className="hour-pings">
                    {x.pings.map(({ t, at }) => (
                      <button key={t.id + at.minute} className={`hour-ping ${+at < +now ? "is-sent" : ""}`} onClick={() => onOpenTask(t.id)} aria-label={`${t.title}: reminder at ${at.toFormat("h:mm a")}`}>
                        {BELL}<span className="hour-ping-time">{at.toFormat("h:mm")}</span>{t.title}
                      </button>
                    ))}
                  </div>
                )}
                {x.starts.map(({ a }) => {
                  const ty = typeById.get(a.activity_type_id ?? "");
                  const who = whoOf(a.user_id);
                  return (
                    <button key={a.id} className={`hour-appt act-${ty?.color ?? "slate"} status-${a.status}`} onClick={() => onOpen(a.id)} title={fmtRange(a.starts_at, a.ends_at, tz)}>
                      <span className="hour-appt-time">{fmtShortTime(a.starts_at, tz)} – {fmtShortTime(a.ends_at, tz)}</span>
                      <span className="hour-appt-title">{a.title}{a.status !== "confirmed" && <span className="tag">{a.status === "tentative" ? "Tentative" : "Cancelled"}</span>}</span>
                      {who && <span className={`who act-${who.color}`} title={who.email}>{who.letter}</span>}
                    </button>
                  );
                })}
                {x.due.map((t) => (
                  <button key={t.id} className={`hours-task ${t.state !== "pending" ? "is-done" : ""} ${isTaskOverdue(t, tz) ? "is-overdue" : ""}`} onClick={() => onOpenTask(t.id)}>
                    <span className="hour-ping-time">{fmtClock(t.due_time!)}</span>{t.title}
                  </button>
                ))}
                {empty && (
                  <button type="button" className="hour-free" aria-label={`Free ${clock(x.h)} to ${clock((x.h + 1) % 24)}. Add an appointment or task`} onClick={(e) => add(e, x.h)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {fold("after")}
      </ol>
      {slot && <SlotMenu slot={slot} onClose={closeSlot} onAppointment={() => { setSlot(null); onCreate(slot.iso, slot.start, slot.end); }} onTask={() => { setSlot(null); onCreateTask(slot.iso, slot.start); }} />}
    </div>
  );
}
