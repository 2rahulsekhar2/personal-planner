"use client";
import { useEffect, useRef, useState } from "react";
import { applyTheme, clockOf, dialPoint, hourAt, partOfDay, previewHour, readTheme, saveTheme, SKY_RING, skyColorAt, themeAt, type ThemeMode } from "@/lib/theme";

const DIAL = 240; // px across
const KNOB_R = DIAL / 2 - 14; // the knob rides the middle of the ring

const MODES: { mode: ThemeMode; label: string; hint: string }[] = [
  { mode: "auto", label: "Auto", hint: "Light by day, dark by night" },
  { mode: "light", label: "Light", hint: "Always light" },
  { mode: "dark", label: "Dark", hint: "Always dark" },
  { mode: "fixed", label: "Fixed sky", hint: "One hour, held" },
];

/**
 * How the planner looks on this device. Auto, Light and Dark, as before; or a sky held at one hour of the day.
 * The dial is the day: midnight at the bottom, sunrise on the left, noon at the top, sunset on the right, its ring
 * painted in the sky's own colours. Turning it shows that hour on the whole page at once; "Lock this sky" keeps it.
 * Closing without locking puts things back as they were.
 */
export default function Personalise({ onClose, onSaved }: { onClose: () => void; onSaved: (text: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const dial = useRef<HTMLDivElement>(null);
  const now = () => { const d = new Date(); return Math.round((d.getHours() + d.getMinutes() / 60) * 4) / 4 % 24; };
  const [mode, setMode] = useState<ThemeMode>("auto");
  const [hour, setHour] = useState(12);
  const [moved, setMoved] = useState(false); // the dial shows an hour that is not saved
  const dragging = useRef(false);

  useEffect(() => {
    const t = readTheme();
    setMode(t.mode);
    setHour(t.mode === "fixed" ? t.hour : now());
    ref.current?.showModal();
    return () => applyTheme(); // whatever was previewed and not locked goes back
  }, []);

  const pick = (m: ThemeMode) => {
    if (m === "fixed") return lock();
    saveTheme(m);
    applyTheme();
    setMode(m);
    setMoved(false);
    if (m !== mode) onSaved(`${MODES.find((x) => x.mode === m)!.label} theme on`);
  };
  function lock() {
    saveTheme("fixed", hour);
    applyTheme();
    setMode("fixed");
    setMoved(false);
    onSaved(`Sky locked at ${clockOf(hour)}`);
  }
  const turn = (h: number) => { setHour(h); setMoved(true); previewHour(h); };
  const fromPointer = (e: React.PointerEvent) => {
    const r = dial.current!.getBoundingClientRect();
    turn(hourAt(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)));
  };
  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 0.25, ArrowUp: 0.25, ArrowLeft: -0.25, ArrowDown: -0.25, PageUp: 1, PageDown: -1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    turn((hour + step + 24) % 24);
  };

  const knob = dialPoint(hour, KNOB_R);
  const day = themeAt(hour) === "light";
  const shown = moved ? "Preview" : mode === "fixed" ? "Locked" : "Now";

  return (
    <dialog ref={ref} className="personal" aria-labelledby="personal-title" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="personal-head">
        <h2 id="personal-title">Personalisation</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={() => ref.current?.close()}>✕</button>
      </div>

      <div className="personal-modes" role="radiogroup" aria-label="Theme on this device">
        {MODES.map((m) => (
          <button key={m.mode} type="button" role="radio" aria-checked={mode === m.mode} className={`theme-tile ${mode === m.mode ? "is-active" : ""}`} onClick={() => pick(m.mode)}>
            <span className={`theme-sky sky-${m.mode === "auto" ? "system" : m.mode}`} style={m.mode === "fixed" ? { background: SKY_RING } : undefined} aria-hidden />
            <span className="theme-tile-label">{m.label}</span>
            <span className="theme-tile-hint">{m.hint}</span>
          </button>
        ))}
      </div>

      <div className="personal-dial-wrap">
        <p className="personal-lead">Turn the dial to see the sky at any hour. Lock the one you like.</p>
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
            <span>{partOfDay(hour)}, {day ? "light" : "dark"}</span>
          </span>
          <span className={`sky-dial-knob ${day ? "is-sun" : "is-moon"}`} style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} aria-hidden />
        </div>
        <div className="personal-actions">
          <button type="button" className="btn btn-primary" disabled={mode === "fixed" && !moved} onClick={lock}>{mode === "fixed" && !moved ? `Locked at ${clockOf(hour)}` : "Lock this sky"}</button>
          {moved && <button type="button" className="btn btn-ghost" onClick={() => { applyTheme(); setMoved(false); const t = readTheme(); setHour(t.mode === "fixed" ? t.hour : now()); }}>Put it back</button>}
          {mode === "fixed" && !moved && <button type="button" className="btn btn-ghost" onClick={() => { pick("auto"); setHour(now()); }}>Follow the clock again</button>}
        </div>
      </div>
    </dialog>
  );
}
