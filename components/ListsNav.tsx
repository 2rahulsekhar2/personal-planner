"use client";

export type ListKey = "appointments" | "tasks" | "occasions" | "types" | "places" | "circles" | "activity";
// After these the rail draws a line: the dated lists first, then what they draw on.
const GROUP_END: ListKey = "occasions";

const ICONS: Record<ListKey, React.ReactNode> = {
  appointments: <><rect x="3" y="4.5" width="18" height="16" rx="3" /><path d="M8 2.5v4M16 2.5v4M3 9.5h18" /></>,
  tasks: <><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><path d="M8 12.5l2.8 2.8L16 9.5" /></>,
  occasions: <><path d="M4 10.5h16v9.5H4zM3 7h18v3.5H3zM12 7v13" /><path d="M12 7c-1.5-3.5-5.5-3.5-5.5-1.25S10 7 12 7zM12 7c1.5-3.5 5.5-3.5 5.5-1.25S14 7 12 7z" /></>,
  types: <><path d="M3 12V4.5A1.5 1.5 0 0 1 4.5 3H12l9 9-8.5 8.5a1.5 1.5 0 0 1-2.1 0L3 12z" /><circle cx="7.5" cy="7.5" r="1.2" /></>,
  places: <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></>,
  circles: <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16.5 11a3 3 0 1 0 0-6M17.5 14.6a5.5 5.5 0 0 1 4 5.4" />,
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
};
const LABELS: Record<ListKey, string> = { appointments: "Appointments", tasks: "Tasks", occasions: "Occasions", types: "Activities", places: "Places", circles: "Circles", activity: "History" };
export const LIST_KEYS = Object.keys(LABELS) as ListKey[];

/**
 * The list pages side by side: a rail on the left of a wide screen, a row of tabs above the list on a phone.
 * The open list is marked with a bar on its left edge. `counts` puts a number beside a list; `alerts` makes it red.
 */
export default function ListsNav({ active, lists, counts, alerts = [], onPick, children }: {
  active: ListKey; lists: ListKey[]; counts: Partial<Record<ListKey, number>>; alerts?: ListKey[]; onPick: (k: ListKey) => void; children: React.ReactNode;
}) {
  return (
    <div className="lists-layout">
      <nav className="lists-nav" aria-label="Lists">
        {lists.map((k) => [
          <button key={k} className={`lists-item ${k === active ? "is-active" : ""}`} aria-current={k === active ? "page" : undefined} onClick={() => onPick(k)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{ICONS[k]}</svg>
            <span className="lists-label">{LABELS[k]}</span>
            {!!counts[k] && <span className={`lists-count ${alerts.includes(k) ? "is-alert" : ""}`}>{counts[k]}</span>}
          </button>,
          k === GROUP_END && <span key="rule" className="lists-rule" aria-hidden />,
        ])}
      </nav>
      <div className="lists-main">{children}</div>
    </div>
  );
}
