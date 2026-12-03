import { DateTime } from "luxon";

export type OccasionKind = "birthday" | "anniversary" | "remembrance" | "other";

export interface Occasion {
  id: string;
  user_id: string;
  circle_id: string | null;
  name: string;
  kind: OccasionKind;
  month: number; // 1–12
  day: number; // 1–31
  year: number | null; // when it began, if known: for ages and years
  remind_days: number[]; // days before to be told; 0 is the day itself
  notes: string | null;
  updated_at?: string;
}

export const KINDS: { kind: OccasionKind; label: string; icon: string }[] = [
  { kind: "birthday", label: "Birthday", icon: "🎂" },
  { kind: "anniversary", label: "Anniversary", icon: "💍" },
  { kind: "remembrance", label: "Remembrance", icon: "🕯️" },
  { kind: "other", label: "Other", icon: "⭐" },
];
export const iconOf = (k: OccasionKind) => KINDS.find((x) => x.kind === k)!.icon;

/** How far ahead a reminder can be chosen, in days. */
export const REMIND_CHOICES = [0, 1, 3, 7, 14, 30];
export const remindLabel = (d: number) => (d === 0 ? "On the day" : d === 1 ? "1 day before" : d % 7 === 0 ? `${d / 7} week${d > 7 ? "s" : ""} before` : `${d} days before`);

/** The date it falls on in a year. 29 February moves to the 28th when the year has none. */
export function dateIn(o: Pick<Occasion, "month" | "day">, year: number): string {
  const first = DateTime.fromObject({ year, month: o.month, day: 1 });
  return first.set({ day: Math.min(o.day, first.daysInMonth!) }).toISODate()!;
}

/** Does it fall on this date (yyyy-MM-dd)? */
export const fallsOn = (o: Pick<Occasion, "month" | "day">, date: string) => dateIn(o, Number(date.slice(0, 4))) === date;

/** The next date it falls on, on or after `from` (yyyy-MM-dd). */
export function nextDate(o: Pick<Occasion, "month" | "day">, from: string): string {
  const y = Number(from.slice(0, 4));
  const d = dateIn(o, y);
  return d >= from ? d : dateIn(o, y + 1);
}

/** Days from `from` to `to`, both yyyy-MM-dd. */
export const daysBetween = (from: string, to: string) => Math.round(DateTime.fromISO(to).diff(DateTime.fromISO(from), "days").days);

/** How many years it has been on the date it falls in `year`; null without a year, or before it began. */
export function yearsAt(o: Pick<Occasion, "year">, year: number): number | null {
  return o.year && year > o.year ? year - o.year : null;
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** What the date marks in a year: "Turns 60", "10th anniversary", "5 years". Empty without a year. */
export function whatItIs(o: Pick<Occasion, "kind" | "year">, year: number): string {
  const n = yearsAt(o, year);
  if (!n) return "";
  if (o.kind === "birthday") return `Turns ${n}`;
  if (o.kind === "anniversary") return `${ordinal(n)} anniversary`;
  return `${n} year${n > 1 ? "s" : ""}`;
}

/** "Today", "Tomorrow", "In 3 days"; for a past date "Yesterday", "3 days ago". */
export function whenFrom(today: string, date: string): string {
  const n = daysBetween(today, date);
  if (n < 0) return n === -1 ? "Yesterday" : n > -14 ? `${-n} days ago` : `${Math.round(-n / 7)} weeks ago`;
  return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n < 7 ? `In ${n} days` : n < 14 ? "Next week" : n < 60 ? `In ${Math.round(n / 7)} weeks` : `In ${Math.round(n / 30.4)} months`;
}

/** Every occasion, soonest first from today, each with its next date. */
export function comingUp<T extends Occasion>(list: T[], today: string): { o: T; date: string }[] {
  return list.map((o) => ({ o, date: nextDate(o, today) })).sort((a, b) => a.date.localeCompare(b.date) || a.o.name.localeCompare(b.o.name));
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------
export interface OccasionReminder {
  user_id: string;
  money_ref: string; // "occasion:<id>:<date>:<days>:<version>": one a person, a date and a lead time
  send_at: string;
  title: string;
  body: string;
}

/** The hour, in each person's own time zone, at which an occasion's reminder goes out. */
export const OCCASION_HOUR = 9;

/**
 * The reminders owed today and tomorrow, as each recipient's time zone counts the days. Each goes out at 9 in the
 * morning of its day, or straight away once that hour has passed and the day has not.
 */
export function occasionReminders(input: {
  occasions: Occasion[];
  recipients: (o: Occasion) => string[];
  zoneOf: (userId: string) => string;
  now: DateTime;
}): OccasionReminder[] {
  const out: OccasionReminder[] = [];
  for (const o of input.occasions) {
    const version = o.updated_at ? Date.parse(o.updated_at) : 0;
    for (const user_id of input.recipients(o)) {
      const local = input.now.setZone(input.zoneOf(user_id));
      if (!local.isValid) continue;
      for (const day of [local, local.plus({ days: 1 })]) {
        for (const lead of new Set(o.remind_days)) {
          const date = day.plus({ days: lead }).toISODate()!;
          if (!fallsOn(o, date)) continue;
          const at = DateTime.max(day.set({ hour: OCCASION_HOUR, minute: 0, second: 0, millisecond: 0 }), input.now);
          const kind = KINDS.find((k) => k.kind === o.kind)!;
          const what = o.kind === "other" ? o.name : `${o.name}’s ${kind.label.toLowerCase()}`;
          const when = lead === 0 ? "is today" : lead === 1 ? "is tomorrow" : `is on ${DateTime.fromISO(date).toFormat("cccc d LLLL")}`;
          const marks = whatItIs(o, Number(date.slice(0, 4)));
          out.push({
            user_id, money_ref: `occasion:${o.id}:${date}:${lead}:${version}`, send_at: at.toUTC().toISO()!,
            title: `${kind.icon} ${what} ${when}`,
            body: `${marks ? `${marks}. ` : ""}${o.kind === "remembrance" ? "A day to remember." : lead === 0 ? "A good day to call." : lead <= 3 ? "Time to plan a wish or a gift." : "Enough time to plan something."}`,
          });
        }
      }
    }
  }
  return out;
}
