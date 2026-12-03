"use client";
import { fallsOn, iconOf, whatItIs, type Occasion } from "@/lib/occasions";

/** The occasions on one day, as small chips that open them. They mark the day; they never take up its hours. */
export default function OccasionChips({ occasions, date, onOpen, full }: { occasions: Occasion[] | null; date: string; onOpen: (id: string) => void; full?: boolean }) {
  const here = (occasions ?? []).filter((o) => fallsOn(o, date));
  if (!here.length) return null;
  return (
    <div className={`occasion-chips ${full ? "is-full" : ""}`}>
      {here.map((o) => {
        const marks = whatItIs(o, Number(date.slice(0, 4)));
        return (
          <button type="button" key={o.id} className={`occasion-chip is-${o.kind}`} title={[o.name, marks].filter(Boolean).join(" · ")} onClick={(e) => { e.stopPropagation(); onOpen(o.id); }}>
            <span aria-hidden>{iconOf(o.kind)}</span>
            <span className="occasion-chip-name">{o.name}</span>
            {full && marks && <span className="occasion-chip-marks">{marks}</span>}
          </button>
        );
      })}
    </div>
  );
}
