"use client";
import { useState } from "react";
import { DateTime } from "luxon";
import type { PlannerCtx } from "./usePlanner";
import type { Circle } from "@/lib/circles";
import { todayISO } from "@/lib/time";
import { dateIn, KINDS, nextDate, REMIND_CHOICES, remindLabel, whatItIs, whenFrom, type Occasion, type OccasionKind } from "@/lib/occasions";
import { Setting, Step } from "./FormBits";
import { ScheduleTimeline } from "./ScheduleTimeline";

const MONTHS = Array.from({ length: 12 }, (_, i) => DateTime.fromObject({ year: 2000, month: i + 1 }).toFormat("LLLL"));
const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** A birthday, an anniversary or any day that comes back every year: who, the day, and when to be told. */
export default function OccasionForm({ ctx, circles, existing, onDone }: { ctx: PlannerCtx; circles: Circle[]; existing?: Occasion; onDone: () => void }) {
  const { supabase, refresh, toast, tz } = ctx;
  const today = todayISO(tz);
  const [name, setName] = useState(existing?.name ?? "");
  const [kind, setKind] = useState<OccasionKind>(existing?.kind ?? "birthday");
  const [month, setMonth] = useState(existing?.month ?? Number(today.slice(5, 7)));
  const [day, setDay] = useState(existing?.day ?? Number(today.slice(8, 10)));
  const [year, setYear] = useState(existing?.year ? String(existing.year) : "");
  const [remind, setRemind] = useState<number[]>(existing?.remind_days ?? [0, 1]);
  const [circleId, setCircleId] = useState(existing?.circle_id ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [opened, setOpened] = useState<"remind" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const y = year.trim() ? Number(year) : null;
  const yearOk = y === null || (Number.isInteger(y) && y >= 1900 && y <= Number(today.slice(0, 4)));
  const safeDay = Math.min(day, DAYS_IN[month - 1]);
  const next = nextDate({ month, day: safeDay }, today);
  const marks = yearOk ? whatItIs({ kind, year: y }, Number(next.slice(0, 4))) : "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) return setError(kind === "other" ? "Name the day." : "Whose day is it? Add a name.");
    if (!yearOk) return setError(`The year must be between 1900 and ${today.slice(0, 4)}, or left empty.`);
    setSaving(true);
    const row = { name: name.trim(), kind, month, day: safeDay, year: y, remind_days: [...remind].sort((a, b) => a - b), notes: notes.trim() || null, ...(ctx.sharing ? { circle_id: circleId || null } : {}) };
    const { error } = existing ? await supabase.from("occasions").update(row).eq("id", existing.id) : await supabase.from("occasions").insert(row);
    setSaving(false);
    if (error) return setError(`Couldn’t save: ${error.message}`);
    await refresh();
    toast("ok", existing ? `${row.name} updated` : `${row.name} added`);
    onDone();
  }

  async function remove() {
    if (!existing || !window.confirm(`Delete ${existing.name}? Its reminders stop too.`)) return;
    setSaving(true);
    const { error } = await supabase.from("occasions").delete().eq("id", existing.id);
    setSaving(false);
    if (error) return setError(`Couldn’t delete: ${error.message}`);
    await refresh();
    toast("ok", `${existing.name} deleted`);
    onDone();
  }

  return (
    <form className="form" onSubmit={save} noValidate>
      {/* The next ten years of it on a line, each with the age or years it marks. It never ends. */}
      <ScheduleTimeline kind="occasion" name={name} placeholder={kind === "other" ? "New occasion" : `New ${kind}`} today={today} tone={`is-${kind}`} endless
        summary={`Every year on ${DateTime.fromObject({ year: 2000, month, day: safeDay }).toFormat("d LLLL")}`} when=""
        dates={Array.from({ length: 10 }, (_, i) => dateIn({ month, day: safeDay }, Number(next.slice(0, 4)) + i))}
        rowLabel={(date) => (yearOk ? whatItIs({ kind, year: y }, Number(date.slice(0, 4))) : "")} />
      {/* The day as it will next come round, filling in as it is typed. */}
      <div className={`occasion-preview is-${kind}`} aria-live="polite">
        <span className="occasion-icon" aria-hidden>{KINDS.find((k) => k.kind === kind)!.icon}</span>
        <div>
          <strong className={name.trim() ? "" : "is-empty"}>{name.trim() || (kind === "other" ? "Name the day" : "Whose day?")}</strong>
          <span>{DateTime.fromISO(next).toFormat("cccc d LLLL yyyy")}{marks && ` · ${marks}`}</span>
        </div>
        <em>{whenFrom(today, next)}</em>
      </div>

      <div className="steps act-slate">
        <Step icon="gift" name="What" set={!!name.trim()}>
          <div className="chips chips-xs" role="group" aria-label="Kind" style={{ marginTop: 0 }}>
            {KINDS.map((k) => (
              <button type="button" key={k.kind} className={`chip ${kind === k.kind ? "is-selected" : ""}`} aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)}><span className="occasion-emoji" aria-hidden>{k.icon}</span>{k.label}</button>
            ))}
          </div>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "anniversary" ? "Ravi and Meena" : kind === "other" ? "Diwali" : "Amma"} aria-label="Name" autoFocus={!existing} maxLength={120} />
        </Step>

        <Step icon="clock" name="When" set>
          <div className="occasion-date">
            <select aria-label="Day" value={safeDay} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: DAYS_IN[month - 1] }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </select>
            <select aria-label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
            <input inputMode="numeric" aria-label="Year, if known" placeholder="Year" value={year} maxLength={4} onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))} />
          </div>
          <p className="hint">{kind === "birthday" ? "The year of birth shows the age." : kind === "other" ? "The year is optional." : "The year shows how many years it has been."}{month === 2 && safeDay === 29 ? " In years without 29 February it falls on the 28th." : ""}</p>
          <div className="when-more">
            <Setting icon="bell" name="Remind me" value={remind.length ? [...remind].sort((a, b) => a - b).map(remindLabel).join(", ") : "Never"} set={remind.length > 0} open={opened === "remind"} onToggle={() => setOpened(opened ? null : "remind")}>
              <div className="chips chips-xs" role="group" aria-label="Remind me">
                {REMIND_CHOICES.map((d) => (
                  <button type="button" key={d} className={`chip ${remind.includes(d) ? "is-selected" : ""}`} aria-pressed={remind.includes(d)}
                    onClick={() => setRemind(remind.includes(d) ? remind.filter((x) => x !== d) : remind.length < 5 ? [...remind, d] : remind)}>{remindLabel(d)}</button>
                ))}
              </div>
              <p className="hint">At 9 in the morning, up to five times.</p>
            </Setting>
          </div>
        </Step>

        {ctx.sharing && circles.length > 0 && (
          <Step icon="people" name="Who sees it" set={!!circleId}>
            <div className="chips chips-xs" role="group" aria-label="Share with">
              <button type="button" className={`chip ${!circleId ? "is-selected" : ""}`} aria-pressed={!circleId} onClick={() => setCircleId("")}>Just me</button>
              {circles.map((c) => (
                <button type="button" key={c.id} className={`chip ${circleId === c.id ? "is-selected" : ""}`} aria-pressed={circleId === c.id} onClick={() => setCircleId(c.id)}>{c.name}</button>
              ))}
            </div>
            {circleId && <p className="hint">Everyone in {circles.find((c) => c.id === circleId)?.name} sees it and is reminded.</p>}
          </Step>
        )}

        <Step icon="note" name="Notes" set={!!notes.trim()}>
          <textarea rows={2} aria-label="Notes" placeholder="Gift ideas, what they like" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Step>
      </div>

      {error && <div className="alert alert-error" role="alert">{error}</div>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : existing ? "Save changes" : "Save"}</button>
        {existing && <button type="button" className="btn btn-ghost btn-danger" disabled={saving} onClick={remove}>Delete</button>}
      </div>
    </form>
  );
}
