"use client";
import { useRef, useState } from "react";
import { DateTime } from "luxon";
import type { PlannerCtx } from "./usePlanner";
import type { Task } from "@/lib/types";
import { minutesBefore, remindersSaid, splitReminders, tidyReminders } from "@/lib/types";
import ReminderChips from "./ReminderChips";
import { isCurrent, seatsOf, type Circle } from "@/lib/circles";
import { fmtClock, hhmm, isTaskOverdue, localToDateTime, todayISO } from "@/lib/time";
import { describeHourly, describeRule, expandRule, hourlyOf, toRule, NO_REPEAT, type HourlyRule, type RepeatChoice } from "@/lib/recurrence";
import RepeatPicker from "./RepeatPicker";
import { ScheduleTimeline } from "./ScheduleTimeline";
import { Named, Setting, Step } from "./FormBits";

export default function TaskForm({ ctx, circles, circleId: startCircle, existing, date, time, onDone }: { ctx: PlannerCtx; circles: Circle[]; circleId?: string; existing?: Task; date?: string; time?: string; onDone: () => void }) {
  const { tz, supabase, refresh, toast } = ctx;
  const today = todayISO(tz);
  const tomorrow = DateTime.fromISO(today, { zone: tz }).plus({ days: 1 }).toISODate()!;

  const [title, setTitle] = useState(existing?.title ?? "");
  const [due, setDue] = useState(existing?.due_date ?? date ?? today);
  const [dueTime, setDueTime] = useState(existing ? hhmm(existing.due_time) : time ?? "");
  // A task with no time counts its reminders from this time on the due day.
  const NO_TIME = "09:00";
  // When the task due on `d` is due, as a moment: what its reminders are counted back from.
  const dueAt = (d: string, t = dueTime) => localToDateTime(d, t || NO_TIME, tz);
  // Minutes before it is due, one for each reminder; empty for none. The database holds the moments themselves.
  const [reminders, setReminders] = useState<number[]>(() => {
    if (!existing) return [];
    const ref = dueAt(existing.due_date, hhmm(existing.due_time)).toUTC().toISO()!;
    return tidyReminders([existing.notify_at, ...(existing.extra_notify_at ?? [])].map((n) => (n ? minutesBefore(ref, n) : null)));
  });
  // Every N hours on the due day, until done; null for none.
  const [hourly, setHourly] = useState<HourlyRule | null>(() => hourlyOf(existing?.hourly));
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [opened, setOpened] = useState<"repeat" | "reminder" | null>(null); // which When setting is open; one at a time
  // Shared with this circle, or "" for private. New ones start in the circle being viewed.
  const [circleId, setCircleId] = useState(existing ? existing.circle_id ?? "" : startCircle ?? "");
  // On a shared task: the member it is for, or "" for anyone in the circle.
  const [assignee, setAssignee] = useState(existing?.assignee_id ?? "");
  // Viewers, and people whose access has ended, cannot be given a task.
  const members = seatsOf(circles.find((c) => c.id === circleId) ?? { id: "", name: "", owner_id: "", circle_members: [] }).filter((m) => m.role !== "viewer" && isCurrent(m));
  const share = (id: string) => { setCircleId(id); setAssignee(""); };
  const [rep, setRep] = useState<RepeatChoice>(NO_REPEAT); // one task is made for each date
  // On a pending task from a repeat: change only this one, or this and the later ones still pending.
  const inRun = !!existing?.series_id && existing.state === "pending";
  const [scope, setScope] = useState<"one" | "series">("one");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef<string>(crypto.randomUUID());


  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (saving) return;
    if (!title.trim()) return setError("Give the task a title.");
    if (!due) return setError("Choose a due date.");
    // On a task from a repeat: "one" changes this task; "series" also reaches the later ones still pending.
    const run = !!existing?.series_id && scope === "series";
    const remake = run && !!rep.freq; // a new repeat was chosen: the run from here on is made again
    // A repeating task becomes one task per date. The times do not matter here: only the dates are used.
    const dates = (!existing || remake) && rep.freq ? expandRule(toRule(rep, due, "00:00", "00:01", tz)).map((o) => o.date) : [due];
    if (!dates.length) return setError("No date matches that repeat before it ends.");
    if (hourly && !hourlyOf(hourly)) return setError("The hourly reminder ends before it starts. Choose a later end time.");
    // The reminders of the task due on `d`. One whose time has already passed is left out.
    const remindersFor = (d: string) => {
      const at = reminders.map((m) => dueAt(d).minus({ minutes: m }));
      const { first, rest } = splitReminders(tidyReminders(at.filter((n) => n.isValid && n > DateTime.now().minus({ minutes: 1 })).map((n) => n.toUTC().toISO())));
      return { notify_at: first, ...(ctx.manyReminders ? { extra_notify_at: rest } : {}) };
    };
    setSaving(true);
    setError(null);
    // What every task of a run has in common. circle_id is sent only when the database has the sharing columns.
    const shared = { title: title.trim(), due_time: dueTime || null, notes: notes.trim() || null, ...(ctx.sharing ? { circle_id: circleId || null } : {}), ...(ctx.people ? { assignee_id: circleId ? assignee || null : null } : {}), ...(ctx.hourly ? { hourly } : {}) };
    const row = { ...shared, due_date: due, ...remindersFor(due) };
    // One row per date.
    const rows = dates.map((d) => ({ ...shared, due_date: d, ...remindersFor(d), client_request_id: crypto.randomUUID() }));
    let error;
    let done = "Task saved";
    if (remake) {
      // The new run is saved before the old one is removed, so a failure in between leaves too many tasks, never too few.
      const old = await supabase.from("tasks").select("id").eq("series_id", existing!.series_id).eq("state", "pending").gte("due_date", existing!.due_date);
      error = old.error;
      if (!error) ({ error } = await supabase.from("tasks").insert(rows.map((r) => ({ ...r, series_id: existing!.series_id }))));
      if (!error) ({ error } = await supabase.from("tasks").delete().in("id", (old.data ?? []).map((t: { id: string }) => t.id)));
      done = `Replaced with ${rows.length} task${rows.length > 1 ? "s" : ""}`;
    } else if (existing) {
      ({ error } = await supabase.from("tasks").update(row).eq("id", existing.id));
      done = "Task updated";
      if (!error && run) {
        // The later ones keep their own dates and notifications.
        const later = await supabase.from("tasks").update(shared).eq("series_id", existing.series_id).eq("state", "pending").gt("due_date", existing.due_date).select("id");
        error = later.error;
        done = `Updated this and ${later.data?.length ?? 0} following`;
      }
    } else if (!rep.freq) ({ error } = await supabase.from("tasks").insert({ ...row, client_request_id: requestId.current }));
    else {
      const series = crypto.randomUUID(); // one id for the whole run
      ({ error } = await supabase.from("tasks").insert(rows.map((r) => ({ ...r, series_id: series }))));
      // Without 0014_series_edit.sql there is no series_id column: save them as separate tasks.
      if (error && (error.code === "42703" || error.code === "PGRST204")) ({ error } = await supabase.from("tasks").insert(rows));
      done = `Saved ${rows.length} tasks`;
    }
    setSaving(false);
    if (error && error.code !== "23505") return setError(`Couldn’t save: ${error.message}. Try again.`);
    await refresh();
    toast("ok", done);
    onDone();
  }

  async function setState(state: Task["state"]) {
    if (!existing || saving) return;
    setSaving(true);
    const { error } = await supabase
      .from("tasks")
      .update({ state, completed_at: state === "completed" ? new Date().toISOString() : null })
      .eq("id", existing.id);
    setSaving(false);
    if (error) return setError(`Couldn’t update: ${error.message}`);
    await refresh();
    toast("ok", state === "completed" ? "Marked done" : state === "dismissed" ? "Task dismissed" : "Task reopened");
    onDone();
  }

  // A repeating task: dismiss this one and every later one still pending, in one go.
  async function dismissFollowing() {
    if (!existing?.series_id || saving) return;
    setSaving(true);
    const { error } = await supabase.from("tasks").update({ state: "dismissed", completed_at: null }).eq("series_id", existing.series_id).eq("state", "pending").gte("due_date", existing.due_date);
    setSaving(false);
    if (error) return setError(`Couldn’t update: ${error.message}`);
    await refresh();
    toast("ok", "Dismissed this task and the following ones");
    onDone();
  }

  // Delete for good: this task, this and the later ones of its repeat, or the whole repeat. Done ones too.
  const [confirmDelete, setConfirmDelete] = useState(false);
  async function remove(which: "one" | "following" | "all") {
    if (!existing || saving) return;
    setSaving(true);
    let q = supabase.from("tasks").delete();
    q = which === "one" || !existing.series_id ? q.eq("id", existing.id)
      : which === "following" ? q.eq("series_id", existing.series_id).gte("due_date", existing.due_date)
      : q.eq("series_id", existing.series_id);
    const { data, error } = await q.select("id");
    setSaving(false);
    if (error) return setError(`Couldn’t delete: ${error.message}`);
    await refresh();
    const n = data?.length ?? 0;
    toast("ok", n === 1 ? "Task deleted" : `${n} tasks deleted`);
    onDone();
  }

  const overdue = existing ? isTaskOverdue(existing, tz) : false;

  return (
    <form className="form" onSubmit={save} noValidate>
      {/* Every date the task is due on, laid out along time as the repeat is chosen. */}
      <ScheduleTimeline kind="task" name={title} placeholder="New task" today={today}
        summary={rep.freq ? describeRule(toRule(rep, due, "00:00", "00:01", tz)) : hourly ? `${DateTime.fromISO(due).toFormat("cccc d LLLL")}, reminded ${describeHourly(hourly).replace(/^E/, "e")}` : DateTime.fromISO(due).toFormat("cccc d LLLL")}
        when={dueTime ? fmtClock(dueTime) : ""}
        dates={rep.freq ? expandRule(toRule(rep, due, "00:00", "00:01", tz)).map((o) => o.date) : [due]} />
      {existing && (
        <p className={`status-badge ${overdue ? "is-overdue" : ""}`}>
          {existing.state === "completed" ? "✓ Completed" : existing.state === "dismissed" ? "Dismissed" : overdue ? "! Overdue" : "Pending"}
        </p>
      )}
      {inRun && (
        <fieldset className="field">
          <legend><Named icon="repeat">Apply changes to</Named></legend>
          <div className="segmented">
            <button type="button" className={scope === "one" ? "is-active" : ""} aria-pressed={scope === "one"} onClick={() => setScope("one")}>This task</button>
            <button type="button" className={scope === "series" ? "is-active" : ""} aria-pressed={scope === "series"} onClick={() => setScope("series")}>This and following</button>
          </div>
        </fieldset>
      )}
      {/* The same stops as an appointment: what, when, who, and the rest. Each mark fills once its stop is answered. */}
      <div className="steps act-slate">
        <Step icon="check" name="What" set={!!title.trim()}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Call Rahul" aria-label="Task" autoFocus={!existing} />
        </Step>

        {/* When it is due: the day, and a time if it has one, kept together. */}
        <Step icon="clock" name="When" set={!!due}>
          <div className="chips">
            <button type="button" className={`chip ${due === today ? "is-selected" : ""}`} aria-pressed={due === today} onClick={() => setDue(today)}>Today</button>
            <button type="button" className={`chip ${due === tomorrow ? "is-selected" : ""}`} aria-pressed={due === tomorrow} onClick={() => setDue(tomorrow)}>Tomorrow</button>
            <input type="date" aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} className="input-inline" />
          </div>
          <div className="row">
            <input type="time" aria-label="Due time, optional" className="input-inline" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
            {dueTime ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDueTime("")}>No time</button> : <span className="muted">Any time</span>}
          </div>
          {/* How often it comes back and when to be told, set apart from the date and time above. */}
          <div className="when-more">
            {(!existing || ctx.hourly || (inRun && scope === "series")) && (
              <Setting icon="repeat" name="Repeat" value={rep.freq ? describeRule(toRule(rep, due, "00:00", "00:01", tz)) : hourly ? describeHourly(hourly) : inRun && scope === "series" ? "Keep dates" : "Never"}
                set={!!rep.freq || !!hourly} open={opened === "repeat"} onToggle={() => setOpened(opened === "repeat" ? null : "repeat")}>
                {!existing && <RepeatPicker value={rep} onChange={setRep} date={due} startTime="00:00" endTime="00:01" tz={tz} noun="task" hourly={ctx.hourly ? hourly : undefined} onHourly={ctx.hourly ? setHourly : undefined} />}
                {/* One task of its own, or of a run: only the hourly reminder can change here, as its dates stay put. */}
                {existing && !(inRun && scope === "series") && <RepeatPicker value={rep} onChange={setRep} date={due} startTime="00:00" endTime="00:01" tz={tz} noun="task" hourlyOnly hourly={ctx.hourly ? hourly : undefined} onHourly={ctx.hourly ? setHourly : undefined} />}
                {inRun && scope === "series" && (
                  <RepeatPicker
                    value={rep} onChange={setRep} date={due} startTime="00:00" endTime="00:01" tz={tz} noun="task" neverLabel="Keep dates" hourly={ctx.hourly ? hourly : undefined} onHourly={ctx.hourly ? setHourly : undefined}
                    note={<span className="hint">{rep.freq
                      ? "Saving replaces this task and the later pending ones with this new run. Done and dismissed ones stay."
                      : "The title, time, sharing and notes also go to the later tasks still pending. Their dates and notifications stay as they are."}</span>}
                  />
                )}
              </Setting>
            )}
            <Setting icon="bell" name="Reminder" value={remindersSaid(reminders, "When due")} set={reminders.length > 0} open={opened === "reminder"} onToggle={() => setOpened(opened === "reminder" ? null : "reminder")}>
              <fieldset className="field">
                <legend>Reminder</legend>
                <ReminderChips value={reminders} onChange={setReminders} many={ctx.manyReminders} zero="When due" />
                {reminders.length > 0 && !dueTime && <p className="hint">Counted from 9 AM, as it has no time.</p>}
              </fieldset>
            </Setting>
          </div>
        </Step>

        {ctx.sharing && circles.length > 0 && (
          <Step icon="people" name="Who" set={!!circleId}>
            <div className="chips chips-xs" role="group" aria-label="Share with">
              <button type="button" className={`chip ${!circleId ? "is-selected" : ""}`} aria-pressed={!circleId} onClick={() => share("")}>Just me</button>
              {circles.map((c) => (
                <button type="button" key={c.id} className={`chip ${circleId === c.id ? "is-selected" : ""}`} aria-pressed={circleId === c.id} onClick={() => share(c.id)}>{c.name}</button>
              ))}
            </div>
            {ctx.people && circleId && members.length > 1 && (
              <div className="chips chips-xs" role="group" aria-label="Who does it">
                <button type="button" className={`chip ${!assignee ? "is-selected" : ""}`} aria-pressed={!assignee} onClick={() => setAssignee("")}>Anyone</button>
                {members.map((m) => (
                  <button type="button" key={m.user_id} className={`chip ${assignee === m.user_id ? "is-selected" : ""}`} aria-pressed={assignee === m.user_id} title={m.email} onClick={() => setAssignee(m.user_id)}>
                    <span className={`who act-${m.color}`} aria-hidden>{m.letter}</span> {m.user_id === ctx.userId ? "Me" : m.email.split("@")[0]}
                  </button>
                ))}
              </div>
            )}
          </Step>
        )}

        <Step icon="note" name="Notes" set={!!notes.trim()}>
          <textarea rows={2} aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Step>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : existing ? "Save changes" : "Save"}</button>
        {existing && existing.state === "pending" && (
          <>
            <button type="button" className="btn" disabled={saving} onClick={() => setState("completed")}>✓ Mark done</button>
            {/* Dismiss follows the choice above, like Save: this task, or this and the later ones. */}
            {inRun && scope === "series"
              ? <button type="button" className="btn btn-ghost" disabled={saving} onClick={dismissFollowing}>Dismiss this and following</button>
              : <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setState("dismissed")}>Dismiss</button>}
          </>
        )}
        {existing && existing.state !== "pending" && (
          <button type="button" className="btn" disabled={saving} onClick={() => setState("pending")}>Reopen</button>
        )}
        {existing && existing.user_id === ctx.userId && (!confirmDelete ? (
          <button type="button" className="btn btn-ghost btn-danger" onClick={() => setConfirmDelete(true)}>Delete</button>
        ) : (
          <div className="confirm-box">
            <p>Delete {existing.series_id ? "which tasks" : "this task"}? This can’t be undone, and their reminders stop.</p>
            <div className="row">
              <button type="button" className="btn btn-danger" disabled={saving} onClick={() => remove("one")}>{existing.series_id ? "Only this one" : "Yes, delete it"}</button>
              {existing.series_id && <button type="button" className="btn btn-danger" disabled={saving} onClick={() => remove("following")}>This and following</button>}
              {existing.series_id && <button type="button" className="btn btn-danger" disabled={saving} onClick={() => remove("all")}>All in the repeat</button>}
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>Keep</button>
            </div>
          </div>
        ))}
      </div>
    </form>
  );
}
