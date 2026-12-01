"use client";
import { useCallback, useState } from "react";
import type { PlannerCtx } from "./usePlanner";
import { useDismiss } from "./useDismiss";
import Personalise from "./Personalise";

// The avatar in the top bar: who is signed in, how the planner looks on this device, and sign out.
export default function AccountMenu({ ctx }: { ctx: PlannerCtx }) {
  const { email, supabase, toast } = ctx;
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, useCallback(() => setOpen(false), []));

  // How the planner looks on this device opens in a window of its own (Personalise).
  const [personal, setPersonal] = useState(false);

  const initial = (email ?? "?")[0].toUpperCase();

  return (
    <div className="add-wrap" ref={ref}>
      <button className="avatar" aria-label="Account" title="Account" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>{initial}</button>
      {open && (
        <div className="pop-menu account-menu" role="group" aria-label="Account">
          <div className="account-who">
            <span className="avatar" aria-hidden>{initial}</span>
            <span className="grow">
              <span className="account-email">{email}</span>
              <span className="add-hint">Signed in</span>
            </span>
          </div>

          <button className="account-out account-personal" onClick={() => { setOpen(false); setPersonal(true); }}>
            <span className="theme-sky sky-system account-personal-sky" aria-hidden />
            Personalisation
          </button>

          <button className="account-out" onClick={async () => { await supabase.auth.signOut(); window.location.href = "/login"; }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M9.5 20.5H6a2.5 2.5 0 0 1-2.5-2.5V6A2.5 2.5 0 0 1 6 3.5h3.5M15.5 16.5L20 12l-4.5-4.5M20 12H9.5" />
            </svg>
            Sign out
          </button>
        </div>
      )}
      {personal && <Personalise onClose={() => setPersonal(false)} onSaved={(t) => toast("ok", t)} />}
    </div>
  );
}
