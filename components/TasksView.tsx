"use client";
import { useState } from "react";
import { DateTime } from "luxon";
import type { PlannerCtx } from "./usePlanner";
import type { Task } from "@/lib/types";
import { fmtClock, isTaskOverdue, todayISO } from "@/lib/time";
import { daysBetween } from "@/lib/occasions";
import DateRow from "./DateRow";

export default function TasksView({ ctx, onOpen, onNew }: { ctx: PlannerCtx; onOpen: (id: string) => void; onNew: () => void }) {
  const { tasks, tz } = ctx;
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const overdue = tasks.filter((t) => isTaskOverdue(t, tz));
  const pending = tasks.filter((t) => t.state === "pending" && !isTaskOverdue(t, tz));
  const done = tasks.filter((t) => t.state !== "pending").sort((a, b) => b.due_date.localeCompare(a.due_date));

  async function complete(t: Task) {
    if (busy) return;
    setBusy(t.id);
    await ctx.completeTask(t);
    setBusy(null);
  }

  const today = todayISO(tz);
  const Row = ({ t }: { t: Task }) => {
    const od = isTaskOverdue(t, tz);
    const bell = t.notify_at && t.state === "pending" ? DateTime.fromISO(t.notify_at).setZone(tz) : null;
    const late = daysBetween(t.due_date, today);
    return (
      <li className="date-item">
        {t.state === "pending" ? (
          <button className="task-check" aria-label={`Mark “${t.title}” done`} disabled={busy === t.id} onClick={() => complete(t)} />
        ) : (
          <span className="task-check is-checked" aria-hidden>{t.state === "completed" ? "✓" : "–"}</span>
        )}
        {/* The due date as a date block: red once it has passed, faded once done. */}
        <DateRow date={t.due_date} today={today} late={od} faded={t.state !== "pending"} onClick={() => onOpen(t.id)} title={t.title}
          detail={[DateTime.fromISO(t.due_date).toFormat("cccc"), t.due_time ? fmtClock(t.due_time) : "Any time", bell && `Reminder ${bell.toFormat("ccc h:mm a")}`].filter(Boolean).join(" · ")}
          when={t.state === "completed" ? "Done" : t.state === "dismissed" ? "Dismissed" : od && late > 0 ? `${late} day${late > 1 ? "s" : ""} late` : od ? "Late" : undefined} />
      </li>
    );
  };
  // A dot a task: red while overdue.
  const dots = (list: Task[], cls: string) => <span className="bank-dots" role="img" aria-label={`${list.length} ${list.length === 1 ? "task" : "tasks"}`}>{list.slice(0, 24).map((t) => <i key={t.id} className={cls} />)}</span>;

  return (
    <div className="page">
      <div className="page-head">
        <h1>Tasks</h1>
        <button className="btn btn-primary" onClick={onNew}>New task</button>
      </div>

      {overdue.length > 0 && (
        <section className="date-section">
          <h2>Overdue {dots(overdue, "is-late")}</h2>
          <ul className="date-list">{overdue.map((t) => <Row key={t.id} t={t} />)}</ul>
        </section>
      )}

      <section className="date-section">
        <h2>To do {dots(pending, "")}</h2>
        {pending.length === 0 ? <div className="card empty"><p>Nothing waiting.</p></div> : <ul className="date-list">{pending.map((t) => <Row key={t.id} t={t} />)}</ul>}
      </section>

      {done.length > 0 && (
        <section className="date-section">
          <button className="disclosure page-head line-head" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            <span className="line-title">Done</span>{dots(done, "is-paid")}<span aria-hidden>{showDone ? "▾" : "▸"}</span>
          </button>
          {showDone && <ul className="date-list">{done.map((t) => <Row key={t.id} t={t} />)}</ul>}
        </section>
      )}
    </div>
  );
}
