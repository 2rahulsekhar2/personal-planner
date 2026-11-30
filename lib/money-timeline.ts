import { DateTime } from "luxon";
import { amountOn, datesInMonth, shiftMonth, type AmountStep, type MoneyFreq, type RepeatOn } from "./money";

/** One way an item comes, as typed in the form: the first way may also change its amount from a date. */
export type Way = { freq: MoneyFreq; start: string; end: string | null; amount: number | null; percent: number; steps?: AmountStep[]; on?: RepeatOn };

export type Row =
  | { t: "year"; year: string }
  | { t: "start" | "pay" | "end"; date: string; way: number; amount: number | null; raised?: boolean }
  | { t: "change"; date: string; way: number; amount: number }
  | { t: "today"; date: string }
  | { t: "gap"; count: number; to: string }; // `to`: the last date folded into it

const CAP = 4000; // enough for ten years of a daily way

/** Every date a way falls due from its first date to `until`, earliest first. */
function dueDates(w: Way, until: string): string[] {
  if (w.freq === "once") return [w.start];
  const item = { freq: w.freq, start_date: w.start, end_date: w.end, ...w.on };
  const out: string[] = [];
  for (let ym = w.start.slice(0, 7); ym <= until.slice(0, 7) && out.length < CAP; ym = shiftMonth(ym, 1))
    for (const d of datesInMonth(item, ym)) if (d <= until) out.push(d);
  return out;
}

/**
 * Every way of an item laid along one line of time. A few dates near each moment that matters get a row (each way's
 * first dates, today, any date whose amount moves, each way's last date); the rest fold into "n more".
 * With a repeating way that has no end date, the line runs on past the last row.
 * `until`: every date up to this day gets a row, nothing folded; the line is worked out at least that far.
 */
export function timelineRows(ways: Way[], today: string, until: string | null = null): { rows: Row[]; ways: Way[]; endless: boolean; count: number | null } {
  const ok = ways.filter((w) => w.start && (w.freq === "once" || !w.end || w.end >= w.start));
  const endless = ok.some((w) => w.freq !== "once" && !w.end);
  const stepsOf = (w: Way) => (w.freq === "once" ? [] : (w.steps ?? []).filter((s) => s.from > w.start && (!w.end || s.from <= w.end)).sort((a, b) => a.from.localeCompare(b.from)));
  const latest = [today, ...ok.flatMap((w) => [w.start, ...stepsOf(w).map((s) => s.from)])].sort().at(-1)!;
  const soon = DateTime.fromISO(latest).plus({ years: 1 }).toISODate()!;
  const horizon = until && until > soon ? until : soon;

  // Every due date of every way, with its amount; which of them get a row.
  type Hit = { d: string; way: number; amount: number | null; first: boolean; last: boolean };
  const hits: Hit[] = [];
  const keep = new Set<Hit>();
  ok.forEach((w, way) => {
    const steps = stepsOf(w);
    const dates = dueDates(w, w.freq !== "once" && w.end ? w.end : horizon);
    const priced = { amount: w.amount ?? 0, start_date: w.start, amount_steps: steps };
    const mine = dates.map((d, i): Hit => ({ d, way, amount: w.amount === null ? null : w.freq === "once" ? w.amount : amountOn(priced, d, w.percent), first: i === 0, last: !!w.end && w.freq !== "once" && i === dates.length - 1 }));
    mine.forEach((h, i) => { if (i < 3 || (until && h.d <= until) || h.last || (i > 0 && h.amount !== mine[i - 1].amount)) keep.add(h); });
    for (const k of [today, ...steps.map((s) => s.from)]) {
      const i = mine.findIndex((h) => h.d >= k);
      if (i >= 0) mine.slice(i, i + 2).forEach((h) => keep.add(h));
    }
    hits.push(...mine);
  });
  hits.sort((a, b) => a.d.localeCompare(b.d) || a.way - b.way);
  // "1 more" takes the room of the row it hides: show that row instead.
  hits.forEach((h, i) => { if (!keep.has(h) && keep.has(hits[i - 1]) && (keep.has(hits[i + 1]) || (!endless && i === hits.length - 1))) keep.add(h); });

  type Dated = Row & { date: string };
  const markers: Dated[] = [
    ...ok.flatMap((w, way) => stepsOf(w).map((s): Dated => ({ t: "change", date: s.from, way, amount: s.amount }))),
    // Today, once something has already fallen due before it.
    ...(hits.some((h) => h.d < today) && hits.some((h) => h.d >= today) || (endless && hits.some((h) => h.d < today)) ? [{ t: "today" as const, date: today }] : []),
    // A way whose end date has no payment on it still ends there.
    ...ok.flatMap((w, way): Dated[] => (w.freq !== "once" && w.end && !hits.some((h) => h.way === way && h.d === w.end) ? [{ t: "end", date: w.end, way, amount: null }] : [])),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const rows: Row[] = [];
  let year = "";
  let skipped = 0;
  let foldedTo = "";
  const lastAmount = new Map<number, number | null>();
  const put = (r: Dated) => {
    if (skipped) rows.push({ t: "gap", count: skipped, to: foldedTo });
    skipped = 0;
    if (r.date.slice(0, 4) !== year) rows.push({ t: "year", year: (year = r.date.slice(0, 4)) });
    rows.push(r);
  };
  let m = 0;
  for (const h of hits) {
    while (markers[m] && markers[m].date <= h.d) {
      const mk = markers[m++];
      put(mk);
      if (mk.t === "change") lastAmount.delete(mk.way); // a new amount is not a yearly raise
    }
    if (!keep.has(h)) { skipped++; foldedTo = h.d; continue; }
    const before = lastAmount.get(h.way);
    put({ t: h.first ? "start" : h.last ? "end" : "pay", date: h.d, way: h.way, amount: h.amount, raised: before != null && h.amount !== null && h.amount !== before });
    lastAmount.set(h.way, h.amount);
  }
  while (markers[m]) put(markers[m++]);
  if (!endless && skipped) rows.push({ t: "gap", count: skipped, to: foldedTo });
  return { rows, ways: ok, endless, count: endless ? null : hits.length };
}

/** What happens to one way at a stop. A change only says the new amount from then on; it is not a payment. */
export type Stop = { way: number; t: "start" | "pay" | "end" | "change"; amount: number | null; raised?: boolean };
/** The timeline as stops: everything on one date is one stop, every way's part of it side by side. */
export type Line =
  | { t: "year"; year: string; date: string } // `date`: the next stop's, for drawing the tracks through it
  | { t: "stop"; date: string; stops: Stop[]; total: number | null }
  | { t: "today"; date: string }
  | { t: "gap"; count: number; to: string };

export function toLines(rows: Row[]): Line[] {
  const out: Line[] = [];
  for (const r of rows) {
    if (r.t === "start" || r.t === "pay" || r.t === "end" || r.t === "change") {
      const prev = out.at(-1);
      const stop: Stop = { way: r.way, t: r.t, amount: r.amount, ...(r.t !== "change" && r.raised ? { raised: true } : {}) };
      if (prev?.t === "stop" && prev.date === r.date) prev.stops.push(stop);
      else out.push({ t: "stop", date: r.date, stops: [stop], total: null });
    } else if (r.t === "year") out.push({ t: "year", year: r.year, date: "" });
    else out.push(r as Extract<Row, { t: "today" | "gap" }>);
  }
  for (let i = out.length - 1, next = ""; i >= 0; i--) {
    const l = out[i];
    if (l.t === "year") l.date = next || `${l.year}-12-31`;
    else if (l.t !== "gap") next = l.date;
    if (l.t === "stop") {
      const paid = l.stops.filter((s) => s.t !== "change" && s.amount !== null);
      l.total = paid.length ? paid.reduce((sum, s) => sum + s.amount!, 0) : null;
    }
  }
  return out;
}

/** Whether a way's track runs above and below a point on the line. Above: it started before; below: it goes on after. */
export function trackAt(w: Way, date: string): { up: boolean; down: boolean } {
  if (w.freq === "once" || !date) return { up: false, down: false };
  return { up: w.start < date && (!w.end || date <= w.end), down: w.start <= date && (!w.end || date < w.end) };
}
