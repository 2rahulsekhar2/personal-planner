-- Money: when a repeating item falls, chosen outright rather than read off its first date.
--   weekdays  every week: the days it falls on, 1 = Monday .. 7 = Sunday
--   on_day    every month and every year: the day of the month, 1-31; past a shorter month's end it falls on its last day
--   on_month  every year: the month, 1-12 (29 February falls on the 28th in other years)
-- Null means as before: the weekday, day or month of start_date. start_date and end_date stay the stretch it runs in.
-- An item's further ways (money_items.schedules, 0026) carry the same three keys.

alter table public.money_items add column if not exists weekdays smallint[];
alter table public.money_items add column if not exists on_day smallint;
alter table public.money_items add column if not exists on_month smallint;
alter table public.money_items drop constraint if exists money_items_repeat_on;
alter table public.money_items add constraint money_items_repeat_on check (
  (on_day is null or on_day between 1 and 31)
  and (on_month is null or on_month between 1 and 12)
  and (weekdays is null or weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]));

-- Same function as in 0026, now carrying them: a shared item's days go through approval like the rest of it.
create or replace function public.money_apply(p public.money_proposals) returns void
language plpgsql security definer set search_path = public as $$
declare r public.money_items;
begin
  -- First, while the row still exists: deleting the item takes its requests with it.
  update public.money_proposals set status = 'approved', decided_at = now() where id = p.id;
  if p.action = 'delete' then
    delete from public.money_items where id = p.item_id and circle_id = p.circle_id;
    return;
  end if;
  r := jsonb_populate_record(null::public.money_items, p.payload);
  if p.action = 'add' then
    insert into public.money_items (user_id, circle_id, kind, name, amount, amount_steps, loan, formula, schedules, weekdays, on_day, on_month, freq, start_date, end_date, bank_id, type_id, increase_id, person_ids, notes)
    values (p.created_by, p.circle_id, r.kind, r.name, r.amount, r.amount_steps, r.loan, r.formula, r.schedules, r.weekdays, r.on_day, r.on_month, r.freq, r.start_date, r.end_date, r.bank_id, r.type_id, r.increase_id, coalesce(r.person_ids, '{}'), r.notes);
  else
    update public.money_items
       set kind = r.kind, name = r.name, amount = r.amount, amount_steps = r.amount_steps, loan = r.loan, formula = r.formula, schedules = r.schedules,
           weekdays = r.weekdays, on_day = r.on_day, on_month = r.on_month, freq = r.freq, start_date = r.start_date, end_date = r.end_date,
           bank_id = r.bank_id, type_id = r.type_id, increase_id = r.increase_id, person_ids = coalesce(r.person_ids, '{}'), notes = r.notes
     where id = p.item_id and circle_id = p.circle_id;
  end if;
end $$;

-- Replacing a function keeps its grants, but say it again: this one is for the approval functions only.
revoke execute on function public.money_apply(public.money_proposals) from public, anon, authenticated;
