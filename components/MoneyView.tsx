"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "./useDismiss";
import { DateTime } from "luxon";
import type { PlannerCtx } from "./usePlanner";
import type { MoneyCtx } from "./useMoney";
import Panel from "./Panel";
import Select from "./Select";
import { MonthPicker } from "./DayPicker";
import MoneySetup, { TONES } from "./MoneySetup";
import { MoneyItemForm, MoneyLineForm } from "./MoneyItemForm";
import { SumField, signed, sumError } from "./FormBits";
import { amountOn, byPlace, byGroupPlace, movedTo, carried, carryOver, loanNow, bankLedger, bankMonth, bankMonthV2, bankPosition, byPerson, parseAmount, parseSum, byType, expected, figure, forecast, formulaItems, FREQ_LABELS, inr, monthLabel, monthLines, partIds, shiftMonth, totals, waitingOn, withParts, round2, yearRows, type Line, type MoneyFreq, type MoneyItem, type MoneyKind, type Proposal } from "@/lib/money";
import { canAdd, isCurrent, type Circle } from "@/lib/circles";
import { todayISO } from "@/lib/time";

type Tab = "month" | "year" | "items" | "banks" | "insights" | "setup";
const TABS: { value: Tab; label: string }[] = [{ value: "month", label: "Month" }, { value: "year", label: "Year" }, { value: "banks", label: "Banks" }, { value: "items", label: "Items" }, { value: "insights", label: "Insights" }, { value: "setup", label: "Setup" }];
const TABS_V2: typeof TABS = [{ value: "banks", label: "Banks" }, { value: "year", label: "Year" }];
// `again`: a rejected request, opened to be changed and sent once more.
// `date`: the first date a new item starts with. `ym`: the month of the line, when it is not the month on show.
type PanelState = { kind: "item"; id?: string; as?: MoneyKind; again?: Proposal; date?: string; copy?: string; addOn?: string } | { kind: "line"; id: string; ym?: string } | null;

/** Money is off: explain it, email a code, and turn it on when the code comes back right. */
function MoneyGate({ ctx, money, v2 }: { v2: boolean; ctx: PlannerCtx; money: MoneyCtx }) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = async (path: string, body?: unknown) => {
    setBusy(true);
    setError(null);
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }).catch(() => null);
    const json = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) setError(json?.error ?? "Couldn’t reach the server. Check your connection and try again.");
    return !!res?.ok;
  };
  const send = async () => { if (await call("/api/money/code")) setSent(true); };
  const turnOn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(await call("/api/money/activate", { code }))) return;
    await money.rememberMode(v2 ? "money2" : "money");
    await money.reload();
    ctx.toast("ok", "Money is on");
  };

  return (
    <div className="page">
      <div className="page-head"><h1>Money</h1></div>
      <div className="card stack">
        <p style={{ margin: 0 }}>Plan each month before it starts: what comes in, what goes out, from which bank, and for whom. Then record what really happened and see what each account has left.</p>
        <p className="muted" style={{ margin: 0 }}>Money is separate from your calendar and stays private to you. To turn it on, confirm with a code sent to {ctx.email}.</p>
        {!sent ? (
          <div><button className="btn btn-primary" disabled={busy} onClick={send}>{busy ? "Sending…" : "Email me a code"}</button></div>
        ) : (
          <form className="form" onSubmit={turnOn} noValidate>
            <label className="field">
              <span>Code from the email</span>
              <input className="input-inline" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6 digits" autoFocus />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Turn on Money"}</button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={send}>Send a new code</button>
            </div>
          </form>
        )}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
      </div>
    </div>
  );
}

const dueLabel = (l: Line) => {
  const d = DateTime.fromISO(l.dates[0]);
  return l.dates.length > 1 ? `${l.dates.length} times, from ${d.toFormat("d LLL")}` : d.toFormat("ccc d LLL");
};

// What is still open comes first, then what is settled, then what was skipped; by date within each.
// A line moved by hand keeps the place it was given instead, ahead of the ones never moved.
const lineRank = (l: Line) => (l.skipped ? 2 : l.paid ? 1 : 0);
const inOrder = (lines: Line[]) => byPlace([...lines].sort((a, b) => lineRank(a) - lineRank(b) || a.dates[0].localeCompare(b.dates[0]) || a.item.name.localeCompare(b.item.name)));

/** Right-click on a line: the one thing to do with it there. Drawn at the pointer, outside the page flow. */
function MoveMenu({ x, y, onMove, onClose }: { x: number; y: number; onMove: () => void; onClose: () => void }) {
  const ref = useDismiss(true, onClose);
  return createPortal(
    <div ref={ref} className="pop-menu line-menu" role="menu" style={{ left: Math.max(8, Math.min(x, window.innerWidth - 168)), top: Math.max(8, Math.min(y, window.innerHeight - 64)) }}>
      <button className="add-item" role="menuitem" autoFocus onClick={onMove}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4" /></svg>
        Move
      </button>
    </div>,
    document.body,
  );
}

/**
 * Picking a line up and putting it elsewhere in its list: held and dragged on a touch screen; right-click, Move, on a computer.
 * Each movable row carries `grip(id, ids)`, where `ids` is its list in the order drawn; the row picked up shows `keys`.
 */
function useMove(onReorder?: (ids: string[]) => Promise<void> | void) {
  // The line picked up, its list's order as it stands, and as it was when picked up.
  const [move, setMove] = useState<{ id: string; ids: string[]; from: string[] } | null>(null);
  const [menu, setMenu] = useState<{ id: string; ids: string[]; x: number; y: number } | null>(null);
  const press = useRef<{ timer: number; x: number; y: number } | null>(null); // a touch being held, not yet long enough
  const drag = useRef(false); // a finger or button is down on the line picked up
  const swallow = useRef(false); // the click that ends a move must not open or tick the line
  const closeMenu = useCallback(() => setMenu(null), []);

  // While a line is picked up the whole page follows the pointer: the row is rebuilt as it moves, so it cannot hold the pointer itself.
  useEffect(() => {
    if (!move) return;
    const finish = async (keep: boolean) => {
      drag.current = false;
      swallow.current = true;
      setTimeout(() => { swallow.current = false; }, 350);
      if (keep && move.ids.join() !== move.from.join()) await onReorder?.(move.ids);
      setMove(null);
    };
    const step = (by: number) => setMove({ ...move, ids: movedTo(move.ids, move.id, move.ids.indexOf(move.id) + by) });
    const onMove = (e: PointerEvent) => {
      if (!drag.current) return;
      // Its new place: after every other line of its list whose middle the pointer has passed.
      const others = [...document.querySelectorAll<HTMLElement>("[data-id]")].filter((el) => el.dataset.id !== move.id && move.ids.includes(el.dataset.id!));
      const to = others.filter((el) => { const r = el.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; }).length;
      const ids = movedTo(move.ids, move.id, to);
      if (ids.join() !== move.ids.join()) setMove({ ...move, ids });
    };
    const onUp = (e: PointerEvent) => { if (drag.current && (e.pointerType !== "mouse" || move.ids.join() !== move.from.join())) finish(true); else drag.current = false; };
    const onCancel = () => { if (drag.current) finish(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
      else if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); step(e.key === "ArrowUp" ? -1 : 1); }
    };
    const noScroll = (e: TouchEvent) => e.preventDefault(); // the page must not scroll under a held finger
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onKey);
    document.addEventListener("touchmove", noScroll, { passive: false });
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("touchmove", noScroll);
    };
  }, [move, onReorder]);

  const letGo = () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } };
  // What makes a row movable. `ids`: its list, in the order drawn.
  const grip = (id: string, ids: string[]): React.HTMLAttributes<HTMLElement> & { "data-id"?: string } => (!onReorder || ids.length < 2 ? {} : {
    "data-id": id,
    onPointerDown: (e) => {
      if (move?.id === id) { if (!(e.target as HTMLElement).closest(".move-keys")) drag.current = true; return; }
      if (move || e.pointerType === "mouse") return;
      const { clientX: x, clientY: y } = e;
      press.current = { x, y, timer: window.setTimeout(() => { press.current = null; drag.current = true; navigator.vibrate?.(12); setMove({ id, ids, from: ids }); }, 450) };
    },
    onPointerMove: (e) => { if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 8) letGo(); },
    onPointerUp: letGo,
    onPointerCancel: letGo,
    onContextMenu: (e) => { e.preventDefault(); if (!move && !press.current && !drag.current) setMenu({ id, ids, x: e.clientX, y: e.clientY }); },
    onClickCapture: (e) => { if ((move || swallow.current) && !(e.target as HTMLElement).closest(".move-keys")) { e.preventDefault(); e.stopPropagation(); } },
  });
  const moveMenu = menu && <MoveMenu x={menu.x} y={menu.y} onClose={closeMenu} onMove={() => { setMove({ id: menu.id, ids: menu.ids, from: menu.ids }); setMenu(null); }} />;
  // Picked up with the mouse: step it up or down, then set it down. A finger drags it instead.
  const keys = (id: string, ids: string[]) => move?.id === id && (
    <span className="move-keys">
      <button type="button" className="icon-btn" aria-label="Move up" title="Move up" disabled={ids[0] === id} onClick={() => setMove({ ...move, ids: movedTo(move.ids, move.id, move.ids.indexOf(move.id) - 1) })}>↑</button>
      <button type="button" className="icon-btn" aria-label="Move down" title="Move down" disabled={ids[ids.length - 1] === id} onClick={() => setMove({ ...move, ids: movedTo(move.ids, move.id, move.ids.indexOf(move.id) + 1) })}>↓</button>
      <button type="button" className="icon-btn" aria-label="Done moving" title="Done" onClick={async () => { if (move.ids.join() !== move.from.join()) await onReorder?.(move.ids); setMove(null); }}>✓</button>
    </span>
  );
  return { move, setMove, grip, keys, moveMenu };
}

/** The one day every line falls on, when they all share it: then the day is said once, not on every row. */
const sharedDay = (lines: Line[]) => (lines.length > 1 && lines.every((l) => l.dates.length === 1 && l.dates[0] === lines[0].dates[0]) ? lines[0].dates[0] : null);

/**
 * A month's income or expense lines. The box marks a line paid or received; the row opens that month's figures.
 * `flat`: inside another card (the bills of a bank), so drawn without a card of its own.
 * `groupBy`: gather the lines under their type, each group with its own total and progress. A group that is all
 * settled starts folded to its heading. With fewer than two types in the list there is nothing to group.
 */
function Lines({ lines, meta, onToggle, onOpen, empty, locked, flat, groupBy, onReorder }: {
  lines: Line[]; meta?: (l: Line) => React.ReactNode; onToggle: (l: Line) => void; onOpen: (l: Line) => void; empty: string; locked?: boolean; flat?: boolean;
  groupBy?: (typeId: string | null) => { name: string; tone: string | null; place?: number | null };
  // Given, the lines can be moved within their list: held and dragged on a touch screen; right-click, Move, on a computer.
  onReorder?: (ids: string[]) => Promise<void> | void;
}) {
  const [flipped, setFlipped] = useState<string[]>([]); // groups whose fold was changed by hand
  const { move, grip: gripOf, keys, moveMenu } = useMove(onReorder);
  // A list's lines as drawn: by hand while one of them is being moved, else in their usual order.
  const ordered = (own: Line[]) => (move && own.some((l) => l.item.id === move.id) ? move.ids.flatMap((id) => own.filter((l) => l.item.id === id)) : inOrder(own));
  const grip = (l: Line, ids: string[]) => gripOf(l.item.id, ids);
  if (!lines.length) return <p className="empty card">{empty}</p>;
  const verb = lines[0].item.kind === "expense" ? "paid" : "received";
  // `noLeaf`: every line around this one falls on the same day, which is said once above them instead.
  const row = (l: Line, noLeaf: boolean, ids: string[]) => (
    <Fragment key={l.item.id}>
    <li className={`task-row ${l.paid ? "is-done" : ""} ${l.skipped ? "is-skipped" : ""} ${move?.id === l.item.id ? "is-moving" : ""}`} {...grip(l, ids)}>
      <button className={`task-check ${l.paid ? "is-checked" : ""}`} disabled={l.skipped || locked} aria-pressed={l.paid} aria-label={`${l.item.name}: ${l.paid ? `mark not ${verb}` : `mark ${verb}`}`} onClick={() => onToggle(l)}>
        {l.paid && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
      </button>
      {/* The due date as a small calendar leaf: the day over its weekday. An item due many times shows how many. */}
      {!noLeaf && (
        <span className="line-date" role="img" aria-label={dueLabel(l)}>
          {l.dates.length > 1 ? <><strong>×{l.dates.length}</strong><span>times</span></> : <><strong>{DateTime.fromISO(l.dates[0]).toFormat("d")}</strong><span>{DateTime.fromISO(l.dates[0]).toFormat("ccc")}</span></>}
        </span>
      )}
      <button className="task-main" onClick={() => onOpen(l)}>
        <span className="task-title">{l.item.name}</span>
        {(l.skipped || l.warn || meta?.(l)) && <span className="task-due line-meta">{l.skipped ? "Skipped" : l.warn ? <span className="items-fix">{l.warn}</span> : meta!(l)}</span>}
      </button>
      <span className="money-amt">
        <strong>{inr(expected(l))}</strong>
        {l.actual !== null && l.actual !== l.budget && <span className={l.item.kind === "expense" && l.actual > l.budget ? "is-over" : ""}>of {inr(l.budget)}</span>}
        {/* Under a rupee apart is rounding from an import, not a change worth pointing at. */}
        {l.actual === null && Math.abs(l.budget - l.rule) >= 1 && <span>usually {inr(l.rule)}</span>}
      </span>
      {keys(l.item.id, ids)}
    </li>
    {/* A computed item's parts, under it: each opens its own month, where what it really came to is recorded. */}
    {withParts(l.parts ?? []).map((p) => (
      <li key={p.item.id} className={`task-row line-part ${p.skipped ? "is-skipped" : ""}`}>
        <button className="task-main" onClick={() => onOpen(p)} aria-label={`${p.item.name}, part of ${l.item.name}`}>
          <span className="task-title">{p.item.name}</span>
          {p.skipped && <span className="task-due line-meta">Skipped</span>}
        </button>
        <span className="money-amt"><span>{inr(expected(p))}</span></span>
      </li>
    ))}
    </Fragment>
  );

  const typeIds = [...new Set(lines.map((l) => l.item.type_id))];
  const list = (own: Line[], noLeaf: boolean, cls: string) => {
    const shown = ordered(own);
    const ids = shown.map((l) => l.item.id);
    return <ul className={`task-list money-lines ${cls}`}>{shown.map((l) => row(l, noLeaf, ids))}</ul>;
  };
  if (!groupBy || typeIds.length < 2) return <>{list(lines, !!sharedDay(lines), flat ? "is-flat" : "card")}{moveMenu}</>;

  const groups = typeIds.map((id) => {
    const own = lines.filter((l) => l.item.type_id === id);
    const live = own.filter((l) => !l.skipped);
    const total = live.reduce((sum, l) => sum + expected(l), 0);
    const done = live.filter((l) => l.paid);
    return { key: id ?? "none", ...groupBy(id), own, live, total, done, settled: done.reduce((sum, l) => sum + expected(l), 0) };
  }).sort(byGroupPlace);

  return (
    <div className="money-groups">
      {groups.map((g) => {
        const allDone = g.live.length > 0 && g.done.length === g.live.length;
        const open = flipped.includes(g.key) ? allDone : !allDone;
        const day = sharedDay(g.own);
        return (
          <section key={g.key} className={`card money-group ${allDone ? "is-done" : ""}`}>
            <button className="money-group-head" aria-expanded={open} onClick={() => setFlipped(flipped.includes(g.key) ? flipped.filter((k) => k !== g.key) : [...flipped, g.key])}>
              <span className={`kit-mono ${g.tone ? `act-${g.tone}` : "is-none"}`} aria-hidden>{g.name[0]?.toUpperCase()}</span>
              <span className="grow money-group-what">
                <span className="money-group-name"><span className="kit-name">{g.name}</span>{day && <span className="line-day">{DateTime.fromISO(day).toFormat("d LLL")}</span>}</span>
                {/* How much of the group is settled. */}
                <span className={`money-group-track ${g.tone ? `act-${g.tone}` : ""}`} aria-hidden><span style={{ width: `${g.total > 0 ? (g.settled / g.total) * 100 : 0}%` }} /></span>
              </span>
              <span className="money-group-sum">
                <strong>{inr(g.total)}</strong>
                <span>{g.live.length === 0 ? "skipped" : allDone ? `all ${verb}` : `${g.done.length} of ${g.live.length} ${verb}`}</span>
              </span>
              <svg className="money-group-fold" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9.5l6 6 6-6" /></svg>
            </button>
            {open && list(g.own, !!day, "is-flat")}
          </section>
        );
      })}
      {moveMenu}
    </div>
  );
}

type Part = { key: string; tone: string | null; value: number };
/** A ring cut into shares, largest first from the top. What sits in the middle is the caller's. */
function Ring({ parts, children }: { parts: Part[]; children: React.ReactNode }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const gap = parts.length > 1 ? 1.2 : 0;
  let at = 0;
  return (
    <div className="ins-ring">
      {/* r = 15.915 makes the circle 100 units round, so a share's length is its percentage. */}
      <svg viewBox="0 0 42 42" aria-hidden>
        <circle className="ins-ring-track" cx="21" cy="21" r="15.915" />
        {total > 0 && parts.map((p) => {
          const pct = (p.value / total) * 100;
          const arc = <circle key={p.key} className={p.tone ? `act-${p.tone}` : "is-none"} cx="21" cy="21" r="15.915" strokeDasharray={`${Math.max(0.5, pct - gap)} ${100 - Math.max(0.5, pct - gap)}`} strokeDashoffset={-at} transform="rotate(-90 21 21)" />;
          at += pct;
          return arc;
        })}
      </svg>
      <div className="ins-ring-mid">{children}</div>
    </div>
  );
}

/** What the budget in view says, drawn: who the month's money goes on, where it goes, what each bank is left with, and the year ahead. */
function Insights({ lines, view, ym, today }: { lines: Line[]; view: MoneyCtx; ym: string; today: string }) {
  const [pick, setPick] = useState(0); // the month of the year ahead whose figures are spelled out
  const people = byPerson(lines);
  const types = byType(lines);
  const total = people.reduce((s, p) => s + p.amount, 0);
  // The same colours as in Setup: a person or a type keeps its colour across the two screens.
  const personAt = new Map(view.people.map((p, n) => [p.id, { name: p.name, tone: TONES[n % TONES.length] }]));
  const typeAt = new Map([...view.types].sort((a, b) => a.kind.localeCompare(b.kind)).map((t, n) => [t.id, { name: t.name, tone: TONES[n % TONES.length] }]));
  const banks = view.banks.filter((b) => !b.archived_at).map((b, n) => ({ b, pos: bankPosition(b, lines), tone: TONES[view.banks.indexOf(b) % TONES.length], n }));
  const ahead = forecast(view.items, view.entries, view.increases, ym);
  const reach = Math.max(...ahead.map((m) => Math.abs(m.left)), 1);
  const year = ahead.reduce((s, m) => s + m.left, 0);
  const shown = ahead[Math.min(pick, ahead.length - 1)];
  const typeMax = Math.max(...types.map((t) => Math.max(t.budget, t.actual + t.due)), 1);
  const loans = view.items.filter((i) => i.loan).map((i, n) => ({ i, tone: TONES[n % TONES.length], now: loanNow(i, Number(view.increases.find((x) => x.id === i.increase_id)?.percent ?? 0), today) }));
  if (!view.items.length) return <p className="empty card">Nothing to show yet. Add an income or an expense first.</p>;

  return (
    <div className="ins">
      <section className="card ins-card">
        <h2>Who it is for</h2>
        {people.length === 0 ? <p className="empty">No expenses in {monthLabel(ym)}.</p> : (
          <div className="ins-split">
            <Ring parts={people.map((p) => ({ key: p.id ?? "none", tone: p.id ? personAt.get(p.id)?.tone ?? null : null, value: p.amount }))}>
              <strong>{inr(total)}</strong>
              <span>spent</span>
            </Ring>
            <ul className="ins-legend">
              {people.map((p) => {
                const who = p.id ? personAt.get(p.id) : undefined;
                const name = p.id ? who?.name ?? "Someone removed" : "Nobody in particular";
                return (
                  <li key={p.id ?? "none"}>
                    <span className={`ins-face ${who ? `act-${who.tone}` : "is-none"}`} aria-hidden>{who ? name[0].toUpperCase() : ""}</span>
                    <span className="ins-name">{name}</span>
                    <strong>{total > 0 ? Math.round((p.amount / total) * 100) : 0}%</strong>
                    <span className="ins-amt">{inr(p.amount)}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>

      <section className="card ins-card">
        <h2>Where it goes</h2>
        {types.length === 0 ? <p className="empty">No expenses in {monthLabel(ym)}.</p> : (
          <ul className="ins-types">
            {types.map((t) => {
              const kind = t.id ? typeAt.get(t.id) : undefined;
              const end = t.actual + t.due; // what the month will come to
              const over = end - t.budget;
              return (
                <li key={t.id ?? "none"} className={over > 0 ? "is-over" : ""}>
                  <span className="ins-row"><span className="ins-name">{t.id ? kind?.name ?? "A removed type" : "No type"}</span>{over > 0 && <span className="ins-over">+{inr(over)}</span>}<strong>{inr(Math.max(t.budget, end))}</strong></span>
                  {/* The track is the budget, sized against the largest type. The solid part is paid; anything past the budget runs on in red. */}
                  <span className={`ins-track ${kind ? `act-${kind.tone}` : "is-none"}`} style={{ width: `${Math.max(6, (Math.max(t.budget, end) / typeMax) * 100)}%` }} role="img" aria-label={`${inr(t.actual)} paid of ${inr(t.budget)} budgeted${over > 0 ? `, ${inr(over)} over` : ""}`}>
                    <span className="ins-paid" style={{ width: `${Math.max(t.budget, end) > 0 ? (Math.min(t.actual, t.budget) / Math.max(t.budget, end)) * 100 : 0}%` }} />
                    {over > 0 && <span className="ins-spill" style={{ width: `${(over / end) * 100}%` }} />}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="ins-key"><span><i className="is-paid" />paid</span><span><i className="is-plan" />still to pay</span><span><i className="is-spill" />over budget</span></p>
      </section>

      {banks.length > 0 && (
        <section className="ins-wide">
          <h2>What each bank is left with</h2>
          <ul className="ins-banks">
            {banks.map(({ b, pos, tone }) => {
              const full = Math.max(Number(b.balance) + pos.incomeDue, pos.expenseDue, 1);
              const short = pos.after < 0;
              return (
                <li key={b.id} className={`card ${short ? "is-short" : ""}`}>
                  <span className="ins-bank-top"><span className={`kit-mono act-${tone}`}>{b.name.trim()[0]?.toUpperCase()}</span><span className="ins-name">{b.name}</span></span>
                  <strong className="ins-bank-left">{short ? "− " : ""}{inr(Math.abs(pos.after))}</strong>
                  {/* A tank: what the account holds and expects, with this month's unpaid bills drained off the top. */}
                  <span className="ins-tank" role="img" aria-label={`${inr(Number(b.balance))} now${pos.incomeDue ? `, ${inr(pos.incomeDue)} to come` : ""}, ${inr(pos.expenseDue)} still to pay`}>
                    <span className="ins-tank-keep" style={{ width: `${short ? 0 : (pos.after / full) * 100}%` }} />
                    <span className="ins-tank-out" style={{ width: `${(Math.min(pos.expenseDue, full) / full) * 100}%` }} />
                  </span>
                  <span className="ins-sub">{short ? "short after bills" : pos.expenseDue > 0 ? `after ${inr(pos.expenseDue)} of bills` : "nothing left to pay"}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {loans.length > 0 && (
        <section className="ins-wide">
          <h2>Loans</h2>
          <ul className="ins-banks">
            {loans.map(({ i, tone, now }) => {
              const taken = Number(i.loan!.principal);
              const repaid = Math.max(0, Math.min(1, taken > 0 ? 1 - now.balance / taken : 1));
              return (
                <li key={i.id} className="card">
                  <span className="ins-bank-top"><span className={`kit-mono act-${tone}`}>{i.name.trim()[0]?.toUpperCase()}</span><span className="ins-name">{i.name}</span></span>
                  <strong className="ins-bank-left">{inr(now.balance)}</strong>
                  {/* The track is the amount taken; the solid part is what has been paid back. */}
                  <span className={`ins-track act-${tone}`} role="img" aria-label={`${inr(now.balance)} still owed of ${inr(taken)} taken`}>
                    <span className="ins-paid" style={{ width: `${repaid * 100}%` }} />
                  </span>
                  <span className="ins-sub">{now.balance <= 0 ? "paid off" : now.endless ? "owed, and the EMI does not cover the interest" : `owed of ${inr(taken)}, ends ${now.ends ? DateTime.fromISO(now.ends).toFormat("LLL yyyy") : ""}`}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="card ins-card ins-wide">
        <div className="ins-row"><h2>The year ahead</h2><strong className={year < 0 ? "is-short" : "is-left"}>{year < 0 ? "− " : "+ "}{inr(Math.abs(year))}</strong></div>
        {/* A column a month, from a middle line: up is what the month leaves, down is what it falls short by. */}
        <ol className="ins-year">
          {ahead.map((m, n) => (
            <li key={m.ym}>
              <button className={`${m.left < 0 ? "is-short" : ""} ${n === pick ? "is-picked" : ""}`} aria-pressed={n === pick} aria-label={`${monthLabel(m.ym)}: ${m.left < 0 ? `short by ${inr(-m.left)}` : `${inr(m.left)} left`}`} onClick={() => setPick(n)}>
                <span className="ins-col"><span style={{ height: `${Math.max(m.left === 0 ? 0 : 2, (Math.abs(m.left) / reach) * 50)}%` }} /></span>
                <span className="ins-month">{DateTime.fromISO(`${m.ym}-01`).toFormat("LLLLL")}</span>
              </button>
            </li>
          ))}
        </ol>
        <dl className="ins-picked">
          <div><dt>{monthLabel(shown.ym)}</dt><dd className={shown.left < 0 ? "is-short" : "is-left"}>{shown.left < 0 ? "− " : "+ "}{inr(Math.abs(shown.left))}</dd></div>
          <div><dt>In</dt><dd>{inr(shown.income)}</dd></div>
          <div><dt>Out</dt><dd>{inr(shown.expense)}</dd></div>
        </dl>
      </section>
    </div>
  );
}

const plain = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const amt = (n: number) => (n ? plain.format(n) : "");
/**
 * Twelve months side by side, a row an item: a filled cell is a month the item falls due, so a row's pattern is
 * how often it comes. A filled cell opens that month of the item; an empty one, or a month's name, adds an item there.
 */
/** The narrowest and widest the year's names can be dragged to, in the table's own pixels. */
const NAME_W = [96, 480];
/** The five sizes the year table can be drawn at, smallest first; the middle one is the usual size. */
const YEAR_ZOOM = [0.8, 0.9, 1, 1.1, 1.2];

/** How big a view is drawn: a step of YEAR_ZOOM, the middle being the usual size. Kept per device, per view. */
function useZoom(key: string) {
  const [at, setAt] = useState(2);
  useEffect(() => { try { const n = Number(localStorage.getItem(key)); if (n >= 0 && n < YEAR_ZOOM.length) setAt(n); } catch {} }, [key]);
  const by = (d: number) => setAt((n) => {
    const z = Math.min(YEAR_ZOOM.length - 1, Math.max(0, n + d));
    try { localStorage.setItem(key, String(z)); } catch {}
    return z;
  });
  return { at, by, zoom: YEAR_ZOOM[at] };
}

/** Zoom out and in, for a view drawn at useZoom's size. */
function ZoomButtons({ z, what }: { z: ReturnType<typeof useZoom>; what: string }) {
  return (
    <div className="toolbar-group yr-zoom" role="group" aria-label={`${what} size, ${Math.round(z.zoom * 100)}%`}>
      <button className="btn" disabled={z.at === 0} onClick={() => z.by(-1)} aria-label="Zoom out" title="Zoom out">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-4.8-4.8M7.5 10.5h6" /></svg>
      </button>
      <button className="btn" disabled={z.at === YEAR_ZOOM.length - 1} onClick={() => z.by(1)} aria-label="Zoom in" title="Zoom in">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="10.5" cy="10.5" r="6.5" /><path d="M20 20l-4.8-4.8M7.5 10.5h6M10.5 7.5v6" /></svg>
      </button>
    </div>
  );
}

function Year({ view, from, nowYm, canEdit, all = false, groupBy, onLine, onItem, onAdd, onAddTo, onReorder, onTypeOrder, zoom = 1, who }: {
  view: MoneyCtx; from: string; nowYm: string; zoom?: number; canEdit: boolean; all?: boolean; onAddTo: (id: string, ym: string) => void; groupBy: (typeId: string | null) => { name: string; tone: string | null; place?: number | null };
  onLine: (id: string, ym: string) => void; onItem: (id: string) => void; onAdd: (ym: string, kind?: MoneyKind) => void;
  onReorder?: (ids: string[]) => Promise<void> | void; onTypeOrder?: (ids: string[]) => Promise<void> | void; who?: string | null;
}) {
  // A row is moved within its type the way a month's line is: right-click, Move; or held and dragged on a touch screen.
  const { move, grip, keys, moveMenu } = useMove(onReorder);
  // A whole type's group is moved the same way, by its heading row; it takes its items with it.
  const { move: groupMove, grip: groupGrip, keys: groupKeys, moveMenu: groupMenu } = useMove(onTypeOrder);
  const { months, rows } = useMemo(() => yearRows(view.items, view.entries, view.increases, from, 12, all), [view.items, view.entries, view.increases, from, all]);
  // The types folded shut, each down to its row of totals.
  const [shut, setShut] = useState<Set<string>>(new Set());
  // How wide the names are, dragged by the edge of the Item heading. Null is the usual width. Kept per person on this device.
  const widthKey = `money-year-names:${who ?? ""}`;
  const [nameW, setNameW] = useState<number | null>(null);
  useEffect(() => { try { const n = Number(localStorage.getItem(widthKey)); setNameW(n >= NAME_W[0] && n <= NAME_W[1] ? n : null); } catch {} }, [widthKey]);
  const sizeNames = (w: number | null) => {
    const z = w === null ? null : Math.round(Math.min(NAME_W[1], Math.max(NAME_W[0], w)));
    setNameW(z);
    try { if (z === null) localStorage.removeItem(widthKey); else localStorage.setItem(widthKey, String(z)); } catch {}
  };
  const dragNames = (e: React.PointerEvent<HTMLSpanElement>) => {
    const grip = e.currentTarget;
    const th = grip.parentElement!;
    // On screen a pixel is 1/zoom of the table's own, so the drag is scaled back to the table's pixels.
    const x0 = e.clientX, w0 = th.getBoundingClientRect().width / zoom;
    grip.setPointerCapture(e.pointerId);
    const onMove = (m: PointerEvent) => setNameW(Math.min(NAME_W[1], Math.max(NAME_W[0], Math.round(w0 + (m.clientX - x0) / zoom))));
    const onUp = (u: PointerEvent) => { grip.removeEventListener("pointermove", onMove); sizeNames(w0 + (u.clientX - x0) / zoom); };
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onUp, { once: true });
    grip.addEventListener("pointercancel", onUp, { once: true });
  };
  if (!view.items.length) return <p className="empty card">No items yet. Add an income or an expense, and the months it falls in show here.</p>;
  const sums = (rs: typeof rows) => months.map((_, n) => rs.reduce((s, r) => s + r.values[n], 0));
  const now = (ym: string) => (ym === nowYm ? "is-now" : "");
  const short = (ym: string) => DateTime.fromISO(`${ym}-01`);
  const figures = (values: number[], show = amt) => <>{values.map((v, n) => <td key={months[n]} className={now(months[n])}>{show(v)}</td>)}<td className="yr-total">{show(values.reduce((s, v) => s + v, 0))}</td></>;

  const section = (kind: MoneyKind, title: string) => {
    const own = rows.filter((r) => r.item.kind === kind);
    const word = kind === "expense" ? "paid" : "received";
    const groups = [...new Set(own.map((r) => r.item.type_id))]
      .map((id) => {
        const mine = own.filter((r) => r.item.type_id === id);
        // In the place each was given by hand, ahead of the rest; while one is picked up, as it is being moved.
        const shown = move && mine.some((r) => r.item.id === move.id) ? move.ids.flatMap((m) => mine.filter((r) => r.item.id === m)) : byPlace(mine);
        return { id, ...groupBy(id), rows: shown, total: shown.reduce((s, r) => s + r.total, 0) };
      })
      .sort(byGroupPlace);
    // While a group is picked up, the groups stand as it is being moved; one with no type stays where it falls.
    if (groupMove && groups.some((g) => g.id === groupMove.id)) groups.sort((a, b) => (a.id ? groupMove.ids.indexOf(a.id) : Infinity) - (b.id ? groupMove.ids.indexOf(b.id) : Infinity));
    const typeIds = groups.flatMap((g) => (g.id ? [g.id] : []));
    return (
      <tbody className={kind === "income" ? "yr-in" : "yr-out"}>
        {/* A break in the table between money in and money out. */}
        {kind === "expense" && <tr className="yr-gap" aria-hidden><td colSpan={months.length + 2} /></tr>}
        <tr className="yr-kind"><th scope="rowgroup">{title}</th>{figures(sums(own), (v) => (v ? figure(v) : ""))}</tr>
        {own.length === 0 && <tr><th scope="row" className="yr-none">Nothing in these months</th><td colSpan={months.length + 1} /></tr>}
        {groups.map((g) => (
          <Fragment key={g.id ?? "none"}>
            {groups.length > 1 && (
              <tr className={`yr-type ${g.tone ? `act-${g.tone}` : ""} ${groupMove?.id === g.id ? "is-moving" : ""}`} {...(g.id ? groupGrip(g.id, typeIds) : {})}>
                <th scope="rowgroup">
                  {groupMove?.id === g.id && g.id ? <span className="yr-moving"><span className="yr-name">{g.name}</span>{groupKeys(g.id, typeIds)}</span> : <button className="yr-fold" aria-expanded={!shut.has(`${kind}:${g.id}`)} onClick={() => setShut((was) => { const next = new Set(was); if (!next.delete(`${kind}:${g.id}`)) next.add(`${kind}:${g.id}`); return next; })}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
                    <span>{g.name}</span>
                  </button>}
                </th>
                {figures(sums(g.rows))}
              </tr>
            )}
            {!(groups.length > 1 && shut.has(`${kind}:${g.id}`)) && g.rows.map((r, _, all) => (
              <tr key={r.item.id} className={`${move?.id === r.item.id ? "is-moving" : ""} ${r.cells.some(Boolean) ? "" : "is-empty"}`} {...grip(r.item.id, all.map((x) => x.item.id))}>
                <th scope="row">
                  {move?.id === r.item.id
                    ? <span className="yr-moving"><span className="yr-name">{r.item.name}</span>{keys(r.item.id, all.map((x) => x.item.id))}</span>
                    : <button className="yr-name" title={r.item.name} onClick={() => onItem(r.item.id)}>{r.item.name}</button>}
                </th>
                {r.cells.map((l, n) => {
                  const ym = months[n];
                  const late = !!l && !l.paid && !l.skipped && ym < nowYm;
                  return (
                    <td key={ym} className={now(ym)}>
                      {l ? (
                        <button className={`yr-cell ${g.tone ? `act-${g.tone}` : "is-none"} ${l.paid ? "is-paid" : ""} ${l.skipped ? "is-skipped" : ""} ${late ? "is-late" : ""}`} aria-label={`${r.item.name}, ${monthLabel(ym)}: ${inr(l.skipped ? expected(l) : r.values[n])}, ${l.skipped ? "skipped" : l.paid ? word : late ? `not ${word}, overdue` : `not ${word}`}`} onClick={() => onLine(l.item.id, ym)}>
                          {l.paid && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                          {plain.format(l.skipped ? expected(l) : r.values[n])}
                        </button>
                      ) : canEdit ? <button className="yr-add" aria-label={`Add ${r.item.name} in ${monthLabel(ym)}`} title={`Add ${r.item.name} in ${monthLabel(ym)}`} onClick={() => onAddTo(r.item.id, ym)}>＋</button> : null}
                    </td>
                  );
                })}
                <td className="yr-total">{amt(r.total)}</td>
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    );
  };
  const inSums = sums(rows.filter((r) => r.item.kind === "income"));
  const outSums = sums(rows.filter((r) => r.item.kind === "expense"));
  // To the paisa, like the Income and Expenses totals, so a month agrees with the Banks tab.
  const left = months.map((_, n) => round2(inSums[n] - outSums[n]));
  const leftAll = round2(left.reduce((s, v) => s + v, 0));
  const signed = (v: number) => (v === 0 ? "–" : `${v < 0 ? "− " : ""}${figure(Math.abs(v))}`);

  return (
    <div className="card yr" tabIndex={0} role="region" aria-label="The year, month by month" style={{ "--yr-z": zoom, ...(nameW !== null && { "--yr-name": `${nameW}px` }) } as React.CSSProperties}>
      <table>
        <thead>
          <tr>
            <th scope="col">Item
              <span className="yr-name-grip" role="separator" aria-orientation="vertical" aria-label="Width of the names" tabIndex={0} title="Drag to widen; double-click for the usual width"
                aria-valuemin={NAME_W[0]} aria-valuemax={NAME_W[1]} aria-valuenow={nameW ?? 172}
                onPointerDown={dragNames} onDoubleClick={() => sizeNames(null)}
                onKeyDown={(e) => { const d = e.key === "ArrowRight" ? 10 : e.key === "ArrowLeft" ? -10 : 0; if (d) { e.preventDefault(); sizeNames((nameW ?? 172) + d); } }} />
            </th>
            {months.map((ym, n) => {
              // The year is said where it starts: on the first column, and on each January.
              const label = <>{short(ym).toFormat("LLL")}{(n === 0 || ym.endsWith("-01")) && <span>{ym.slice(0, 4)}</span>}</>;
              return <th key={ym} scope="col" className={now(ym)}>{canEdit ? <button className="yr-month" aria-label={`Add an income or expense in ${monthLabel(ym)}`} title={`Add in ${monthLabel(ym)}`} onClick={() => onAdd(ym)}>{label}</button> : <span className="yr-month">{label}</span>}</th>;
            })}
            <th scope="col" className="yr-total">12 months</th>
          </tr>
        </thead>
        {section("income", "Income")}
        {section("expense", "Expenses")}
        <tfoot>
          <tr className="yr-gap" aria-hidden><td colSpan={months.length + 2} /></tr>
          <tr className="yr-kind">
            <th scope="row">Left</th>
            {left.map((v, n) => <td key={months[n]} className={`${now(months[n])} ${v < 0 ? "is-short" : ""}`}>{signed(v)}</td>)}
            <td className={`yr-total ${leftAll < 0 ? "is-short" : ""}`}>{signed(leftAll)}</td>
          </tr>
        </tfoot>
      </table>
      {moveMenu}{groupMenu}
    </div>
  );
}

/**
 * The month for each bank, written out like a passbook. On top, one row a bank: what it holds now, what comes in and
 * goes out this month, and what that leaves. Then a page a bank: the balance entered, each of its items in date order
 * with what the bank holds after it, and the gap at the end. Paid items stay listed, struck through: they are in the
 * balance already. A balance that dips below zero part-way through shows in red on the row where it happens.
 */
const PENCIL = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>;

/**
 * A word or figure that turns into a field where it stands, cursor in it: Enter or clicking away saves, Escape puts it back.
 * When `onSave` returns false the text was not understood, and the field stays open to be corrected.
 * `sums`: it also takes a sum, so a phone shows its full keyboard; the number pad has no = or +.
 */
function InlineField({ value, label, numeric, sums, placeholder, onSave, onCancel }: { value: string; label: string; numeric?: boolean; sums?: boolean; placeholder?: string; onSave: (text: string) => unknown; onCancel: () => void }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && v.trim() && v.trim() !== value) { if (onSave(v) === false) done.current = false; }
    else onCancel();
  };
  const field = (
    <input
      className={`inline-field ${numeric ? "is-num" : ""}`} value={v} aria-label={label} placeholder={placeholder} autoFocus maxLength={sums ? 200 : undefined} size={Math.min(24, Math.max(numeric ? 7 : 8, v.length + 1))}
      inputMode={numeric && !sums ? "decimal" : undefined} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setV(e.target.value)} onBlur={() => finish(true)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); finish(e.key === "Enter"); } }}
    />
  );
  return sums ? <SumField text={v}>{field}</SumField> : field;
}

/** A new bank, typed into the summary where it will sit: its name, what it holds today, then Enter. */
function NewBank({ onAdd, onCancel }: { onAdd: (name: string, balance: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [balance, setBalance] = useState("");
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); onAdd(name, balance); }
    if (e.key === "Escape") { e.preventDefault(); onCancel(); }
  };
  return (
    <span className="bank-new">
      <input className="inline-field" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={keys} placeholder="Bank name" aria-label="New bank's name" autoFocus size={14} />
      <input className="inline-field is-num" value={balance} onChange={(e) => setBalance(e.target.value)} onKeyDown={keys} placeholder="Balance today" aria-label="New bank's balance today" inputMode="decimal" size={12} />
      <button className="icon-btn bank-ok" aria-label="Add bank" title="Add (Enter)" onClick={() => onAdd(name, balance)}>✓</button>
      <button className="icon-btn" aria-label="Cancel" title="Cancel (Esc)" onClick={onCancel}>✕</button>
    </span>
  );
}

const jumpToBank = (id: string) => document.getElementById(`bank-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

/** Keeping the banks, in place, on either Banks view: add, rename, archive, restore, and type what each holds today. */
function useBankEdits(ctx: PlannerCtx, scope: Circle | null, view: MoneyCtx, canEdit: boolean) {
  type Bank = MoneyCtx["banks"][number];
  const [edit, setEdit] = useState<{ id: string; field: "name" | "balance" } | null>(null);
  const [adding, setAdding] = useState(false);
  // A shared bank is changed only by the person who added it.
  const mine = (b: Bank) => canEdit && (!b.user_id || b.user_id === ctx.userId);
  const archived = view.banks.filter((b) => b.archived_at);
  const write = async (q: PromiseLike<{ error: { message: string } | null }>, done: string) => {
    const { error } = await q;
    if (error) return ctx.toast("error", `Couldn’t save: ${error.message}`);
    await view.reload();
    ctx.toast("ok", done);
  };
  const BAD_AMOUNT = "Enter the balance as a number, like 25,000.";
  // A new balance carries today's date: it is what the bank held on the day it was typed.
  const save = (b: Bank, field: "name" | "balance", text: string) => {
    setEdit(null);
    if (field === "name") return write(ctx.supabase.from("money_banks").update({ name: text.trim() }).eq("id", b.id), `Renamed to ${text.trim()}`);
    const n = parseAmount(text);
    if (n === null) return ctx.toast("error", BAD_AMOUNT);
    return write(ctx.supabase.from("money_banks").update({ balance: n, balance_at: todayISO(ctx.tz) }).eq("id", b.id), `${b.name} balance updated`);
  };
  const add = (name: string, text: string) => {
    const n = text.trim() ? parseAmount(text) : 0;
    if (!name.trim()) return ctx.toast("error", "Give the bank a name.");
    if (n === null) return ctx.toast("error", BAD_AMOUNT);
    setAdding(false);
    const row = { name: name.trim(), balance: n, ...(text.trim() ? { balance_at: todayISO(ctx.tz) } : {}) };
    return write(ctx.supabase.from("money_banks").insert(scope ? { ...row, circle_id: scope.id } : row), `${row.name} added`);
  };
  const archive = (b: Bank) => { setEdit(null); return write(ctx.supabase.from("money_banks").update({ archived_at: new Date().toISOString() }).eq("id", b.id), `${b.name} archived`); };
  const restore = (b: Bank) => write(ctx.supabase.from("money_banks").update({ archived_at: null }).eq("id", b.id), `${b.name} restored`);
  const newBank = <NewBank onAdd={add} onCancel={() => setAdding(false)} />;
  const addButton = (cls = "") => <button className={`btn btn-sm ${cls}`} onClick={() => { setEdit(null); setAdding(true); }}>+ Add bank</button>;
  // The pencil by a bank's name or its balance turns that into a field.
  const nameCell = (b: Bank, tone: string) => {
    const mono = <span className={`kit-mono act-${tone}`} aria-hidden>{b.name.trim()[0]?.toUpperCase()}</span>;
    return edit?.id === b.id && edit.field === "name"
                        ? <span className="bank-name-edit">{mono}<InlineField value={b.name} label={`${b.name}'s new name`} onSave={(t) => save(b, "name", t)} onCancel={() => setEdit(null)} />
                            {/* Pressed before the field loses focus, so the rename is not saved first. */}
                            <button className="link bank-archive" onMouseDown={(e) => e.preventDefault()} onClick={() => archive(b)}>Archive</button></span>
                        : <span className="bank-name-edit">
                            <button className="ledger-jump" onClick={() => jumpToBank(b.id)}>{mono}<span className="ledger-jump-name">{b.name}</span></button>
                            {mine(b) && <button className="icon-btn bank-pencil" aria-label={`Rename ${b.name}`} title="Rename" onClick={() => { setAdding(false); setEdit({ id: b.id, field: "name" }); }}>{PENCIL}</button>}
                          </span>;
  };
  const balanceCell = (b: Bank) => {
    const balance = Number(b.balance);
    const asOf = b.balance_at ? DateTime.fromISO(b.balance_at).toFormat("d LLL") : null;
    return edit?.id === b.id && edit.field === "balance"
                        ? <span className="bank-bal-figure"><InlineField numeric value={asOf ? String(balance) : ""} placeholder="₹" label={`${b.name} balance today`} onSave={(t) => save(b, "balance", t)} onCancel={() => setEdit(null)} /><small>today</small></span>
                        : mine(b)
                          ? <button className={`bank-bal-edit ${asOf ? "" : "is-unset"} ${balance < 0 ? "is-neg" : ""}`} aria-label={asOf ? `${b.name} balance ${signed(balance)}, as of ${asOf}. Change it` : `Enter ${b.name} balance`} onClick={() => { setAdding(false); setEdit({ id: b.id, field: "balance" }); }}>
                              <span className="bank-bal-figure"><span className="bank-bal-line">{asOf ? signed(balance) : "Enter balance"}{PENCIL}</span>{asOf && <small>{asOf}</small>}</span>
                            </button>
                          : <span className="bank-bal-figure">{signed(balance)}{asOf && <small>{asOf}</small>}</span>;
  };
  const archivedRow = archived.length > 0 && (
            <p className="bank-archived">
              <span className="muted">Archived:</span>
              {archived.map((b) => mine(b)
                ? <button key={b.id} className="chip" onClick={() => restore(b)} title={`Bring ${b.name} back`}>{b.name} <span aria-hidden>↺</span><span className="sr-only">, restore</span></button>
                : <span key={b.id} className="chip">{b.name}</span>)}
            </p>
          );
  return { mine, write, nameCell, balanceCell, adding, newBank, addButton, archivedRow };
}

function Banks({ ctx, scope, view, lines, canEdit, who, onToggle, onOpen }: { ctx: PlannerCtx; scope: Circle | null; view: MoneyCtx; lines: Line[]; canEdit: boolean; who: (b: MoneyCtx["banks"][number]) => string; onToggle: (l: Line) => void; onOpen: (l: Line) => void }) {
  // Amounts left out of the Banks sums by hand, as "budget:item:month" or "actual:item:month". A what-if, so only on this device.
  // shortcut: kept in localStorage, so not shared or synced; move to the database if it should be.
  const [offKeys, setOffKeys] = useState<string[]>([]);
  useEffect(() => { try { setOffKeys(JSON.parse(localStorage.getItem("money-bank-off") ?? "[]")); } catch {} }, []);
  type Col = "budget" | "actual";
  const offKey = (l: Line, col: Col) => `${col}:${l.item.id}:${l.dates[0]?.slice(0, 7)}`;
  const offIn = (col: Col) => new Set(lines.filter((l) => offKeys.includes(offKey(l, col))).map((l) => l.item.id));
  const off = { budget: offIn("budget"), actual: offIn("actual") };
  const flipOff = (l: Line, col: Col) => {
    const k = offKey(l, col);
    const next = offKeys.includes(k) ? offKeys.filter((x) => x !== k) : [...offKeys, k];
    setOffKeys(next);
    try { localStorage.setItem("money-bank-off", JSON.stringify(next)); } catch {}
  };
  const { nameCell, balanceCell, adding, newBank, addButton, archivedRow } = useBankEdits(ctx, scope, view, canEdit);
  const banks = view.banks.filter((b) => !b.archived_at).map((b) => ({
    b, m: bankMonth(b, lines, off), balance: Number(b.balance), rows: bankLedger(b, lines, off), tone: TONES[view.banks.indexOf(b) % TONES.length],
  }));
  const sum = (f: (x: (typeof banks)[number]) => number) => banks.reduce((n, x) => n + f(x), 0);
  const budget = sum((x) => x.m.budget);
  const actual = sum((x) => x.m.actual);
  const stray = lines.filter((l) => !l.item.bank_id);
  if (!banks.length) return (
    <>
      <section className="card bank-empty">
        <h2>Your banks</h2>
        <p className="muted">Add each bank with what it holds today. Its page then shows the month: what comes in, what goes out, and what is left.</p>
        {!canEdit ? <p className="muted">None yet.</p> : adding ? newBank : <div>{addButton("btn-primary")}</div>}
      </section>
      {stray.length > 0 && (
        <section className="card bank">
          <div className="bank-head"><span className="kit-mono is-none" aria-hidden>?</span><h2>No bank chosen</h2></div>
          <Lines flat lines={stray} onToggle={onToggle} onOpen={onOpen} locked={!canEdit} empty="" />
        </section>
      )}
    </>
  );
  return (
    <>
      {banks.length > 0 && (
        <section className="card ledger-sum">
          <div className="ledger-sum-head">
            {/* The month two ways: as planned, and as it stands with what has been ticked off. */}
            <div className="bank-two">
              <p className={`bank-fig ${budget < 0 ? "is-neg" : ""}`}><span>Budget</span><strong>{signed(budget)}</strong><small>balance + all income − all expenses</small></p>
              <p className={`bank-fig ${actual < 0 ? "is-neg" : ""}`}><span>Actual</span><strong>{signed(actual)}</strong><small>balance + income received − expenses not yet paid</small></p>
            </div>
            {canEdit && !adding && addButton()}
          </div>
          <table className="ledger-table">
            <thead><tr><th scope="col">Bank</th><th scope="col">Now</th><th scope="col">Coming in</th><th scope="col">Going out</th><th scope="col">Budget</th><th scope="col">Actual</th></tr></thead>
            <tbody>
              {/* Each bank is kept here, in place: the pencil by its name or its balance turns that into a field. */}
              {banks.map(({ b, m, tone }) => {
                return (
                  <tr key={b.id}>
                    <th scope="row">{nameCell(b, tone)}</th>
                    <td>{balanceCell(b)}</td>
                    <td className="is-in">{m.income ? `+ ${inr(m.income)}` : "–"}</td>
                    <td className="is-out">{m.expense ? `− ${inr(m.expense)}` : "–"}</td>
                    <td className={`is-budget ${m.budget < 0 ? "is-neg" : ""}`}>{signed(m.budget)}</td>
                    <td className={`is-left ${m.actual < 0 ? "is-neg" : ""}`}>{signed(m.actual)}</td>
                  </tr>
                );
              })}
              {adding && <tr className="bank-new-row"><td colSpan={6}>{newBank}</td></tr>}
            </tbody>
            {banks.length > 1 && (
              <tfoot><tr><th scope="row">All banks</th><td>{signed(sum((x) => x.balance))}</td><td className="is-in">+ {inr(sum((x) => x.m.income))}</td><td className="is-out">− {inr(sum((x) => x.m.expense))}</td><td className={`is-budget ${budget < 0 ? "is-neg" : ""}`}>{signed(budget)}</td><td className={`is-left ${actual < 0 ? "is-neg" : ""}`}>{signed(actual)}</td></tr></tfoot>
            )}
          </table>
          {archivedRow}
        </section>
      )}
      <div className="bank-grid">
      {/* Longest first: on a wide screen the columns fill top to bottom, so the longest bank stands on the left and the rest step down beside it. */}
      {[...banks].sort((x, y) => y.rows.length - x.rows.length).map(({ b, m, balance, rows, tone }) => {
        const asOf = b.balance_at ? DateTime.fromISO(b.balance_at).toFormat("d LLL") : null;
        return (
          <section key={b.id} id={`bank-${b.id}`} className={`card bank act-${tone}`}>
            <div className="bank-head">
              <span className={`kit-mono act-${tone}`} aria-hidden>{b.name.trim()[0]?.toUpperCase()}</span>
              <h2>{b.name}</h2>
            </div>
            <ol className="ledger" aria-label={`${b.name} this month`}>
              {/* Two columns: Budget, the plan, in grey; Actual, what counts with what is ticked, in ink. */}
              <li className="ledger-row ledger-cols" aria-hidden><span className="ledger-what" /><span className="ledger-amt">Budget</span><span className="ledger-bal">Actual</span></li>
              {/* The month starts from what the bank holds, in both; it is updated in the summary above. */}
              <li className="ledger-row is-open">
                <span className="ledger-what">{asOf ? `Balance on ${asOf}` : "No balance entered yet"}{who(b) ? <span className="muted">, by {who(b)}</span> : null}</span>
                <span className={`ledger-amt ${balance < 0 ? "is-neg" : ""}`}>{signed(balance)}</span>
                <span className={`ledger-bal ${balance < 0 ? "is-neg" : ""}`}>{signed(balance)}</span>
              </li>
              {rows.length === 0 && <li className="ledger-row is-none"><span className="ledger-what muted">Nothing comes in or goes out this month.</span></li>}
              {(["income", "expense"] as const).map((kind) => {
                const part = rows.filter((r) => r.line.item.kind === kind);
                if (!part.length) return null;
                const verb = kind === "expense" ? "paid" : "received";
                const total = part.reduce((n, r) => n + expected(r.line) * (r.line.skipped || off.budget.has(r.line.item.id) ? 0 : 1), 0);
                const done = part.filter((r) => r.line.paid).length;
                const sign = kind === "income" ? "+ " : "− ";
                const now = kind === "income" ? m.received : m.unpaid; // what this side adds to Actual
                return (
                  <li key={kind} className={`ledger-part is-${kind}`}>
                    {/* Each side under its own heading, with what it comes to and how much of it is settled. */}
                    <div className="ledger-part-head">
                      <span className="ledger-part-title"><h3>{kind === "income" ? "Coming in" : "Going out"}</h3>
                      <span className="ledger-part-count">{done} of {part.length} {verb}</span></span>
                      <span className="ledger-part-total is-budget">{sign}{inr(Math.round(total * 100) / 100)}</span>
                      <span className="ledger-part-total">{now ? `${sign}${inr(now)}` : "–"}</span>
                    </div>
                    <ol className="ledger">
                      {part.map(({ line: l, actual: after }) => {
                        // Actual counts an income once it is received, and an expense until it is paid.
                        const left = off.budget.has(l.item.id), leftActual = off.actual.has(l.item.id);
                        // Only while Actual counts it (income received, expense not yet paid) can it be left out of Actual.
                        const due = !l.skipped && (kind === "income" ? l.paid : !l.paid);
                        const outActual = due && leftActual;
                        return (
                          <li key={l.item.id} className={`ledger-row is-${l.item.kind} ${l.paid ? "is-done" : ""} ${l.skipped ? "is-skipped" : ""} ${left ? "is-off" : ""} ${outActual ? "is-off-actual" : ""}`}>
                            <button className={`task-check ${l.paid ? "is-checked" : ""}`} disabled={l.skipped || !canEdit} aria-pressed={l.paid} aria-label={`${l.item.name}: ${l.paid ? `mark not ${verb}` : `mark ${verb}`}`} onClick={() => onToggle(l)}>
                              {l.paid && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                            </button>
                            <button className="ledger-what" onClick={() => onOpen(l)}>
                              <span className="ledger-name">{l.item.name}</span>
                              <span className="ledger-when">{dueLabel(l)}{l.skipped ? ", skipped" : left && outActual ? ", left out" : left ? ", left out of budget" : outActual ? ", left out of actual" : l.paid ? `, ${verb}` : ""}</span>
                            </button>
                            {/* Pressed, an amount is struck through and left out of its column's sums on this tab; pressed again, it counts. */}
                            <button className="ledger-amt" disabled={l.skipped} aria-pressed={left} aria-label={`${l.item.name}, budget ${sign}${inr(expected(l))}: ${left ? "count it again" : "leave out of the budget"}`} title={left ? "Count it again" : "Leave out of the budget"} onClick={() => flipOff(l, "budget")}>{sign}{inr(expected(l))}</button>
                            {/* Actual, with its running balance under it, small. */}
                            <span className="ledger-bal">
                              {due
                                ? <button className="ledger-act" aria-pressed={leftActual} aria-label={`${l.item.name}, actual ${sign}${inr(expected(l))}: ${leftActual ? "count it again" : "leave out of the actual"}`} title={leftActual ? "Count it again" : "Leave out of the actual"} onClick={() => flipOff(l, "actual")}>{sign}{inr(expected(l))}</button>
                                : <span className="is-none" aria-label="Not in actual">–</span>}
                              <small className={`ledger-run ${after < 0 ? "is-neg" : ""}`} aria-label={`balance then ${signed(after)}`}>{signed(after)}</small>
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </li>
                );
              })}
              {/* The month's end, in both columns: balance + in − out. */}
              <li className="ledger-row is-close">
                <span className="ledger-what">Month end<span className="ledger-when">Balance + in − out</span></span>
                <span className={`ledger-amt ${m.budget < 0 ? "is-neg" : ""}`}>{signed(m.budget)}</span>
                <span className={`ledger-bal ${m.actual < 0 ? "is-neg" : ""}`}>{signed(m.actual)}</span>
              </li>
            </ol>
          </section>
        );
      })}
      {stray.length > 0 && (
        <section className="card bank">
          <div className="bank-head"><span className="kit-mono is-none" aria-hidden>?</span><h2>No bank chosen</h2></div>
          <Lines flat lines={stray} onToggle={onToggle} onOpen={onOpen} locked={!canEdit} empty="" />
        </section>
      )}
      </div>
    </>
  );
}

/**
 * Money v2's Banks. On top, a row a bank: its balance (typed), the month's expenses still to pay, and what that leaves,
 * the actual balance. Then, fainter, what may still come or go beyond the budget (typed) and the balance with it.
 * Under it a page a bank: its expenses, the same actual balance, and the expected part fainter below.
 */
function BanksV2({ ctx, scope, view, lines, ym, canEdit, who, onToggle, onPaid, onOpen }: { ctx: PlannerCtx; scope: Circle | null; view: MoneyCtx; lines: Line[]; ym: string; canEdit: boolean; who: (b: MoneyCtx["banks"][number]) => string; onToggle: (l: Line) => void; onPaid: (ls: Line[]) => Promise<boolean>; onOpen: (l: Line) => void }) {
  type Bank = MoneyCtx["banks"][number];
  type Side = "income" | "expense";
  const { mine, write, nameCell, balanceCell, adding, newBank, addButton, archivedRow } = useBankEdits(ctx, scope, view, canEdit);
  // The expected figure being typed. `at`: it stands both in the summary and on the bank's page.
  const [typing, setTyping] = useState<{ id: string; side: Side; at: "sum" | "page" } | null>(null);
  // Items ticked to see what they come to, or to mark paid together. Each bank's page totals its own.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const pick = (ids: string[], on: boolean) => setPicked((was) => { const next = new Set(was); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });
  const spend = lines.filter((l) => l.item.kind === "expense");
  const extraOf = (b: Bank) => view.expected?.find((e) => e.bank_id === b.id && e.month.slice(0, 7) === ym);
  const banks = view.banks.filter((b) => !b.archived_at).map((b) => ({
    b, tone: TONES[view.banks.indexOf(b) % TONES.length],
    m: bankMonthV2(b, lines, extraOf(b)),
    // Still to pay on top, paid and skipped below; each part by date.
    rows: spend.filter((l) => l.item.bank_id === b.id).sort((x, y) => Number(x.paid || x.skipped) - Number(y.paid || y.skipped) || x.dates[0].localeCompare(y.dates[0])),
  }));
  // Expenses no bank on show pays for: said on their own, so nothing drops out of the sums unseen.
  const stray = spend.filter((l) => !banks.some((x) => x.b.id === l.item.bank_id));
  const strayCard = stray.length > 0 && (
    <section className="card bank v2-stray">
      <div className="bank-head"><span className="kit-mono is-none" aria-hidden>?</span><h2>Not in a bank above</h2></div>
      <p className="hint">These are not counted in any balance. Open one to choose its bank.</p>
      <Lines flat lines={stray} onToggle={onToggle} onOpen={onOpen} locked={!canEdit} empty="" />
    </section>
  );
  if (!banks.length) return (
    <>
      <section className="card bank-empty">
        <h2>Your banks</h2>
        <p className="muted">Add each bank with what it holds today. The month’s expenses come off it, and you see what is left.</p>
        {!canEdit ? <p className="muted">None yet.</p> : adding ? newBank : <div>{addButton("btn-primary")}</div>}
        {archivedRow}
      </section>
      {strayCard}
    </>
  );
  const save = (b: Bank, side: Side, text: string) => {
    const n = parseSum(text);
    if (n === null) {
      ctx.toast("error", `${sumError(text)} Enter 0 to clear it.`);
      return false;
    }
    setTyping(null);
    return write(ctx.supabase.from("money_expected").upsert({ bank_id: b.id, month: `${ym}-01`, [side]: n, ...(view.expectedSums ? { [`${side}_sum`]: text.trim().startsWith("=") ? text.trim() : null } : {}) }), `${b.name} expected ${side} updated`);
  };
  const expectedCell = (b: Bank, side: Side, value: number, at: "sum" | "page") => {
    const figure = value ? `${side === "income" ? "+" : "−"} ${inr(value)}` : "–";
    if (!view.expected || !mine(b)) return figure;
    if (typing?.id === b.id && typing.side === side && typing.at === at) return <InlineField numeric sums value={extraOf(b)?.[`${side}_sum`] ?? (value ? String(value) : "")} placeholder="₹ or =" label={`${b.name} expected ${side}`} onSave={(t) => save(b, side, t)} onCancel={() => setTyping(null)} />;
    return <button className={`v2-type ${value ? "" : "is-unset"}`} aria-label={`${b.name} expected ${side}${value ? ` ${inr(value)}. Change it` : ": add"}`} onClick={() => setTyping({ id: b.id, side, at })}>{value ? <>{figure}{PENCIL}</> : "+ Add"}</button>;
  };
  const sum = (f: (m: (typeof banks)[number]["m"]) => number) => Math.round(banks.reduce((n, x) => n + f(x.m), 0) * 100) / 100;
  const neg = (n: number) => (n < 0 ? "is-neg" : "");
  const out = (n: number) => (n ? `− ${inr(n)}` : "–");

  return (
    <>
      {!view.expected && !view.error && <div className="alert alert-warn">Expected amounts need a database update. Run <code>supabase/migrations/0031_money_expected.sql</code> in the Supabase SQL editor, then reload.</div>}
      <section className="card ledger-sum v2-sum">
        <div className="ledger-sum-head">
          <h2>All banks</h2>
          {canEdit && !adding && addButton()}
        </div>
        <table className="ledger-table">
          <thead><tr><th scope="col">Bank</th><th scope="col">Bank balance</th><th scope="col">Expenses</th><th scope="col">Actual balance</th><th scope="col" className="v2-soft">Expected income</th><th scope="col" className="v2-soft">Expected expense</th><th scope="col" className="v2-soft">Expected balance</th></tr></thead>
          <tbody>
            {banks.map(({ b, m, tone }) => (
              <tr key={b.id}>
                <th scope="row">{nameCell(b, tone)}</th>
                <td>{balanceCell(b)}</td>
                <td>{out(m.expenses)}</td>
                <td className={`is-left ${neg(m.actual)}`}>{signed(m.actual)}</td>
                <td className="v2-soft">{expectedCell(b, "income", m.moreIn, "sum")}</td>
                <td className="v2-soft">{expectedCell(b, "expense", m.moreOut, "sum")}</td>
                <td className={`v2-soft ${neg(m.expected)}`}>{signed(m.expected)}</td>
              </tr>
            ))}
            {adding && <tr className="bank-new-row"><td colSpan={7}>{newBank}</td></tr>}
          </tbody>
          {banks.length > 1 && (
            <tfoot><tr>
              <th scope="row">Total</th><td>{signed(sum((m) => m.balance))}</td><td>{out(sum((m) => m.expenses))}</td><td className={`is-left ${neg(sum((m) => m.actual))}`}>{signed(sum((m) => m.actual))}</td>
              <td className="v2-soft">{sum((m) => m.moreIn) ? `+ ${inr(sum((m) => m.moreIn))}` : "–"}</td><td className="v2-soft">{out(sum((m) => m.moreOut))}</td><td className={`v2-soft ${neg(sum((m) => m.expected))}`}>{signed(sum((m) => m.expected))}</td>
            </tr></tfoot>
          )}
        </table>
        {archivedRow}
      </section>
      <div className="bank-grid">
        {/* Longest first, as on Money: on a wide screen the columns fill top to bottom. */}
        {[...banks].sort((x, y) => y.rows.length - x.rows.length).map(({ b, m, rows, tone }) => {
          const chosen = rows.filter((l) => picked.has(l.item.id) && !l.skipped);
          const unpaid = chosen.filter((l) => !l.paid);
          const clear = () => pick(chosen.map((l) => l.item.id), false);
          const line = (label: React.ReactNode, value: React.ReactNode, cls = "") => <li className={`v2-row ${cls}`}><span>{label}</span><span className="v2-amt">{value}</span></li>;
          return (
            <section key={b.id} id={`bank-${b.id}`} className={`card bank act-${tone}`}>
              <div className="bank-head">
                <span className={`kit-mono act-${tone}`} aria-hidden>{b.name.trim()[0]?.toUpperCase()}</span>
                <h2>{b.name}</h2>
                <span className="v2-bal">
                  <small>Bank balance{b.balance_at && ` ${DateTime.fromISO(b.balance_at).toFormat("d LLL")}`}{who(b) && `, by ${who(b)}`}</small>
                  <strong className={neg(m.balance)}>{signed(m.balance)}</strong>
                </span>
              </div>
              <ol className="ledger v2-ledger" aria-label={`${b.name} this month`}>
                <li className="v2-row v2-cols" aria-hidden><span>Date</span><span>Expense</span><span>Status</span><span className="v2-amt">Amount</span></li>
                {rows.length === 0 && <li className="v2-row"><span className="muted">No expenses this month.</span></li>}
                {rows.map((l) => (
                  <li key={l.item.id} className={`ledger-row v2-item ${l.paid ? "is-done" : ""} ${l.skipped ? "is-skipped" : ""} ${chosen.includes(l) ? "is-picked" : ""}`}>
                    <label className="v2-pick" title={dueLabel(l)}>
                      <input type="checkbox" aria-label={`Select ${l.item.name}`} disabled={l.skipped} checked={chosen.includes(l)} onChange={(e) => pick([l.item.id], e.target.checked)} />
                      <span className="v2-date">{l.dates.length > 1 ? `${l.dates.length} times` : DateTime.fromISO(l.dates[0]).toFormat("d LLL")}</span>
                    </label>
                    <button className="ledger-what" onClick={() => onOpen(l)}>
                      <span className="ledger-name">{l.item.name}</span>
                    </button>
                    {l.skipped ? <span className="v2-date">Skipped</span> : (
                      <button className={`v2-paid ${l.paid ? "is-on" : ""}`} disabled={!canEdit} aria-pressed={l.paid} aria-label={`${l.item.name}: paid`} title={l.paid ? "Mark not paid" : "Mark paid"} onClick={() => onToggle(l)}>
                        {l.paid && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}Paid
                      </button>
                    )}
                    <span className="v2-amt">{inr(expected(l))}</span>
                  </li>
                ))}
                {chosen.length > 0 && (
                  <li className="v2-picked">
                    <span role="status"><small>{chosen.length} selected</small><strong>{inr(round2(chosen.reduce((n, l) => n + expected(l), 0)))}</strong></span>
                    <button className="btn btn-sm" onClick={clear}>Clear</button>
                    {canEdit && unpaid.length > 0 && <button className="btn btn-sm btn-primary" onClick={async () => { if (await onPaid(unpaid)) clear(); }}>Mark {unpaid.length} paid</button>}
                  </li>
                )}
                {line("Actual balance", signed(m.actual), `v2-close ${neg(m.actual)}`)}
              </ol>
              <ol className="ledger v2-soft" aria-label={`${b.name}, expected`}>
                {line("Expected income", expectedCell(b, "income", m.moreIn, "page"))}
                {line("Expected expense", expectedCell(b, "expense", m.moreOut, "page"))}
                {line("Expected balance", signed(m.expected), neg(m.expected))}
              </ol>
            </section>
          );
        })}
        {strayCard}
      </div>
    </>
  );
}

type ItemFilter = "all" | "income" | "expense" | "fix";
const FREQ_MARK: Record<MoneyFreq, string> = { once: "1", daily: "D", weekly: "W", monthly: "M", yearly: "Y" };
/** What an amount each time comes to in an average month. A one-time item has no monthly weight. */
const perMonth = (amount: number, freq: MoneyFreq) => (freq === "daily" ? (amount * 365) / 12 : freq === "weekly" ? (amount * 52) / 12 : freq === "monthly" ? amount : freq === "yearly" ? amount / 12 : 0);

/**
 * Every income and expense item in the budget in view, whatever the month, drawn rather than described: a bar
 * for how much of the month each one is, a letter for how often, a monogram for its type and its bank. Parts sit
 * under the item that uses them. What a mark means is in its tooltip, and the whole row is read out in words.
 */
function Items({ view, today, canEdit, onOpen, onNew }: { view: MoneyCtx; today: string; canEdit: boolean; onOpen: (id: string) => void; onNew: () => void }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<ItemFilter>("all");
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set()); // groups of one-time items opened to their dates
  type Item = MoneyCtx["items"][number];
  const pct = new Map(view.increases.map((i) => [i.id, Number(i.percent)]));
  const bankAt = new Map(view.banks.map((b, n) => [b.id, { name: b.name, tone: TONES[n % TONES.length] }]));
  // The same colours as in Insights and Setup.
  const typeAt = new Map([...view.types].sort((a, b) => a.kind.localeCompare(b.kind)).map((t, n) => [t.id, { name: t.name, tone: TONES[n % TONES.length] }]));
  const broken = (i: Item) => !i.bank_id || !bankAt.has(i.bank_id) || !i.type_id || !typeAt.has(i.type_id);
  const counts = { all: view.items.length, income: view.items.filter((i) => i.kind === "income").length, expense: view.items.filter((i) => i.kind === "expense").length, fix: view.items.filter(broken).length };
  const parts = partIds(view.items);
  const parentOf = new Map(view.items.flatMap((i) => formulaItems(i.formula).map((id) => [id, i] as const)));
  const thisMonth = new Map(withParts(monthLines(view.items, view.entries, view.increases, today.slice(0, 7))).map((l) => [l.item.id, l]));
  // Each item's figures once: what it comes to each time now, and its weight in an average month.
  const facts = new Map(view.items.map((i) => {
    const ended = !!i.end_date && i.end_date < today;
    const later = i.start_date > today;
    const percent = (i.freq !== "once" && i.increase_id && pct.get(i.increase_id)) || 0;
    const owes = i.loan && !i.formula ? loanNow(i, percent, today).balance : null;
    const amount = i.formula ? thisMonth.get(i.id)?.budget ?? 0 : amountOn(i, later ? i.start_date : ended ? i.end_date! : today, percent);
    // Its other ways count too, each while it runs.
    // A week with several days chosen comes that many times a week.
    const times = (w: { freq: MoneyFreq; weekdays?: number[] | null }) => (w.freq === "weekly" ? Math.max(1, w.weekdays?.length ?? 0) : 1);
    const more = (i.schedules ?? []).reduce((n, s) => n + (s.end_date && s.end_date < today ? 0 : perMonth(Number(s.amount), s.freq) * times(s)), 0);
    const weight = ended || owes === 0 ? more : i.formula ? amount : perMonth(amount, i.freq) * times(i) + more;
    return [i.id, { ended, later, owes, amount, weight }] as const;
  }));
  const text = q.trim().toLowerCase();
  const shown = view.items
    .filter((i) => (filter === "all" ? true : filter === "fix" ? broken(i) : i.kind === filter))
    .filter((i) => !text || i.name.toLowerCase().includes(text));
  const shownIds = new Set(shown.map((i) => i.id));
  const heavy = (a: Item, b: Item) => facts.get(b.id)!.weight - facts.get(a.id)!.weight || a.name.localeCompare(b.name);
  // A part goes under the item that uses it, when that item is in the list too.
  const under = (i: Item, depth: number): { i: Item; depth: number }[] => [{ i, depth }, ...(depth < 6 ? shown.filter((p) => parentOf.get(p.id)?.id === i.id).sort(heavy).flatMap((p) => under(p, depth + 1)) : [])];
  const tops = shown.filter((i) => !parentOf.has(i.id) || !shownIds.has(parentOf.get(i.id)!.id));
  // An average month, by type: what counts is every item that is a line of its own and still running.
  const flow = (kind: MoneyKind) => {
    const live = view.items.filter((i) => i.kind === kind && !parts.has(i.id));
    const ids = [...new Set(live.map((i) => (i.type_id && typeAt.has(i.type_id) ? i.type_id : null)))];
    const segs = ids.map((id) => ({ id, ...(id ? typeAt.get(id)! : { name: "No type", tone: null }), sum: live.filter((i) => (i.type_id && typeAt.has(i.type_id) ? i.type_id : null) === id).reduce((n, i) => n + facts.get(i.id)!.weight, 0) })).filter((x) => x.sum > 0).sort((a, b) => b.sum - a.sum);
    return { segs, total: segs.reduce((n, x) => n + x.sum, 0) };
  };
  const flows = { income: flow("income"), expense: flow("expense") };
  const reach = Math.max(flows.income.total, flows.expense.total, 1);
  const top = { income: Math.max(...view.items.filter((i) => i.kind === "income").map((i) => facts.get(i.id)!.weight), 1), expense: Math.max(...view.items.filter((i) => i.kind === "expense").map((i) => facts.get(i.id)!.weight), 1) };

  // `dated`: a one-time item under its group, named by its date, since the group already says the name.
  const row = ({ i, depth }: { i: Item; depth: number }, dated = false) => {
    const f = facts.get(i.id)!;
    const bank = i.bank_id ? bankAt.get(i.bank_id) : undefined;
    const type = i.type_id ? typeAt.get(i.type_id) : undefined;
    const changes = (i.amount_steps ?? []).length;
    const parent = parentOf.get(i.id);
    const taken = i.loan ? Number(i.loan.principal) : 0;
    const repaid = f.owes !== null && taken > 0 ? Math.max(0, Math.min(1, 1 - f.owes / taken)) : 0;
    const when = f.ended ? "ended" : f.later ? `from ${DateTime.fromISO(i.start_date).toFormat("d LLL yyyy")}` : FREQ_LABELS[i.freq].toLowerCase();
    // The row in words, for a screen reader and for anyone who hovers.
    const words = [
      `${i.name}: ${i.kind === "income" ? "income" : "expense"}, ${i.formula ? `computed, ${thisMonth.has(i.id) ? inr(f.amount) : "nothing"} this month` : `${inr(f.amount)} ${when}`}`,
      f.owes !== null ? (f.owes > 0 ? `loan, ${inr(f.owes)} owed` : "loan, paid off") : "",
      changes ? `${changes} ${changes === 1 ? "change" : "changes"} of amount` : "",
      parent ? `part of ${parent.name}` : "",
      bank ? bank.name : "needs bank", type ? type.name : "needs type",
    ].filter(Boolean).join(", ");
    return (
      <li key={i.id}>
        <button className={`items-row ${f.ended || f.owes === 0 ? "is-ended" : ""} ${depth ? "is-part" : ""}`} style={depth ? { paddingLeft: 16 + depth * 28 } : undefined} aria-label={words} title={words} onClick={() => onOpen(i.id)}>
          {type
            ? <span className={`kit-mono act-${type.tone}`} aria-hidden>{type.name.trim()[0]?.toUpperCase()}</span>
            : <span className="kit-mono is-none items-fix" aria-hidden>?</span>}
          <span className="grow items-what">
            <span className="items-name">{dated ? DateTime.fromISO(i.start_date).toFormat("d LLL yyyy") : i.name}</span>
            {/* How much of an average month this item is, against the largest of its kind. */}
            <span className={`items-bar ${type ? `act-${type.tone}` : "is-none"} ${i.kind === "income" ? "is-in" : ""}`} aria-hidden><span style={{ width: `${f.weight > 0 ? Math.max(3, (f.weight / top[i.kind]) * 100) : 0}%` }} /></span>
          </span>
          <span className="money-amt">
            <strong>{i.formula && !thisMonth.has(i.id) ? "—" : inr(f.amount)}</strong>
            <span className="items-marks" aria-hidden>
              {f.later && <span className="items-from">{DateTime.fromISO(i.start_date).toFormat("d LLL")}</span>}
              {i.formula && <span className="items-mark is-sum">ƒ</span>}
              {f.owes !== null && (
                <svg className="items-ring" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${repaid * 100} 100`} /></svg>
              )}
              {changes > 0 && <svg className="items-steps" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M3 20h6v-6h6V8h6" /></svg>}
              <span className={`items-mark ${f.ended ? "is-off" : ""}`}>{FREQ_MARK[i.freq]}</span>
              {bank ? <span className={`kit-mono is-mini act-${bank.tone}`}>{bank.name.trim()[0]?.toUpperCase()}</span> : <span className="kit-mono is-mini is-none items-fix">?</span>}
            </span>
          </span>
        </button>
      </li>
    );
  };
  // One-time items of one name (an import makes one for each figure of an irregular row) show as one row with
  // their count and total, where the first of them would be; opened, it lists them by date.
  const onceKey = (i: Item) => (i.freq === "once" && !i.formula ? `${i.kind}:${i.name.trim().toLowerCase()}` : null);
  const gathered = (list: { i: Item; depth: number }[]) => {
    const groups = new Map<string, Item[]>();
    for (const { i, depth } of list) { const k = !depth && onceKey(i); if (k) groups.set(k, [...(groups.get(k) ?? []), i]); }
    return list.flatMap((e) => {
      const k = !e.depth && onceKey(e.i);
      const all = k ? groups.get(k)! : [];
      if (!k || all.length < 2) return [row(e)];
      if (all[0] !== e.i) return [];
      const dated = [...all].sort((a, b) => a.start_date.localeCompare(b.start_date));
      return [groupRow(k, dated), ...(unfolded.has(k) ? dated.map((i) => row({ i, depth: 1 }, true)) : [])];
    });
  };
  const groupRow = (k: string, all: Item[]) => {
    const first = all[0];
    const same = <T,>(f: (i: Item) => T) => (all.every((i) => f(i) === f(first)) ? f(first) : null);
    const type = same((i) => i.type_id) ? typeAt.get(first.type_id!) : undefined;
    const bank = same((i) => i.bank_id) ? bankAt.get(first.bank_id!) : undefined;
    const total = all.reduce((n, i) => n + facts.get(i.id)!.amount, 0);
    const weight = all.reduce((n, i) => n + facts.get(i.id)!.weight, 0);
    const open = unfolded.has(k);
    const words = `${first.name}: ${all.length} one-time ${first.kind === "income" ? "incomes" : "expenses"}, ${inr(total)} in all, from ${DateTime.fromISO(all[0].start_date).toFormat("d LLL yyyy")} to ${DateTime.fromISO(all[all.length - 1].start_date).toFormat("d LLL yyyy")}`;
    return (
      <li key={k}>
        <button className="items-row" aria-expanded={open} aria-label={words} title={words} onClick={() => setUnfolded((was) => { const next = new Set(was); if (!next.delete(k)) next.add(k); return next; })}>
          {type
            ? <span className={`kit-mono act-${type.tone}`} aria-hidden>{type.name.trim()[0]?.toUpperCase()}</span>
            : <span className="kit-mono is-none items-fix" aria-hidden>?</span>}
          <span className="grow items-what">
            <span className="items-name">{first.name}</span>
            <span className={`items-bar ${type ? `act-${type.tone}` : "is-none"} ${first.kind === "income" ? "is-in" : ""}`} aria-hidden><span style={{ width: `${weight > 0 ? Math.max(3, (weight / top[first.kind]) * 100) : 0}%` }} /></span>
          </span>
          <span className="money-amt">
            <strong>{inr(total)}</strong>
            <span className="items-marks" aria-hidden>
              <span className="items-mark">×{all.length}</span>
              {bank ? <span className={`kit-mono is-mini act-${bank.tone}`}>{bank.name.trim()[0]?.toUpperCase()}</span> : <span className="kit-mono is-mini is-none items-fix">?</span>}
              <svg className="items-fold" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={open ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} /></svg>
            </span>
          </span>
        </button>
      </li>
    );
  };
  // Closed: past its last date, or a loan paid off. These go in a section of their own, latest to end first.
  const closed = (i: Item) => facts.get(i.id)!.ended || facts.get(i.id)!.owes === 0;
  const lastDay = (i: Item) => i.end_date ?? "";
  const section = (kind: MoneyKind | "closed") => {
    const list = kind === "closed"
      ? tops.filter(closed).sort((a, b) => lastDay(b).localeCompare(lastDay(a)) || a.name.localeCompare(b.name)).flatMap((i) => under(i, 0))
      : tops.filter((i) => i.kind === kind && !closed(i)).sort(heavy).flatMap((i) => under(i, 0));
    if (!list.length) return null;
    return (
      <section key={kind} className="items-kind">
        <h2><span className={`kit-way ${kind === "income" ? "is-in" : kind === "expense" ? "is-out" : ""}`} aria-hidden><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={kind === "income" ? "M12 5v14M6 13l6 6 6-6" : kind === "expense" ? "M12 19V5M6 11l6-6 6 6" : "M5 12h14"} /></svg></span>{kind === "income" ? "Income" : kind === "expense" ? "Expenses" : "Closed"}</h2>
        <ul className="card list items-list">{gathered(list)}</ul>
      </section>
    );
  };

  return (
    <>
      <div className="page-head">
        <h1>Items</h1>
        {canEdit && <button className="btn btn-primary" onClick={onNew}>＋ New item</button>}
      </div>
      {view.items.length > 0 && (
        <section className="card items-flow" aria-label="An average month">
          {(["income", "expense"] as const).map((kind) => (
            <div key={kind} className="sum-row">
              <span>{kind === "income" ? "In" : "Out"}</span>
              {/* One piece a type, as wide as its share of an average month. */}
              <span className="flow-track" role="img" aria-label={`${kind === "income" ? "Income" : "Expenses"} in an average month: ${flows[kind].segs.map((x) => `${x.name} ${inr(Math.round(x.sum))}`).join(", ") || "none"}`}>
                <span style={{ width: `${(flows[kind].total / reach) * 100}%` }}>
                  {flows[kind].segs.map((x) => <i key={x.id ?? "none"} className={x.tone ? `act-${x.tone}` : "is-none"} style={{ flexGrow: x.sum }} title={`${x.name}: ${inr(Math.round(x.sum))}`} />)}
                </span>
              </span>
              <strong>{inr(Math.round(flows[kind].total))}</strong>
            </div>
          ))}
          <p className="ins-key"><span>an average month, a colour a type</span></p>
        </section>
      )}
      <div className="items-filters">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search items by name" />
        <div className="chips" role="group" aria-label="Show">
          {([["all", "All"], ["income", "Income"], ["expense", "Expenses"], ["fix", "To fix"]] as const).filter(([f]) => f !== "fix" || counts.fix > 0).map(([f, label]) => (
            <button key={f} className={`chip chip-sm ${filter === f ? "is-selected" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>{label} <span className="items-count">{counts[f]}</span></button>
          ))}
        </div>
      </div>
      {shown.length === 0
        ? <p className="empty card">{view.items.length === 0 ? "No items yet. An item is one income or expense, with how much and how often." : "Nothing matches."}</p>
        : <>{section("income")}{section("expense")}{section("closed")}</>}
    </>
  );
}

const nameOf = (c: Circle, userId: string, me: string | null) => (userId === me ? "You" : c.circle_members.find((m) => m.user_id === userId)?.email.split("@")[0] ?? "A member");

/**
 * What last month left open, asked about at the top of Money until each one is answered: it was paid or received,
 * it moves into this month, or it is skipped. There is no way to put the card aside.
 */
function CarryOver({ lines, from, into, waiting, onPaid, onMove, onSkip }: {
  lines: Line[]; from: string; into: string; waiting: (l: Line) => boolean;
  onPaid: (l: Line) => Promise<unknown>; onMove: (l: Line) => Promise<unknown>; onSkip: (l: Line) => Promise<unknown>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (l: Line, fn: (l: Line) => Promise<unknown>) => { setBusy(l.item.id); await fn(l); setBusy(null); };
  const sum = (k: MoneyKind) => lines.filter((l) => l.item.kind === k).reduce((n, l) => n + expected(l), 0);
  const toCome = sum("income"), toPay = sum("expense");
  return (
    <section className="card carry" aria-labelledby="carry-title">
      <div className="carry-head">
        <div className="carry-title">
          <h2 id="carry-title">Still open from {from}</h2>
          <p>Settle each one to close {from}: done, moved to {into}, or skipped.</p>
        </div>
        <p className="carry-total">
          {toCome > 0 && <span className="is-in"><strong>+ {inr(toCome)}</strong> to come</span>}
          {toPay > 0 && <span><strong>− {inr(toPay)}</strong> to pay</span>}
        </p>
      </div>
      <ul className="carry-list">
        {lines.map((l) => {
          const income = l.item.kind === "income";
          const due = l.dates[0] ? DateTime.fromISO(l.dates[0]).toFormat("ccc d LLL") : null;
          return (
            <li key={l.item.id} className={income ? "is-in" : "is-out"}>
              <span className="carry-kind" aria-hidden>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d={income ? "M12 5v14M6 13l6 6 6-6" : "M12 19V5M6 11l6-6 6 6"} /></svg>
              </span>
              <span className="carry-what">
                <span className="carry-name">{l.item.name}</span>
                <small>{income ? "Income" : "Expense"}{due ? `, due ${due}` : ""}</small>
              </span>
              <strong className="carry-amt">{income ? "+ " : "− "}{inr(expected(l))}</strong>
              {waiting(l) ? <span className="carry-wait">Move to {into} is waiting for approval</span> : (
                <span className="carry-acts" role="group" aria-label={`Settle ${l.item.name}`}>
                  <button className="carry-act is-done" disabled={busy !== null} onClick={() => run(l, onPaid)}>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                    {income ? "Received" : "Paid"}
                  </button>
                  <button className="carry-act" disabled={busy !== null} onClick={() => run(l, onMove)}>Move to {into}</button>
                  <button className="carry-act is-skip" disabled={busy !== null} onClick={() => run(l, onSkip)}>Skip</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A circle's open requests: each waits for every other member to approve, or has been rejected with a reason. */
function Requests({ ctx, money, scope, canEdit, onAgain }: { ctx: PlannerCtx; money: MoneyCtx; scope: Circle; canEdit: boolean; onAgain: (p: Proposal) => void }) {
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const list = money.proposals.filter((p) => p.circle_id === scope.id);
  if (!list.length) return null;
  const me = ctx.userId;
  const isAdmin = scope.owner_id === me;

  const run = async (fn: string, args: Record<string, unknown>, said: (result: unknown) => string) => {
    setBusy(true);
    const { data, error } = await ctx.supabase.rpc(fn, args);
    setBusy(false);
    if (error) return ctx.toast("error", error.message);
    setRejecting(null);
    setReason("");
    await money.reload();
    ctx.toast("ok", said(data));
  };
  const approve = (p: Proposal) => run("money_decide", { p_proposal: p.id, p_approve: true }, (r) => (r === "approved" ? "Approved. It is now in the budget" : "Approved. Waiting for the others"));
  const withdraw = (p: Proposal) => run("money_withdraw", { p_proposal: p.id }, () => "Request withdrawn");

  return (
    <section className="stack">
      <div className="page-head"><h2>Requests</h2></div>
      <ul className="card list">
        {list.map((p) => {
          const item = money.items.find((i) => i.id === p.item_id);
          const mine = p.created_by === me;
          const waiting = waitingOn(p, scope.circle_members, money.approvals);
          const amount = p.payload.amount != null ? Number(p.payload.amount) : null;
          const was = item && amount !== null && Number(item.amount) !== amount ? `${inr(Number(item.amount))} to ` : "";
          return (
            <li key={p.id} className="list-row">
              <span className="grow">
                <strong>{p.action === "add" ? "Add" : p.action === "change" ? "Change" : "Delete"} {p.payload.name ?? item?.name ?? "an item"}</strong>
                {amount !== null && <span className="muted"> · {was}{inr(amount)}{p.payload.freq ? `, ${FREQ_LABELS[p.payload.freq].toLowerCase()}` : ""}</span>}
                <br />
                <span className={p.status === "rejected" ? "overdue-label" : "muted"}>
                  {p.status === "rejected"
                    ? `Rejected: ${p.reason ?? "no reason given"}`
                    : `Asked by ${nameOf(scope, p.created_by, me).replace("You", "you")}. Waiting for ${waiting.map((id) => nameOf(scope, id, me).replace("You", "you")).join(", ") || "nobody"}.`}
                </span>
              </span>
              <span className="row-actions">
                {p.status === "pending" && !mine && canEdit && me && waiting.includes(me) && (
                  <>
                    <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => approve(p)}>Approve</button>
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setRejecting(p.id); setReason(""); }}>Reject</button>
                  </>
                )}
                {p.status === "rejected" && !mine && isAdmin && <button className="btn btn-sm" disabled={busy} onClick={() => approve(p)}>Approve anyway</button>}
                {p.status === "rejected" && mine && p.action !== "delete" && <button className="btn btn-sm" onClick={() => onAgain(p)}>Change and send again</button>}
                {mine && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => withdraw(p)}>Withdraw</button>}
              </span>
              {rejecting === p.id && (
                <form className="confirm-box" onSubmit={(e) => { e.preventDefault(); run("money_decide", { p_proposal: p.id, p_approve: false, p_reason: reason }, () => "Rejected. It goes back to the person who asked"); }}>
                  <label className="field"><span>Why are you rejecting it?</span><input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
                  <div className="row">
                    <button className="btn btn-danger" disabled={busy || !reason.trim()}>Reject it</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setRejecting(null)}>Cancel</button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The Money side. `v2`: the new one, with only Banks (counted its own way) and the same Year. */
export default function MoneyView({ ctx, money, circles, openItem, v2 = false }: { v2?: boolean; ctx: PlannerCtx; money: MoneyCtx; circles: Circle[]; openItem?: MoneyItem | null }) {
  const [tab, setTab] = useState<Tab>(v2 ? "banks" : "month");
  const tabs = v2 ? TABS_V2 : TABS;
  const [panel, setPanel] = useState<PanelState>(null);
  const [formKind, setFormKind] = useState<MoneyKind>("expense"); // what the open item form is set to, for the panel's title
  // The month on show follows the calendar until one is picked by hand.
  const [picked, setPicked] = useState<string | null>(null);
  const nowYm = todayISO(ctx.tz).slice(0, 7);
  const ym = picked ?? nowYm;
  // The year starts at the current month until it is moved by hand.
  const [yearPick, setYearPick] = useState<string | null>(null);
  // How big the year table and the bank pages are drawn, each kept per device.
  const yearZoom = useZoom("money-year-zoom");
  // Whether the year shows items with nothing in its months. Kept per device.
  const [yearAll, setYearAll] = useState(false);
  useEffect(() => { try { setYearAll(localStorage.getItem("money-year-all") === "1"); } catch {} }, []);
  const showAll = (on: boolean) => { setYearAll(on); try { localStorage.setItem("money-year-all", on ? "1" : "0"); } catch {} };
  const banksZoom = useZoom("money-banks-zoom");
  const yearFrom = yearPick ?? nowYm;

  // Whose budget is showing: mine, or one circle's that has a family plan.
  const [scopeId, setScopeId] = useState<string | null>(null);
  const families = circles.filter((c) => money.family.includes(c.id));
  const scope = families.find((c) => c.id === scopeId) ?? null;
  const sid = scope?.id ?? null;
  const canEdit = !scope || canAdd(scope, ctx.userId); // a viewer reads a shared budget and changes nothing
  // Everything below reads this: the budget in view only.
  const view = useMemo(() => {
    const here = <T extends { circle_id?: string | null }>(rows: T[]) => rows.filter((r) => (r.circle_id ?? null) === sid);
    return { ...money, banks: here(money.banks), types: here(money.types), increases: here(money.increases), people: here(money.people), items: here(money.items) };
  }, [money, sid]);
  const lines = useMemo(() => monthLines(view.items, view.entries, view.increases, ym), [view, ym]);
  // An item picked in search: show its budget and open it.
  useEffect(() => {
    if (!openItem) return;
    setScopeId(openItem.circle_id ?? null);
    setPanel({ kind: "item", id: openItem.id });
  }, [openItem]);

  // Every member of the circle is a family person without being typed in. Whoever opens the budget first adds the missing ones.
  const { supabase } = ctx;
  const { people, reload } = money;
  useEffect(() => {
    if (!scope || !canAdd(scope, ctx.userId)) return;
    const missing = scope.circle_members.filter((m) => isCurrent(m) && !people.some((p) => p.circle_id === scope.id && p.member_id === m.user_id));
    if (!missing.length) return;
    supabase.from("money_people")
      .upsert(missing.map((m) => ({ circle_id: scope.id, member_id: m.user_id, name: m.email.split("@")[0], relationship: "Member" })), { onConflict: "circle_id,member_id", ignoreDuplicates: true })
      .then(({ error }: { error: unknown }) => { if (!error) reload(); });
  }, [scope, people, supabase, reload, ctx.userId]);

  if (money.status !== "on") {
    return (
      <main className="main">
        <section className="content">
          {money.status === "off" ? <MoneyGate ctx={ctx} money={money} v2={v2} /> : (
            <div className="page">
              <div className="page-head"><h1>Money</h1></div>
              <div className="alert alert-warn">Money needs a database update before it can be used here. Run <code>supabase/migrations/0015_money.sql</code> in the Supabase SQL editor, then reload.</div>
            </div>
          )}
        </section>
      </main>
    );
  }

  const income = totals(lines, "income");
  const spend = totals(lines, "expense");
  const bankAt = new Map(view.banks.map((b, n) => [b.id, { name: b.name, tone: TONES[n % TONES.length] }]));
  const typeName = new Map(view.types.map((t) => [t.id, t.name]));
  // Under a line's name: its bank as the coloured letter it has everywhere else, then its type.
  const meta = (l: Line) => {
    const bank = l.item.bank_id ? bankAt.get(l.item.bank_id) : undefined;
    const type = l.item.type_id ? typeName.get(l.item.type_id) : undefined;
    if (!bank && !type) return null;
    return <>{bank && <span className={`kit-mono is-mini act-${bank.tone}`} title={bank.name} aria-label={bank.name}>{bank.name.trim()[0]?.toUpperCase()}</span>}{type ?? bank?.name}</>;
  };
  const scale = Math.max(income.budget, spend.budget, 1);
  // One row of the month's summary: a track as long as the budget, solid for what has already moved.
  const flow = (label: string, t: typeof income, cls: string, done: string) => (
    <div className={`sum-row ${cls}`}>
      <span>{label}</span>
      <span className="sum-track" style={{ width: `${Math.max(3, (t.budget / scale) * 100)}%` }} role="img" aria-label={`${inr(t.actual)} ${done} of ${inr(t.budget)}`}>
        <span style={{ width: `${t.budget > 0 ? Math.min(100, (t.actual / t.budget) * 100) : 0}%` }} />
      </span>
      <strong>{inr(t.budget)}</strong>
    </div>
  );
  // A section's heading: its name, a dot a line (filled once paid or received), and the button that adds one.
  // A type keeps the colour it has on Setup and Insights.
  const typeAt = new Map([...view.types].sort((a, b) => a.kind.localeCompare(b.kind)).map((t, n) => [t.id, { name: t.name, tone: TONES[n % TONES.length] as string | null, place: t.sort_order ?? null }]));
  const groupBy = (id: string | null) => (id ? typeAt.get(id) : undefined) ?? { name: id ? "A removed type" : "No type", tone: null, place: null };
  // Inside a type's group the type is already said: only the bank is left to show.
  const bankOnly = (l: Line) => {
    const bank = l.item.bank_id ? bankAt.get(l.item.bank_id) : undefined;
    return bank ? <><span className={`kit-mono is-mini act-${bank.tone}`} aria-hidden>{bank.name.trim()[0]?.toUpperCase()}</span>{bank.name}</> : null;
  };
  const head = (title: string, kind: MoneyKind) => {
    const own = lines.filter((l) => l.item.kind === kind);
    const live = own.filter((l) => !l.skipped);
    const done = live.filter((l) => l.paid).length;
    const word = kind === "expense" ? "paid" : "received";
    const day = sharedDay(own);
    return (
      <div className="page-head line-head">
        <h2>{title}</h2>
        {/* A dot a line while they can be counted at a glance; past that, a bar and the count. */}
        {own.length > 0 && own.length <= 12 && <span className="bank-dots" role="img" aria-label={`${done} of ${live.length} ${word}`}>{inOrder(own).map((l) => <i key={l.item.id} className={l.paid ? "is-paid" : l.skipped ? "is-skipped" : ""} />)}</span>}
        {own.length > 12 && <span className="line-progress" role="img" aria-label={`${done} of ${live.length} ${word}`}><span className="line-progress-track"><span style={{ width: `${live.length ? (done / live.length) * 100 : 0}%` }} /></span>{done}/{live.length}</span>}
        {day && <span className="line-day">all on {DateTime.fromISO(day).toFormat("d LLL")}</span>}
        {canEdit && <button className="btn btn-sm" aria-label={`Add ${kind === "expense" ? "an expense" : "an income"}`} onClick={() => setPanel({ kind: "item", as: kind })}>＋</button>}
      </div>
    );
  };
  const left = income.budget - spend.budget;
  const next = shiftMonth(nowYm, 1);

  // A private month is planned when I say so. A shared month, when every owner and member has said so.
  const approvers = scope ? scope.circle_members.filter((m) => m.role !== "viewer" && isCurrent(m)) : [];
  const marked = (month: string) => money.months.filter((x) => x.month === month && x.circle_id === sid).map((x) => x.user_id);
  const iMarked = (month: string) => marked(month).includes(ctx.userId ?? "");
  const isPlanned = (month: string) => (scope ? approvers.every((m) => marked(month).includes(m.user_id)) : iMarked(month));
  const notYet = scope ? approvers.filter((m) => !marked(ym).includes(m.user_id)).map((m) => nameOf(scope, m.user_id, ctx.userId).replace("You", "you")) : [];

  const write = async (q: PromiseLike<{ error: { message: string; code?: string } | null }>, done: string) => {
    const { error } = await q;
    if (error && error.code !== "23505") return ctx.toast("error", `Couldn’t save: ${error.message}`);
    await money.reload();
    ctx.toast("ok", done);
    return true;
  };
  // Each line of a rearranged list is given its place. A place belongs to the item, so it holds in every month.
  // shortcut: one request a line, fine for a list of a few dozen; make it one database function if lists grow long.
  const reorder = async (ids: string[]) => {
    const res = await Promise.all(ids.map((id, i) => supabase.from("money_items").update({ sort_order: i }).eq("id", id)));
    const failed = res.find((r) => r.error)?.error;
    if (failed) ctx.toast("error", `Couldn’t save the order: ${failed.message}`);
    await money.reload();
  };
  const onReorder = canEdit && money.ordering ? reorder : undefined;
  // The same for whole groups: each type is given its place, and its items go with it.
  const reorderTypes = async (ids: string[]) => {
    const res = await Promise.all(ids.map((id, i) => supabase.from("money_types").update({ sort_order: i }).eq("id", id)));
    const failed = res.find((r) => r.error)?.error;
    if (failed) ctx.toast("error", `Couldn’t save the order: ${failed.message}`);
    await money.reload();
  };
  const onTypeOrder = canEdit && money.typeOrdering ? reorderTypes : undefined;
  const togglePaid = (l: Line) => {
    const word = l.item.kind === "expense" ? "paid" : "received";
    return write(supabase.from("money_entries").upsert({ item_id: l.item.id, month: `${ym}-01`, paid_at: l.paid ? null : new Date().toISOString() }), l.paid ? `${l.item.name} marked not ${word}` : `${l.item.name} ${word}`);
  };
  /** Several expenses marked paid in one save: all of them, or none. */
  const payAll = async (ls: Line[]) => {
    const paid_at = new Date().toISOString();
    return !!(await write(supabase.from("money_entries").upsert(ls.map((l) => ({ item_id: l.item.id, month: `${ym}-01`, paid_at }))), ls.length === 1 ? `${ls[0].item.name} paid` : `${ls.length} items paid`));
  };
  const setPlanned = (on: boolean) => {
    if (on) return write(supabase.from("money_months").insert({ month: `${ym}-01`, ...(money.shared ? { circle_id: sid } : {}) }), `${monthLabel(ym)} marked as planned`);
    const mine = supabase.from("money_months").delete().eq("month", `${ym}-01`).eq("user_id", ctx.userId ?? "");
    return write(!money.shared ? mine : sid ? mine.eq("circle_id", sid) : mine.is("circle_id", null), `${monthLabel(ym)} reopened`);
  };

  // Last month's open lines, asked of those who can change the budget in view.
  const lastYm = shiftMonth(nowYm, -1);
  const lastName = monthLabel(lastYm).split(" ")[0];
  const nowName = monthLabel(nowYm).split(" ")[0];
  const open = canEdit ? carryOver(view.items, view.entries, view.increases, nowYm) : [];
  const settleLast = (l: Line, fields: { paid_at: string } | { skipped: true }, done: string) => write(supabase.from("money_entries").upsert({ item_id: l.item.id, month: `${lastYm}-01`, ...fields }), done);
  // A one-time item moves by its date. A repeating one keeps its rhythm: last month is skipped, and a one-time item carries what was due.
  // In a shared budget the new date or the new item is a request like any other; the skip is not.
  const moveOn = async (l: Line) => {
    const today = todayISO(ctx.tz);
    const once = l.item.freq === "once";
    const row: Partial<MoneyItem> = { ...l.item, start_date: today };
    delete row.id;
    delete row.circle_id;
    const next = once ? row : carried(l, lastYm, today);
    const res = scope
      ? await supabase.rpc("money_propose", { p_circle: scope.id, p_action: once ? "change" : "add", p_item: once ? l.item.id : null, p_payload: next })
      : once ? await supabase.from("money_items").update({ start_date: today }).eq("id", l.item.id) : await supabase.from("money_items").insert(next);
    if (res.error) return ctx.toast("error", `Couldn’t move it: ${res.error.message}`);
    if (!once) {
      const skip = await supabase.from("money_entries").upsert({ item_id: l.item.id, month: `${lastYm}-01`, skipped: true });
      if (skip.error) return ctx.toast("error", `Couldn’t skip ${lastName}: ${skip.error.message}`);
    }
    await money.reload();
    ctx.toast("ok", res.data === "pending" ? `Sent to ${scope!.name} for approval` : `${l.item.name} moved to ${nowName}`);
  };
  const moveAsked = (l: Line) => money.proposals.some((p) => p.status === "pending" && p.action === "change" && p.item_id === l.item.id && p.payload.start_date?.slice(0, 7) === nowYm);

  // What sits in the middle of the bar: the month and its arrows, or on the year tab the twelve months and theirs.
  // A month in the bar: its name, with the year small beneath. `long` spells the month out where there is room.
  const stamp = (m: string, long = false) => {
    const d = DateTime.fromISO(`${m}-01`);
    return <span className="range-end">{long ? <><span className="yr-wide">{d.toFormat("LLLL")}</span><span className="yr-narrow">{d.toFormat("LLL")}</span></> : d.toFormat("LLL")}<small>{d.toFormat("yyyy")}</small></span>;
  };
  const monthMid = (
    <>
      <div className="toolbar-group">
        <button className="btn" onClick={() => setPicked(shiftMonth(ym, -1))} aria-label="Previous month">‹</button>
        <button className="btn" onClick={() => setPicked(shiftMonth(ym, 1))} aria-label="Next month">›</button>
      </div>
      <h1 className="toolbar-title" aria-label={monthLabel(ym)}>
        {/* As on the Time side: the year small under the month, so the bar keeps its width from month to month. */}
        <MonthPicker month={ym} now={nowYm} onPick={(m) => setPicked(m === nowYm ? null : m)} className="heading-pick range-pick" label={`${monthLabel(ym)}, choose a month`}>{stamp(ym, true)}<span className="heading-caret" aria-hidden>▾</span></MonthPicker>
      </h1>
      {ym !== nowYm && <button className="btn btn-sm" onClick={() => setPicked(null)}><span className="yr-wide">This month</span><span className="yr-narrow">Now</span></button>}
      {tab === "banks" && <ZoomButtons z={banksZoom} what="Banks" />}
    </>
  );
  const yearMid = (
    <>
      <div className="toolbar-group">
        <button className="btn" onClick={() => setYearPick(shiftMonth(yearFrom, -12))} aria-label="Previous 12 months">‹</button>
        <button className="btn" onClick={() => setYearPick(shiftMonth(yearFrom, 12))} aria-label="Next 12 months">›</button>
      </div>
      <h1 className="toolbar-title" aria-label={`${monthLabel(yearFrom)} to ${monthLabel(shiftMonth(yearFrom, 11))}`}>
        {/* The month picked starts the twelve. */}
        <MonthPicker month={yearFrom} now={nowYm} onPick={(m) => setYearPick(m === nowYm ? null : m)} className="heading-pick range-pick" label={`${monthLabel(yearFrom)} to ${monthLabel(shiftMonth(yearFrom, 11))}, choose the first month`}>{stamp(yearFrom)}<span aria-hidden>–</span>{stamp(shiftMonth(yearFrom, 11))}<span className="heading-caret" aria-hidden>▾</span></MonthPicker>
      </h1>
      {yearFrom !== nowYm && <button className="btn btn-sm" onClick={() => setYearPick(null)}><span className="yr-wide">This month</span><span className="yr-narrow">Now</span></button>}
      {/* Every item, also those with nothing in these twelve months, so a month can be filled in from its row. */}
      {/* A table of rows, the middle one dashed: an item with nothing in these months. It fills in when shown. */}
      <button className="btn yr-all" aria-pressed={yearAll} aria-label="Show every item" title={yearAll ? "Showing every item. Click to hide items with nothing in these months" : "Show every item, also those with nothing in these months"} onClick={() => showAll(!yearAll)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <rect x="3.5" y="4" width="17" height="4" rx="1.5" />
          <rect className="yr-all-ghost" x="3.5" y="10" width="17" height="4" rx="1.5" strokeDasharray="2.6 2.4" />
          <rect x="3.5" y="16" width="17" height="4" rx="1.5" />
        </svg>
      </button>
      <ZoomButtons z={yearZoom} what="Table" />
    </>
  );

  // A line opened from the year is of the month clicked, not the month on show.
  const lineYm = (panel?.kind === "line" && panel.ym) || ym;
  const panelLine = panel?.kind === "line" ? withParts(lineYm === ym ? lines : monthLines(view.items, view.entries, view.increases, lineYm)).find((l) => l.item.id === panel.id) : undefined;
  const panelItem = panel?.kind === "item" && panel.id ? view.items.find((i) => i.id === panel.id) : undefined;
  const panelCopy = panel?.kind === "item" && panel.copy ? view.items.find((i) => i.id === panel.copy) : undefined;
  const close = () => setPanel(null);
  const openLine = (l: Line) => setPanel({ kind: "line", id: l.item.id });
  const pick = (id: string | null) => { setScopeId(id); setPanel(null); };

  const tabStrip = (
    <div className="view-toggle money-tabs" role="group" aria-label="Money section">
      {tabs.map((t) => <button key={t.value} data-label={t.label} className={tab === t.value ? "is-active" : ""} aria-pressed={tab === t.value} onClick={() => setTab(t.value)}>{t.label}</button>)}
    </div>
  );
  const scopeBar = families.length > 0 && (
    <div className="scope-bar" role="group" aria-label="Whose budget">
      <button className={`chip ${!scope ? "is-selected" : ""}`} aria-pressed={!scope} onClick={() => pick(null)}>Mine</button>
      {families.map((c) => <button key={c.id} className={`chip ${scope?.id === c.id ? "is-selected" : ""}`} aria-pressed={scope?.id === c.id} onClick={() => pick(c.id)}>{c.name}</button>)}
      {scope && !canEdit && <span className="hint" style={{ margin: 0 }}>You are a viewer here: you can look, not change.</span>}
    </div>
  );

  return (
    <>
      {canEdit && (
        <button className="btn btn-primary btn-add" onClick={() => setPanel({ kind: "item" })}>
          <svg className="add-plus" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
          <span className="add-text">Add income or expense</span>
        </button>
      )}

      <main className={`main ${panel ? "has-panel" : ""}`}>
        <section className="content">
          <div className="page is-wide">
            {/* One bar on every tab, laid out as on the Time side: arrows and the months on show, then the sections at the right end
                (on a phone, one button that opens their list). Whose budget sits on its own line under it. */}
            <div className="toolbar yr-bar">
              {tab === "year" ? yearMid : tab === "month" || tab === "banks" || tab === "insights" ? monthMid : null}
              <div className="yr-wide yr-section">{tabStrip}</div>
              <div className="yr-narrow yr-pick yr-section" aria-label="Money section"><Select id="money-section" value={tab} options={tabs} onChange={(v) => setTab(v as Tab)} /></div>
            </div>
            {scopeBar}
            {money.error && <div className="alert alert-error" role="alert">Couldn’t load your budget: {money.error}. <button className="link" onClick={() => money.reload()}>Retry</button></div>}

            {!v2 && open.length > 0 && (
              <CarryOver lines={open} from={lastName} into={nowName} waiting={moveAsked}
                onPaid={(l) => settleLast(l, { paid_at: new Date().toISOString() }, `${l.item.name} ${l.item.kind === "expense" ? "paid" : "received"}`)}
                onMove={moveOn} onSkip={(l) => settleLast(l, { skipped: true }, `${l.item.name} skipped for ${lastName}`)} />
            )}

            {tab === "month" && (
              <div className="month-cols">
                {/* On a wide screen: where the month stands and its income at the side, the expenses taking the rest. */}
                <div className="month-side">
                <section className={`card month-sum ${left < 0 ? "is-short" : ""}`}>
                  <p className="sum-left"><strong>{left < 0 ? "− " : ""}{inr(Math.abs(left))}</strong> {left < 0 ? "short" : "left"}</p>
                  {flow("In", income, "is-in", "received")}
                  {flow("Out", spend, "is-out", "paid")}
                  <p className="ins-key"><span><i className="is-paid" />done</span><span><i className="is-plan" />still to come</span></p>
                </section>

                {isPlanned(ym) ? (
                  <p className="money-plan"><span className="plan-pill is-on">✓ Planned{scope ? " by everyone" : ""}</span>{canEdit && <button className="link" onClick={() => setPlanned(false)}>Reopen</button>}</p>
                ) : iMarked(ym) ? (
                  <p className="money-plan"><span className="plan-pill">✓ You</span><span className="muted">Waiting for {notYet.join(", ")}</span><button className="link" onClick={() => setPlanned(false)}>Undo</button></p>
                ) : ym > nowYm && canEdit ? (
                  <p className="money-plan"><button className="btn" disabled={!lines.length} onClick={() => setPlanned(true)}>Mark {monthLabel(ym).split(" ")[0]} as planned</button>{scope && <span className="muted">Everyone in {scope.name} marks it</span>}</p>
                ) : ym === nowYm && !isPlanned(next) && view.items.length > 0 ? (
                  <p className="money-plan"><button className="chip chip-dashed" onClick={() => setPicked(next)}>Plan {monthLabel(next).split(" ")[0]}</button></p>
                ) : null}

                {scope && <Requests ctx={ctx} money={money} scope={scope} canEdit={canEdit} onAgain={(p) => setPanel({ kind: "item", id: p.item_id ?? undefined, again: p })} />}

                {head("Income", "income")}
                <Lines onReorder={onReorder} groupBy={groupBy} lines={lines.filter((l) => l.item.kind === "income")} meta={new Set(lines.filter((l) => l.item.kind === "income").map((l) => l.item.type_id)).size > 1 ? bankOnly : meta} onToggle={togglePaid} onOpen={openLine} locked={!canEdit} empty={`No income in ${monthLabel(ym)}.`} />
                </div>
                <div className="month-main">
                {head("Expenses", "expense")}
                <Lines onReorder={onReorder} groupBy={groupBy} lines={lines.filter((l) => l.item.kind === "expense")} meta={new Set(lines.filter((l) => l.item.kind === "expense").map((l) => l.item.type_id)).size > 1 ? bankOnly : meta} onToggle={togglePaid} onOpen={openLine} locked={!canEdit} empty={`No expenses in ${monthLabel(ym)}.`} />
                </div>
              </div>
            )}

            {tab === "year" && (
              <>
                <Year view={view} from={yearFrom} nowYm={nowYm} canEdit={canEdit} all={yearAll} groupBy={groupBy} onReorder={onReorder} zoom={yearZoom.zoom} who={ctx.userId} onTypeOrder={onTypeOrder}
                  onLine={(id, m) => setPanel({ kind: "line", id, ym: m })} onItem={(id) => setPanel({ kind: "item", id })}
                  onAdd={(m, kind) => setPanel({ kind: "item", as: kind, date: m === nowYm ? todayISO(ctx.tz) : `${m}-01` })}
                  // A month of an item's own row adds a one-time entry to that item; a loan or a computed item has no such entries, so it just opens.
                  onAddTo={(id, m) => { const i = view.items.find((x) => x.id === id); setPanel(!view.schedules || i?.loan || i?.formula ? { kind: "item", id } : { kind: "item", id, addOn: m === nowYm ? todayISO(ctx.tz) : `${m}-01` }); }} />
                <p className="ins-key yr-key"><span><i className="is-paid" />done</span><span><i className="is-plan" />still to come</span><span><i className="is-spill" />overdue</span></p>
              </>
            )}

            {tab === "items" && <Items view={view} today={todayISO(ctx.tz)} canEdit={canEdit} onOpen={(id) => setPanel({ kind: "item", id })} onNew={() => setPanel({ kind: "item" })} />}

            {tab === "banks" && (
              <div className="banks-zoom" style={{ zoom: banksZoom.zoom }}>
                {v2 ? <BanksV2 key={ym} ym={ym} ctx={ctx} scope={scope} view={view} lines={lines} canEdit={canEdit} who={(b) => (scope ? nameOf(scope, b.user_id ?? "", ctx.userId).replace("You", "you") : "")} onToggle={togglePaid} onPaid={payAll} onOpen={openLine} />
                  : <Banks ctx={ctx} scope={scope} view={view} lines={lines} canEdit={canEdit} who={(b) => (scope ? nameOf(scope, b.user_id ?? "", ctx.userId).replace("You", "you") : "")} onToggle={togglePaid} onOpen={openLine} />}
              </div>
            )}

            {tab === "insights" && (
              <>
                <Insights lines={lines} view={view} ym={ym} today={todayISO(ctx.tz)} />
              </>
            )}

            {tab === "setup" && <MoneySetup ctx={ctx} money={view} scope={scope} canEdit={canEdit} circles={circles} />}
          </div>
        </section>
        {panel && (
          <Panel title={panel.kind === "line" ? monthLabel(lineYm) : `${panelItem ? "Edit" : "New"} ${formKind} item`} onClose={close}>
            {panel.kind === "line"
              ? panelLine ? <MoneyLineForm key={`${panelLine.item.id}-${lineYm}-${panelLine.paid}-${panelLine.skipped}-${panelLine.actual}-${panelLine.budget}`} ctx={ctx} money={money} line={panelLine} ym={lineYm} single={v2} shared={!!scope} canEdit={canEdit} onEditItem={() => setPanel({ kind: "item", id: panelLine.item.id })} onDone={close} /> : <p className="muted">This item is not in {monthLabel(lineYm)}.</p>
              : <MoneyItemForm key={panel.again?.id ?? (panel.id && `${panel.id}-${panel.addOn ?? ""}`) ?? (panel.copy ? `copy-${panel.copy}` : `new-${panel.as}-${panel.date}-${sid}`)} date={panel.date} ctx={ctx} money={view} scope={scope} canEdit={canEdit} existing={panelItem} again={panel.again} copy={panelCopy} addOn={panel.addOn} kind={panel.as} onKind={setFormKind}
                  onCopy={panelItem ? () => setPanel({ kind: "item", copy: panelItem.id }) : undefined} onDone={close} />}
          </Panel>
        )}
      </main>
    </>
  );
}
