"use client";
import { DateTime } from "luxon";
import { daysBetween, whenFrom } from "@/lib/occasions";

/**
 * One dated row of a list page (Occasions, Appointments, Tasks): a date block in the row's tone, a title with a line
 * of detail, and how far off it is. `tone` is a class that sets the colour; the coming week stands out.
 */
export default function DateRow({ date, today, tone, title, detail, when, late, faded, tentative, onClick }: {
  date: string; today: string; tone?: string; title: React.ReactNode; detail?: string; when?: string;
  late?: boolean; faded?: boolean; tentative?: boolean; onClick: () => void;
}) {
  const d = DateTime.fromISO(date);
  const n = daysBetween(today, date);
  return (
    <button className={`date-row ${tone ?? ""} ${n >= 0 && n < 7 && !faded ? "is-soon" : ""} ${n === 0 && !faded ? "is-today" : ""} ${late ? "is-late is-soon" : ""} ${faded ? "is-faded" : ""} ${tentative ? "is-tentative" : ""}`} onClick={onClick}>
      <span className="date-block" aria-hidden><b>{d.day}</b><small>{d.toFormat("LLL")}</small></span>
      <span className="date-what">
        <strong>{title}</strong>
        {detail && <span>{detail}</span>}
      </span>
      <em>{when ?? whenFrom(today, date)}</em>
    </button>
  );
}
