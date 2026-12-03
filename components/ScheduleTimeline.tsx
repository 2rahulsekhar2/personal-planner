"use client";
import { useEffect, useState } from "react";
import { DateTime } from "luxon";

const ICON = {
  appt: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  task: "M5 12l4 4 10-10",
  occasion: "M4 10.5h16v9.5H4zM3 7h18v3.5H3zM12 7v13M12 7c-1.5-3.5-5.5-3.5-5.5-1.25S10 7 12 7zM12 7c1.5-3.5 5.5-3.5 5.5-1.25S14 7 12 7z",
};
const KEY = "item-timeline-collapsed";
const full = (iso: string) => DateTime.fromISO(iso).toFormat("d LLL yyyy");

/**
 * An appointment or task as it is being typed, on the same transit line as a money item: every date it falls on is a
 * station, from the first to the last, with today marked where it falls. Weekend dates carry the weekend colour.
 */
export function ScheduleTimeline({ kind, name, placeholder, summary, when, dates, color, today, tone, rowLabel, endless }: {
  kind: "appt" | "task" | "occasion"; name: string; placeholder: string; summary: string; when: string; dates: string[]; color?: string; today: string;
  tone?: string; // a class that sets the track colour, such as an occasion's kind
  rowLabel?: (date: string) => string; // what each date says on the right, in place of `when`: an age, say
  endless?: boolean; // the dates shown are only the first: it keeps going, so the track runs on past the last
}) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { try { setCollapsed(localStorage.getItem(KEY) === "1"); } catch {} }, []);
  const toggle = () => { setCollapsed(!collapsed); try { localStorage.setItem(KEY, collapsed ? "0" : "1"); } catch {} };

  const sorted = [...new Set(dates)].sort();
  const first = sorted[0], last = sorted.at(-1);
  const once = sorted.length === 1;
  // Years head their dates; today goes in before the first date after it, while the line runs past it.
  type Line = { t: "year"; year: string } | { t: "today" } | { t: "stop"; date: string; n: number };
  const lines: Line[] = [];
  // A date that is today is marked on its own row, so no separate Today line is needed.
  let year = "", todayIn = !first || today < first || today > last! || sorted.includes(today);
  sorted.forEach((date, n) => {
    if (!todayIn && today < date) { lines.push({ t: "today" }); todayIn = true; }
    if (date.slice(0, 4) !== year) { year = date.slice(0, 4); lines.push({ t: "year", year }); }
    lines.push({ t: "stop", date, n });
  });

  // The track runs between the first and the last date only.
  const lane = (up: boolean, down: boolean, station?: string) => (
    <span className="tl-lanes" aria-hidden>
      <i className={`tl-lane is-w0 ${up ? "up" : ""} ${down ? "down" : ""}`}>{station && <b className={`tl-station s-${station}`} />}</i>
    </span>
  );

  return (
    <aside className={`item-timeline sched-timeline ${color ? `act-${color}` : ""} ${tone ?? ""} ${collapsed ? "is-collapsed" : ""}`} aria-label="Timeline" style={{ "--lanes": 1 } as React.CSSProperties}>
      <header className="tl-head">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ICON[kind]} /></svg>
        <div>
          <h3 className={name.trim() ? "" : "is-empty"}>{name.trim() || placeholder}</h3>
          <p>{summary}{when && `, ${when}`}</p>
        </div>
        <button type="button" className="icon-btn tl-toggle" aria-expanded={!collapsed} aria-label={collapsed ? "Show the timeline" : "Hide the timeline"} title={collapsed ? "Show the timeline" : "Hide the timeline"} onClick={toggle}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={collapsed ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} /></svg>
        </button>
      </header>
      <ol className="tl">
        {lines.map((l, k) => {
          if (l.t === "year") {
            const after = lines.slice(k + 1).some((x) => x.t === "stop") && lines.slice(0, k).some((x) => x.t === "stop");
            return <li key={k} className="tl-year"><span>{l.year}</span>{lane(after, after)}</li>;
          }
          if (l.t === "today") return <li key={k} className="tl-row is-today"><time dateTime={today}>{DateTime.fromISO(today).toFormat("d LLL")}</time>{lane(true, true)}<span>Today</span></li>;
          const d = DateTime.fromISO(l.date);
          const end = l.n === sorted.length - 1 && !endless;
          const station = once && !endless ? "once" : l.n === 0 ? "start" : end ? "end" : "pay";
          return (
            <li key={k} className={`tl-row is-stop ${l.n === 0 || end ? "is-key" : ""} ${d.weekday > 5 ? "is-weekend" : ""} ${l.date < today ? "is-past" : ""} ${l.date === today ? "is-on-today" : ""}`}>
              <time dateTime={l.date}>{d.toFormat("d LLL")}</time>
              {lane(l.n > 0, !end, station)}
              <span className="tl-what"><span className="tl-words"><span className="tl-dow">{d.toFormat("ccc")}</span>{endless ? null : once ? <span>Once</span> : l.n === 0 ? <span>Starts</span> : end ? <span>Last</span> : null}</span></span>
              {(rowLabel ? rowLabel(l.date) : when) && <strong>{rowLabel ? rowLabel(l.date) : when}</strong>}
            </li>
          );
        })}
      </ol>
      <div className={`tl-foot ${endless ? "is-endless" : ""}`}>
        {endless && <span className="tl-lanes" aria-hidden><i className="tl-lane is-w0 up" /></span>}
        <p>{!first ? "No dates match yet" : endless ? "Every year, with no end" : once ? `Once, on ${full(first)}` : `${sorted.length} times, ${full(first)} to ${full(last!)}`}</p>
      </div>
    </aside>
  );
}
