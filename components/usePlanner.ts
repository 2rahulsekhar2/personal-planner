"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DateTime } from "luxon";
import { supabaseBrowser } from "@/lib/supabase/client";
import { deviceTimeZone } from "@/lib/time";
import { useTabSync } from "./useTabSync";
import type { ActivityType, Appointment, Place, Profile, Task } from "@/lib/types";
import type { Occasion } from "@/lib/occasions";

export const APPT_FIELDS =
  "id, user_id, activity_type_id, place_id, series_id, title, starts_at, ends_at, status, team, notes, reminder_minutes";
export const TASK_FIELDS = "id, user_id, title, due_date, due_time, notify_at, notes, state, completed_at";

export interface Toast {
  id: number;
  kind: "ok" | "error" | "info";
  text: string;
}

export function usePlanner() {
  const supabase = supabaseBrowser();
  const [email, setEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  // Every activity type and place this user can read: their own, plus those on appointments shared with their circles.
  const [allTypes, setAllTypes] = useState<ActivityType[]>([]);
  const [allPlaces, setAllPlaces] = useState<Place[]>([]);
  // True once the database is known to have the sharing columns (0006_sharing.sql). Until then nothing offers or sends circle_id.
  const [sharing, setSharing] = useState(false);
  // True once the database also has who-is-going and task assignment (0008_people.sql).
  const [people, setPeople] = useState(false);
  // True once the database also has busy-only sharing and replies (0009_roles.sql).
  const [replies, setReplies] = useState(false);
  // True once the database can hold several reminders on one appointment or task (0023_multi_reminders.sql).
  const [manyReminders, setManyReminders] = useState(false);
  // True once tasks can remind every hour (0028_hourly_reminders.sql).
  const [hourly, setHourly] = useState(false);
  // Birthdays and other yearly days; null until the database has them (0029_occasions.sql).
  const [occasions, setOccasions] = useState<Occasion[] | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [types, setTypes] = useState<ActivityType[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const tz = profile?.time_zone || deviceTimeZone();

  const toast = useCallback((kind: Toast["kind"], text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-1), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : 2500);
  }, []);

  const loadBase = useCallback(async () => {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      window.location.href = "/login";
      return;
    }
    setEmail(auth.user.email ?? null);
    setUserId(auth.user.id);
    const uid = auth.user.id;
    const since = DateTime.now().minus({ days: 60 }).toISODate();
    const loadTasks = (fields: string) =>
      supabase.from("tasks").select(fields).or(`state.eq.pending,due_date.gte.${since}`).order("due_date").order("due_time", { nullsFirst: true });
    const [p, t, pl, firstTasks, oc] = await Promise.all([
      supabase.from("profiles").select("user_id, time_zone, default_reminder_minutes, show_cancelled").maybeSingle(),
      supabase.from("activity_types").select("id, user_id, name, color, archived_at").order("name"),
      supabase.from("places").select("id, user_id, name, maps_url, notes, archived_at").order("name"),
      loadTasks(`${TASK_FIELDS}, circle_id, assignee_id, completed_by, series_id, extra_notify_at, hourly`),
      supabase.from("occasions").select("id, user_id, circle_id, name, kind, month, day, year, remind_days, notes").order("month").order("day"),
    ]);
    // No table yet: the feature stays hidden rather than failing the load.
    setOccasions(oc.error ? null : ((oc.data ?? []) as Occasion[]));
    // A later migration that has not been run makes the newest shape fail: step back one migration at a time.
    let tk = firstTasks;
    setHourly(!tk.error);
    if (tk.error) tk = await loadTasks(`${TASK_FIELDS}, circle_id, assignee_id, completed_by, series_id, extra_notify_at`);
    if (tk.error) tk = await loadTasks(`${TASK_FIELDS}, circle_id, assignee_id, completed_by, series_id`);
    if (tk.error) tk = await loadTasks(`${TASK_FIELDS}, circle_id, assignee_id, completed_by`);
    if (tk.error) tk = await loadTasks(`${TASK_FIELDS}, circle_id`);
    if (tk.error) tk = await loadTasks(TASK_FIELDS);
    const err = p.error || t.error || pl.error || tk.error;
    if (err) {
      setLoadError(err.message);
      return;
    }
    let prof = p.data as Profile | null;
    if (!prof) {
      const ins = await supabase
        .from("profiles")
        .upsert({ user_id: auth.user.id, time_zone: deviceTimeZone() })
        .select("user_id, time_zone, default_reminder_minutes, show_cancelled")
        .single();
      prof = ins.data as Profile | null;
    } else if (!prof.time_zone) {
      // First visit: start from the device's time zone; it can be reviewed in Settings.
      const tzNow = deviceTimeZone();
      await supabase.from("profiles").update({ time_zone: tzNow }).eq("user_id", prof.user_id);
      prof = { ...prof, time_zone: tzNow };
    }
    setProfile(prof);
    const readableTypes = (t.data ?? []) as ActivityType[];
    const readablePlaces = (pl.data ?? []) as Place[];
    setAllTypes(readableTypes);
    setAllPlaces(readablePlaces);
    // The lists and pickers only ever offer the user's own.
    setTypes(readableTypes.filter((x) => x.user_id === uid));
    setPlaces(readablePlaces.filter((x) => x.user_id === uid));
    setTasks((tk.data ?? []) as unknown as Task[]);
    setLoadError(null);
  }, [supabase]);

  const loadAppointments = useCallback(
    async (r: { from: string; to: string }) => {
      const query = (fields: string) =>
        supabase.from("appointments").select(fields).lt("starts_at", r.to).gt("ends_at", r.from).order("starts_at");
      // Newest shape first. A later migration that has not been run makes the newest shape fail (unknown column or
      // relation), so on any error step back one migration at a time; the calendar must load either way. A real
      // outage fails every shape and is reported below.
      const shapes = [
        `${APPT_FIELDS}, extra_reminder_minutes, outcome, outcome_reason, custom_activity, custom_place, circle_id, busy_only, participants:appointment_participants(user_id, reply)`,
        `${APPT_FIELDS}, outcome, outcome_reason, custom_activity, custom_place, circle_id, busy_only, participants:appointment_participants(user_id, reply)`,
        `${APPT_FIELDS}, outcome, outcome_reason, custom_activity, custom_place, circle_id, participants:appointment_participants(user_id)`,
        `${APPT_FIELDS}, outcome, outcome_reason, custom_activity, custom_place, circle_id`,
        `${APPT_FIELDS}, outcome, outcome_reason, custom_activity, custom_place`,
        `${APPT_FIELDS}, outcome, outcome_reason`,
        APPT_FIELDS,
      ];
      let shape = 0;
      let { data, error } = await query(shapes[0]);
      while (error && shape < shapes.length - 1) ({ data, error } = await query(shapes[++shape]));
      setManyReminders(shape === 0 && !error);
      setReplies(shape <= 1 && !error);
      setPeople(shape <= 2 && !error);
      setSharing(shape <= 3 && !error);
      if (error) {
        setLoadError(error.message);
        return;
      }
      // Other members' busy-only appointments are not readable rows: a function hands over their hours, and each
      // becomes a block that says "Busy" and nothing else.
      const blocks = shape <= 1 ? await supabase.rpc("circle_busy_blocks", { p_from: r.from, p_to: r.to }) : null;
      const busy = ((blocks?.data ?? []) as Pick<Appointment, "id" | "user_id" | "circle_id" | "starts_at" | "ends_at">[]).map((b): Appointment => ({
        ...b, busy: true, title: "Busy", status: "confirmed", activity_type_id: null, place_id: null, series_id: null, team: null, notes: null, reminder_minutes: null,
      }));
      setAppointments([...((data ?? []) as unknown as Appointment[]), ...busy].sort((x, y) => x.starts_at.localeCompare(y.starts_at)));
    },
    [supabase],
  );

  useEffect(() => {
    (async () => {
      await loadBase();
      setLoading(false);
    })();
  }, [loadBase]);

  useEffect(() => {
    if (range) loadAppointments(range);
  }, [range, loadAppointments]);

  // Refresh when returning to the tab so edits from another device show up.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      loadBase();
      if (range) loadAppointments(range);
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [loadBase, loadAppointments, range]);

  const reloadAll = useCallback(async () => {
    await Promise.all([loadBase(), range ? loadAppointments(range) : Promise.resolve()]);
  }, [loadBase, loadAppointments, range]);
  const tellTabs = useTabSync("planner", reloadAll);
  // Every save ends here, so the other open tabs reload as part of it.
  const refresh = useCallback(async () => {
    await reloadAll();
    tellTabs();
  }, [reloadAll, tellTabs]);

  // Shared by the Tasks page and the Day view's task rows.
  const completeTask = useCallback(
    async (t: Task) => {
      // With assignment in the database, go through the function: it also lets the assignee (or anyone, on an
      // unassigned shared task) finish someone else's task, and records who did.
      const { error } = people
        ? await supabase.rpc("set_task_done", { p_task: t.id, p_done: true })
        : await supabase.from("tasks").update({ state: "completed", completed_at: new Date().toISOString() }).eq("id", t.id);
      if (error) return toast("error", `Couldn’t update: ${error.message}`);
      await refresh();
      toast("ok", `Done: ${t.title}`);
    },
    [supabase, toast, refresh, people],
  );

  const typeById = useMemo(() => new Map(allTypes.map((t) => [t.id, t])), [allTypes]);
  const placeById = useMemo(() => new Map(allPlaces.map((p) => [p.id, p])), [allPlaces]);

  return {
    supabase,
    email,
    userId,
    sharing,
    people,
    replies,
    manyReminders,
    hourly,
    occasions,
    profile,
    setProfile,
    tz,
    types,
    places,
    tasks,
    appointments,
    typeById,
    placeById,
    setRange,
    loading,
    loadError,
    refresh,
    completeTask,
    toasts,
    toast,
  };
}

export type PlannerCtx = ReturnType<typeof usePlanner>;
