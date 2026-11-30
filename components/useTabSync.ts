"use client";
import { useCallback, useEffect, useRef } from "react";

// Keeps open tabs of this browser in step: after a save, the tab that saved calls `notify`, and every other tab
// runs `onChange` (a reload) at once. A tab never hears its own message.
// shortcut: same browser only; other devices and family members still catch up when the tab comes back into view.
// Supabase Realtime would cover those, but needs the tables added to its publication.
export function useTabSync(topic: string, onChange: () => void) {
  const channel = useRef<BroadcastChannel | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(`planner:${topic}`);
    ch.onmessage = () => latest.current();
    channel.current = ch;
    return () => {
      ch.close();
      channel.current = null;
    };
  }, [topic]);

  return useCallback(() => channel.current?.postMessage("changed"), []);
}
