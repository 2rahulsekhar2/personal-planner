"use client";
import { describeHourly, hourlyTimes, HOURLY_ALL_DAY, MAX_HOURLY_EVERY, NEW_HOURLY, type HourlyRule } from "@/lib/recurrence";
import { useLayoutEffect, useState } from "react";
import { useReveal } from "./useReveal";
import { notchOf } from "./ReminderPicker";

// A task's reminder every hour, or every few hours, on the day it is due. Null is off.
// Read back as a sentence with the times it comes to, so "every 2 hours from 9:30" shows what it means.
export default function HourlyPicker({ value, onChange, date, tz }: { value: HourlyRule | null; onChange: (r: HourlyRule | null) => void; date: string; tz: string }) {
  const ref = useReveal<HTMLDivElement>(!!value);
  const allDay = !!value && value.from === HOURLY_ALL_DAY.from && value.to === HOURLY_ALL_DAY.to;
  const times = value ? hourlyTimes(value, date, tz) : [];
  const [notch, setNotch] = useState(0); // the box under the chips points back at "Hourly"
  useLayoutEffect(() => {
    const chip = ref.current?.querySelector<HTMLElement>(".chip.is-selected");
    if (chip && value) setNotch(notchOf(chip));
  }, [value, ref]);
  const set = (patch: Partial<HourlyRule>) => value && onChange({ ...value, ...patch });

  return (
    <div className="hourly reveal" ref={ref} role="group" aria-label="Hourly reminder">
      <div className="chips chips-xs" style={{ marginTop: 0 }}>
        <button type="button" className={`chip ${!value ? "is-selected" : ""}`} aria-pressed={!value} onClick={() => onChange(null)}>Not hourly</button>
        <button type="button" className={`chip ${value ? "is-selected" : ""}`} aria-pressed={!!value} onClick={() => !value && onChange(NEW_HOURLY)}>Hourly</button>
      </div>
      {value && (
        <div className="repeat subfields" style={{ ["--notch" as string]: `${notch}px` }}>
          <div className="repeat-row">
            <span className="muted">Every</span>
            <input type="number" className="input-inline days-input" min={1} max={MAX_HOURLY_EVERY} aria-label="Every how many hours" value={value.every}
              onChange={(e) => set({ every: Math.max(1, Math.min(MAX_HOURLY_EVERY, Math.floor(Number(e.target.value)) || 1)) })} />
            <span className="muted">{value.every > 1 ? "hours" : "hour"}</span>
          </div>
          <div className="repeat-row">
            <span className="chips chips-xs" role="group" aria-label="Which hours" style={{ marginTop: 0 }}>
              <button type="button" className={`chip ${allDay ? "is-selected" : ""}`} aria-pressed={allDay} onClick={() => set(HOURLY_ALL_DAY)}>All day</button>
              <button type="button" className={`chip ${!allDay ? "is-selected" : ""}`} aria-pressed={!allDay} onClick={() => allDay && set({ from: NEW_HOURLY.from, to: NEW_HOURLY.to })}>Between</button>
            </span>
            {!allDay && <>
              <input type="time" className="input-inline" aria-label="From" value={value.from} onChange={(e) => e.target.value && set({ from: e.target.value })} />
              <span className="muted">and</span>
              <input type="time" className="input-inline" aria-label="To" value={value.to} onChange={(e) => e.target.value && set({ to: e.target.value })} />
            </>}
          </div>
          <p className={`repeat-summary ${times.length ? "" : "is-empty"}`} role="status">
            <strong>{describeHourly(value)}</strong>
            {times.length
              ? <span>{times.length} reminder{times.length > 1 ? "s" : ""} on the due day, {times.length > 6 ? `${times.slice(0, 5).map((t) => t.toFormat("h:mm a")).join(", ")} and on to ${times[times.length - 1].toFormat("h:mm a")}` : times.map((t) => t.toFormat("h:mm a")).join(", ")}. Marking it done stops them.</span>
              : <span>The end is before the start. Choose a later end time.</span>}
          </p>
        </div>
      )}
    </div>
  );
}
