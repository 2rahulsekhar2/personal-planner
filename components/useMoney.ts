"use client";
import { useCallback, useEffect, useState } from "react";
import { useTabSync } from "./useTabSync";
import type { PlannerCtx } from "./usePlanner";
import type { Bank, Expected, Increase, MoneyEntry, MoneyItem, MoneyType, Person, Proposal } from "@/lib/money";

export type Mode = "time" | "money" | "money2";
// "missing": the database has no Money tables yet (0015_money.sql not run). "off": not turned on by this person.
export type MoneyStatus = "loading" | "missing" | "off" | "on";
/** A person's mark that a month is planned: private (circle_id null), or their part of a circle's agreement. */
export interface PlannedMark { month: string; circle_id: string | null; user_id: string }

const EMPTY = {
  banks: [] as Bank[], types: [] as MoneyType[], increases: [] as Increase[], people: [] as Person[], items: [] as MoneyItem[], entries: [] as MoneyEntry[],
  months: [] as PlannedMark[], proposals: [] as Proposal[], approvals: [] as { proposal_id: string; user_id: string }[],
  family: [] as string[], // circles whose family plan is on
  shared: false, // true once the database has shared budgets (0017_money_shared.sql)
  steps: false, // true once an item can change its amount from a date (0020_money_amount_steps.sql)
  loans: false, // true once an item can be a loan (0021_money_loans.sql)
  formulas: false, // true once an item can be computed from others (0022_money_computed.sql)
  ordering: false, // true once an item can be given a place in its list (0024_money_item_order.sql)
  repeatOn: false, // true once the days a repeating item falls on can be chosen (0027_money_repeat_on.sql)
  schedules: false, // true once an item can come in more than one way (0026_money_schedules.sql)
  expected: null as Expected[] | null, // null until expected amounts can be kept (0031_money_expected.sql)
  expectedSums: false, // true once the sum behind an expected amount can be kept too (0032_money_expected_sums.sql)
  entrySums: false, // the same for a month's amount of an item
  typeOrdering: false, // true once a type's group can be given a place too (0025_money_type_order.sql)
};

/** Everything the Money side needs: whether it is on, the mode last used, and every budget this person can read. */
export function useMoney(ctx: PlannerCtx) {
  const { supabase, userId } = ctx;
  const [status, setStatus] = useState<MoneyStatus>("loading");
  const [lastMode, setLastMode] = useState<Mode>("time");
  const [data, setData] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    const subs = (shared: boolean) => supabase.from("subscriptions").select(shared ? "status, circle_id" : "status").eq("product", "money").eq("status", "active");
    // Newest shape first; without 0017 the sharing columns do not exist, so fall back to the private budget.
    let shared = true;
    let sub = await subs(true);
    if (sub.error) {
      shared = false;
      sub = await subs(false);
    }
    const prof = await supabase.from("profiles").select("last_mode").maybeSingle();
    if (sub.error) return setStatus("missing");
    if (prof.data?.last_mode === "money" || prof.data?.last_mode === "money2") setLastMode(prof.data.last_mode);
    const active = (sub.data ?? []) as unknown as { circle_id?: string | null }[];
    if (!active.length) return setStatus("off");
    const c = shared ? ", circle_id" : "";
    // The API returns at most 1000 rows a request, and an imported budget has more month entries than that.
    const allEntries = async (sums: boolean) => {
      const rows: MoneyEntry[] = [];
      for (;;) {
        const page = await supabase.from("money_entries").select(`item_id, month, budget, actual, paid_at, skipped${sums ? ", amount_sum" : ""}`).order("item_id").order("month").range(rows.length, rows.length + 999);
        if (page.error) return { data: rows, error: page.error };
        rows.push(...(page.data as unknown as MoneyEntry[]));
        if (page.data.length < 1000) return { data: rows, error: null };
      }
    };
    // Newest shape first. Each of these columns came with a later migration (0020, 0021, 0022, 0024, in this order);
    // where the newest is missing, ask again without it, and so on back.
    const LATER = ["amount_steps", "loan", "formula", "sort_order", "schedules", "weekdays, on_day, on_month"];
    const loadItems = (later: number) => supabase.from("money_items").select(`id, kind, name, amount, freq, start_date, end_date, bank_id, type_id, increase_id, person_ids, notes${c}${LATER.slice(0, later).map((x) => `, ${x}`).join("")}`).order("name");
    // shortcut: loads every item and month entry at once, fine for one household; load entries by month range if this grows past a few thousand rows
    // Without 0025 there is no sort_order on a type: then they load without it, and the groups cannot be moved.
    const loadTypes = (placed: boolean) => supabase.from("money_types").select(`id, name, kind, archived_at${placed ? ", sort_order" : ""}${c}`).order("name");
    const loadExpected = (sums: boolean) => supabase.from("money_expected").select(`bank_id, month, income, expense${sums ? ", income_sum, expense_sum" : ""}`);
    const [banks, firstTypes, increases, people, items, firstEntries, months, proposals, approvals, firstExpected] = await Promise.all([
      supabase.from("money_banks").select(`id, user_id, name, balance, balance_at, archived_at${c}`).order("name"),
      loadTypes(true),
      supabase.from("money_increases").select(`id, name, percent, archived_at${c}`).order("percent"),
      supabase.from("money_people").select(`id, name, relationship, archived_at${shared ? ", circle_id, member_id" : ""}`).order("created_at"),
      loadItems(LATER.length),
      allEntries(true),
      supabase.from("money_months").select(`month, user_id${c}`),
      shared ? supabase.from("money_proposals").select("id, circle_id, item_id, action, payload, created_by, status, reason").in("status", ["pending", "rejected"]).order("created_at") : { data: [], error: null },
      shared ? supabase.from("money_approvals").select("proposal_id, user_id") : { data: [], error: null },
      loadExpected(true),
    ]);
    const typeOrdering = !firstTypes.error;
    const types = typeOrdering ? firstTypes : await loadTypes(false);
    const expectedSums = !firstExpected.error;
    const expected = expectedSums ? firstExpected : await loadExpected(false);
    const entrySums = !firstEntries.error;
    const entries = entrySums ? firstEntries : await allEntries(false);
    let later = LATER.length;
    let itemRows = items;
    while (itemRows.error && later > 0) itemRows = await loadItems(--later);
    const steps = later >= 1, loans = later >= 2, formulas = later >= 3, ordering = later >= 4, schedules = later >= 5, repeatOn = later >= 6;
    const err = banks.error || types.error || increases.error || people.error || itemRows.error || entries.error || months.error || proposals.error || approvals.error;
    setError(err?.message ?? null);
    if (!err) {
      setData({
        banks: banks.data as unknown as Bank[], types: types.data as unknown as MoneyType[], increases: increases.data as unknown as Increase[],
        people: people.data as unknown as Person[], items: itemRows.data as unknown as MoneyItem[], entries: entries.data as MoneyEntry[],
        months: (months.data as unknown as PlannedMark[]).map((m) => ({ month: m.month.slice(0, 7), circle_id: m.circle_id ?? null, user_id: m.user_id })),
        proposals: proposals.data as Proposal[], approvals: approvals.data as { proposal_id: string; user_id: string }[],
        family: active.flatMap((s) => (s.circle_id ? [s.circle_id] : [])), shared, steps, loans, formulas, ordering, typeOrdering, schedules, repeatOn,
        expected: expected.error ? null : (expected.data as unknown as Expected[]), expectedSums, entrySums,
      });
    }
    setStatus("on");
  }, [supabase, userId]);

  useEffect(() => {
    load();
  }, [load]);

  // Remembered on the profile, so the same side opens next time on any device. A failure here only loses the memory.
  const rememberMode = useCallback(
    async (mode: Mode) => {
      setLastMode(mode);
      if (userId && status !== "missing") await supabase.from("profiles").update({ last_mode: mode }).eq("user_id", userId);
    },
    [supabase, userId, status],
  );

  // Every money save calls reload, so the other open tabs reload as part of it.
  const tellTabs = useTabSync("money", load);
  const reload = useCallback(async () => {
    await load();
    tellTabs();
  }, [load, tellTabs]);

  return { status, lastMode, rememberMode, error, reload, ...data };
}

export type MoneyCtx = ReturnType<typeof useMoney>;
