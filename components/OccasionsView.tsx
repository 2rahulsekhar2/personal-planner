"use client";
import { DateTime } from "luxon";
import type { PlannerCtx } from "./usePlanner";
import type { Circle } from "@/lib/circles";
import { todayISO } from "@/lib/time";
import { comingUp, iconOf, whatItIs } from "@/lib/occasions";
import DateRow from "./DateRow";

/** Every birthday and yearly day, soonest first: the ones this week stand out, the rest follow in order. */
export default function OccasionsView({ ctx, circles, onOpen, onNew }: { ctx: PlannerCtx; circles: Circle[]; onOpen: (id: string) => void; onNew: () => void }) {
  const today = todayISO(ctx.tz);
  const list = comingUp(ctx.occasions ?? [], today);
  const circleName = (id: string | null) => (id ? circles.find((c) => c.id === id)?.name : undefined);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Occasions</h1>
        <button className="btn btn-primary" onClick={onNew}>New occasion</button>
      </div>
      {list.length === 0 ? (
        <div className="card empty">
          <p>Birthdays, anniversaries and other days that come back every year. Add one, and you are reminded ahead of it every year.</p>
          <button className="btn" onClick={onNew}>Add a birthday</button>
        </div>
      ) : (
        <ul className="date-list">
          {list.map(({ o, date }) => {
            const shared = circleName(o.circle_id);
            return (
              <li key={o.id}>
                <DateRow date={date} today={today} tone={`is-${o.kind}`} onClick={() => onOpen(o.id)}
                  title={<><span className="occasion-emoji" aria-hidden>{iconOf(o.kind)}</span>{o.name}</>}
                  detail={[whatItIs(o, Number(date.slice(0, 4))), DateTime.fromISO(date).toFormat("cccc"), shared && `Shared with ${shared}`].filter(Boolean).join(" · ")} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
