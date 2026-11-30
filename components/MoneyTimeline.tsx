"use client";
import { useEffect, useRef, useState } from "react";
import { DateTime } from "luxon";
import { FREQ_LABELS, inr, type MoneyKind } from "@/lib/money";
import { timelineRows, toLines, trackAt, type Line, type Stop, type Way } from "@/lib/money-timeline";

const ARROW = { income: "M12 5v14M6 13l6 6 6-6", expense: "M12 19V5M6 11l6-6 6 6" };
const fmt = (iso: string) => DateTime.fromISO(iso).toFormat("d LLL");
const full = (iso: string) => DateTime.fromISO(iso).toFormat("d LLL yyyy");
const KEY = "money-timeline-collapsed";
const LANE = 22; // px per way's track

/**
 * The item as it is being typed, drawn like a transit map: each way of it runs on its own coloured track, side by side.
 * A track starts at its first date and stops at its last; dates that fall together are one stop, with their total.
 */
export function MoneyTimeline({ kind, name, placeholder, computed, ways: typed, today }: { kind: MoneyKind; name: string; placeholder: string; computed: boolean; ways: Way[]; today: string }) {
  // Every date up to this day is shown in full: opening a folded stretch, or scrolling to the bottom, moves it on.
  const [until, setUntil] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { try { setCollapsed(localStorage.getItem(KEY) === "1"); } catch {} }, []);
  const toggle = () => { setCollapsed(!collapsed); try { localStorage.setItem(KEY, collapsed ? "0" : "1"); } catch {} };
  const { rows, ways, endless, count } = timelineRows(typed, today, until);
  const lines = toLines(rows);
  const lastShown = [...lines].reverse().find((l): l is Extract<Line, { t: "stop" }> => l.t === "stop")?.date ?? today;
  const more = endless || lines.some((l) => l.t === "gap");
  const box = useRef<HTMLElement>(null);
  const end = useRef<HTMLLIElement>(null);
  // Near the bottom of the line: three more months.
  useEffect(() => {
    if (collapsed || !more || !end.current) return;
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && setUntil(DateTime.fromISO(lastShown).plus({ months: 3 }).toISODate()), { root: box.current, rootMargin: "80px" });
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [collapsed, more, lastShown]);

  const many = ways.length > 1;
  const badge = (way: number) => <span className={`tl-way is-w${way % 4}`} aria-label={`Way ${way + 1}`}>{way + 1}</span>;
  const said = (w: Way) => `${w.freq === "once" ? `On ${full(w.start)}` : FREQ_LABELS[w.freq]}, ${computed ? "worked out each month" : w.amount === null ? "no amount yet" : inr(w.amount)}${w.percent > 0 && w.freq !== "once" && !computed ? `, up ${w.percent}% a year` : ""}`;
  const first = ways.map((w) => w.start).sort()[0];
  const last = ways.map((w) => (w.freq === "once" ? w.start : w.end ?? "")).sort().at(-1);

  // The tracks at one point of the line, and the stations on them. `stops` only on a stop.
  const tracks = (date: string, stops: Stop[] = [], dashed = false) => {
    const at = stops.map((s) => s.way);
    return (
      <span className="tl-lanes" aria-hidden>
        {at.length > 1 && <span className="tl-change-pill" style={{ left: Math.min(...at) * LANE + LANE / 2 - 13, width: (Math.max(...at) - Math.min(...at)) * LANE + 26 }} />}
        {ways.map((w, k) => {
          // Between stops a track runs straight through, but only once its way has started.
          const t = trackAt(w, date);
          const { up, down } = stops.length ? t : { up: t.up, down: t.up };
          const mine = stops.filter((s) => s.way === k);
          const kind = mine.find((s) => s.t === "change") && !mine.some((s) => s.t !== "change") ? "change" : mine.find((s) => s.t !== "change")?.t ?? (mine.length ? "change" : null);
          return (
            <i key={k} className={`tl-lane is-w${k % 4} ${up ? "up" : ""} ${down ? "down" : ""} ${dashed ? "dash" : ""}`}>
              {kind && <b className={`tl-station s-${w.freq === "once" ? "once" : kind}`} />}
            </i>
          );
        })}
      </span>
    );
  };

  // What a stop says, beside its total: who starts, who ends, raises, a new amount.
  const words = (stops: Stop[]) => {
    const who = (t: Stop["t"]) => stops.filter((s) => s.t === t);
    const part = (list: Stop[], word: string) => !list.length ? null : <span key={word}>{many && list.map((s) => <span key={s.way}>{badge(s.way)}</span>)}{word}</span>;
    const raised = stops.filter((s) => s.raised);
    const change = who("change")[0];
    return [
      part(who("start").filter((s) => ways[s.way].freq !== "once"), "Starts"),
      part(who("start").filter((s) => ways[s.way].freq === "once"), "Once"),
      part(who("end"), who("end").every((s) => s.amount === null) ? "Ends" : "Last"),
      raised.length > 0 && <em key="raise" className="tl-raise">+{ways[raised[0].way].percent}%</em>,
      change && !computed && <span key="change">New amount, {inr(change.amount!)}</span>,
    ].filter(Boolean);
  };

  return (
    <aside ref={box} className={`item-timeline ${kind === "expense" ? "is-out" : "is-in"} ${collapsed ? "is-collapsed" : ""}`} aria-label="Timeline" style={{ "--lanes": ways.length || 1 } as React.CSSProperties}>
      <header className="tl-head">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ARROW[kind]} /></svg>
        <div>
          <h3 className={name.trim() ? "" : "is-empty"}>{name.trim() || placeholder}</h3>
          {many ? <ul className="tl-ways">{ways.map((w, n) => <li key={n}>{badge(n)}{said(w)}</li>)}</ul> : ways[0] && <p>{said(ways[0])}</p>}
        </div>
        <button type="button" className="icon-btn tl-toggle" aria-expanded={!collapsed} aria-label={collapsed ? "Show the timeline" : "Hide the timeline"} title={collapsed ? "Show the timeline" : "Hide the timeline"} onClick={toggle}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={collapsed ? "M9 6l6 6-6 6" : "M15 6l-6 6 6 6"} /></svg>
        </button>
      </header>
      <ol className="tl">
        {lines.map((l, n) => {
          if (l.t === "year") return <li key={n} className="tl-year"><span>{l.year}</span>{tracks(l.date)}</li>;
          if (l.t === "gap") return <li key={n} className="tl-gap"><span />{tracks(l.to, [], true)}<button type="button" onClick={() => setUntil(until && until > l.to ? until : l.to)}>{l.count} more</button></li>;
          if (l.t === "today") return <li key={n} className="tl-row is-today"><time dateTime={l.date}>{fmt(l.date)}</time>{tracks(l.date)}<span>Today</span></li>;
          const parts = l.stops.filter((s) => s.t !== "change" && s.amount !== null);
          return (
            <li key={n} className={`tl-row is-stop ${l.stops.some((s) => s.t === "start" || s.t === "end") ? "is-key" : ""}`}>
              <time dateTime={l.date}>{fmt(l.date)}</time>
              {tracks(l.date, l.stops)}
              <span className="tl-what">
                <span className="tl-words">{words(l.stops)}</span>
                {many && parts.length > 1 && !computed && <span className="tl-split">{parts.map((s) => inr(s.amount!)).join(" + ")}</span>}
              </span>
              {l.total !== null && !computed && <strong>{inr(l.total)}</strong>}
            </li>
          );
        })}
        {more && <li ref={end} className="tl-more" aria-hidden />}
      </ol>
      <div className={`tl-foot ${endless ? "is-endless" : ""}`}>
        {endless && <span className="tl-lanes" aria-hidden>{ways.map((w, k) => <i key={k} className={`tl-lane is-w${k % 4} ${w.freq !== "once" && !w.end ? "up" : ""}`} />)}</span>}
        <p>{endless ? "No end date, so it keeps going" : count === 1 ? `Once, on ${full(first)}` : `${count} times, ${full(first)} to ${full(last!)}`}</p>
      </div>
    </aside>
  );
}
