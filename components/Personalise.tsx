"use client";
import { useEffect, useRef, useState } from "react";
import { applyTheme, clockOf, dialPoint, hourAt, partOfDay, previewHour, readTheme, saveSkyHour, saveTheme, SKY_RING, skyColorAt, themeAt, type ThemeMode } from "@/lib/theme";

const DIAL = 240; // px across
const KNOB_R = DIAL / 2 - 14; // the knob rides the middle of the ring

const MODES: { mode: ThemeMode; label: string; hint: string }[] = [
  { mode: "auto", label: "Auto", hint: "Light by day, dark by night" },
  { mode: "light", label: "Light", hint: "Always light" },
  { mode: "grey", label: "Grey", hint: "Between the two" },
  { mode: "dark", label: "Dark", hint: "Always dark" },
];

/**
 * How the planner looks on this device, in two parts.
 *   Theme: the page itself (cards, text, buttons) in Auto, Light, Grey or Dark.
 *   Background: the sky behind it. It keeps the real time, or is held at an hour turned on the dial. The dial is the
 *   day: midnight at the bottom, sunrise on the left, noon at the top, sunset on the right, its ring painted in the
 *   sky's own colours. Turning it moves the sky behind the page at once; "Lock this sky" keeps it, and closing
 *   without locking puts it back. The dial never changes the theme.
 */
export default function Personalise({ onClose, onSaved }: { onClose: () => void; onSaved: (text: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const dial = useRef<HTMLDivElement>(null);
  const now = () => { const d = new Date(); return Math.round((d.getHours() + d.getMinutes() / 60) * 4) / 4 % 24; };
  const [mode, setMode] = useState<ThemeMode>("auto");
  const [held, setHeld] = useState<number | null>(null); // the hour the sky is locked at, or null: it keeps the real time
  const [hour, setHour] = useState(12);
  const [moved, setMoved] = useState(false); // the dial shows an hour that is not saved
  const dragging = useRef(false);

  useEffect(() => {
    const t = readTheme();
    setMode(t.mode);
    setHeld(t.skyHour);
    setHour(t.skyHour ?? now());
    ref.current?.showModal();
    return () => applyTheme(); // whatever was previewed and not locked goes back
  }, []);

  const pick = (m: ThemeMode) => {
    saveTheme(m);
    setMode(m);
    // The page takes the theme now; a sky being previewed on the dial stays where it is until locked or put back.
    document.documentElement.dataset.theme = m === "auto" ? themeAt(new Date().getHours() + new Date().getMinutes() / 60) : m;
    if (m !== mode) onSaved(`${MODES.find((x) => x.mode === m)!.label} theme on`);
  };
  function lock() {
    saveSkyHour(hour);
    applyTheme();
    setHeld(hour);
    setMoved(false);
    onSaved(`Background sky locked at ${clockOf(hour)}`);
  }
  function follow() {
    saveSkyHour(null);
    applyTheme();
    setHeld(null);
    setMoved(false);
    setHour(now());
    onSaved("Background sky follows the clock again");
  }
  const current = useRef(hour); // the hour as last turned, so keys pressed in quick succession build on each other
  current.current = hour;
  const turn = (h: number) => { current.current = h; setHour(h); setMoved(true); previewHour(h); };
  const fromPointer = (e: React.PointerEvent) => {
    const r = dial.current!.getBoundingClientRect();
    turn(hourAt(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)));
  };
  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 0.25, ArrowUp: 0.25, ArrowLeft: -0.25, ArrowDown: -0.25, PageUp: 1, PageDown: -1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    turn((current.current + step + 24) % 24);
  };

  const knob = dialPoint(hour, KNOB_R);
  const day = themeAt(hour) === "light"; // the sun is up: the knob is the sun, the face reads dark on light
  const shown = moved ? "Preview" : held !== null ? "Locked" : "Now";

  return (
    <dialog ref={ref} className="personal" aria-labelledby="personal-title" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="personal-head">
        <h2 id="personal-title">Personalisation</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => ref.current?.close()}>✕</button>
      </div>

      <h3 className="personal-sub">Theme<span>Cards, text and buttons</span></h3>
      <div className="personal-modes" role="radiogroup" aria-label="Theme on this device">
        {MODES.map((m) => (
          <button key={m.mode} type="button" role="radio" aria-checked={mode === m.mode} className={`theme-tile ${mode === m.mode ? "is-active" : ""}`} onClick={() => pick(m.mode)}>
            <span className={`theme-sky sky-${m.mode === "auto" ? "system" : m.mode}`} aria-hidden />
            <span className="theme-tile-label">{m.label}</span>
            <span className="theme-tile-hint">{m.hint}</span>
          </button>
        ))}
      </div>

      <div className="personal-dial-wrap">
        <h3 className="personal-sub">Background<span>{held === null ? "The sky keeps the real time" : `The sky is held at ${clockOf(held)}`}</span></h3>
        <p className="personal-lead">Turn the ring to move the sky behind the page to any hour. Lock the one you like.</p>
        <div
          ref={dial} className="sky-dial" style={{ width: DIAL, height: DIAL }}
          role="slider" tabIndex={0} aria-label="Hour of the sky" aria-valuemin={0} aria-valuemax={23.75} aria-valuenow={hour} aria-valuetext={`${clockOf(hour)}, ${partOfDay(hour)}`}
          onKeyDown={keys}
          onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); fromPointer(e); }}
          onPointerMove={(e) => dragging.current && fromPointer(e)}
          onPointerUp={() => { dragging.current = false; }}
          onPointerCancel={() => { dragging.current = false; }}
        >
          <span className="sky-dial-ring" style={{ background: SKY_RING }} aria-hidden />
          {[0, 6, 12, 18].map((h) => {
            const p = dialPoint(h, KNOB_R - 30);
            return <span key={h} className="sky-dial-tick" style={{ transform: `translate(${p.x}px, ${p.y}px)` }} aria-hidden>{h === 0 ? "12 AM" : h === 12 ? "12 PM" : h === 6 ? "6 AM" : "6 PM"}</span>;
          })}
          <span className={`sky-dial-face ${day ? "is-day" : "is-night"}`} style={{ background: skyColorAt(hour) }} aria-hidden>
            <small>{shown}</small>
            <strong>{clockOf(hour)}</strong>
            <span>{partOfDay(hour)}</span>
          </span>
          <span className={`sky-dial-knob ${day ? "is-sun" : "is-moon"}`} style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} aria-hidden />
        </div>
        <div className="personal-actions">
          <button type="button" className="btn btn-primary" disabled={held !== null && !moved} onClick={lock}>{held !== null && !moved ? `Locked at ${clockOf(hour)}` : "Lock this sky"}</button>
          {moved && <button type="button" className="btn btn-ghost" onClick={() => { applyTheme(); setMoved(false); setHour(held ?? now()); }}>Put it back</button>}
          {held !== null && !moved && <button type="button" className="btn btn-ghost" onClick={follow}>Follow the clock</button>}
        </div>
      </div>
    </dialog>
  );
}
