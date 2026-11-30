-- Money: an item can come in more than one way. Its own freq, start_date, end_date and amount are the first way;
-- money_items.schedules holds any more, each its own When and How much:
--   [{"freq": "monthly", "start_date": "2026-12-20", "end_date": null, "amount": 500}, ...]
-- A month's line of the item counts the dates of every way, each at its own amount: still one item, one line a month,
-- one paid mark. Null or [] means the item comes only its own way.
-- Backups and imports copy every column (0018), so they carry it as they are.

alter table public.money_items add column if not exists schedules jsonb;
alter table public.money_items drop constraint if exists money_items_schedules_array;
alter table public.money_items add constraint money_items_schedules_array
  check (schedules is null or jsonb_typeof(schedules) = 'array');

-- Same function as in 0022, now carrying schedules: a shared item's ways go through approval like the rest of it.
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
    insert into public.money_items (user_id, circle_id, kind, name, amount, amount_steps, loan, formula, schedules, freq, start_date, end_date, bank_id, type_id, increase_id, person_ids, notes)
    values (p.created_by, p.circle_id, r.kind, r.name, r.amount, r.amount_steps, r.loan, r.formula, r.schedules, r.freq, r.start_date, r.end_date, r.bank_id, r.type_id, r.increase_id, coalesce(r.person_ids, '{}'), r.notes);
  else
    update public.money_items
       set kind = r.kind, name = r.name, amount = r.amount, amount_steps = r.amount_steps, loan = r.loan, formula = r.formula, schedules = r.schedules, freq = r.freq, start_date = r.start_date, end_date = r.end_date,
           bank_id = r.bank_id, type_id = r.type_id, increase_id = r.increase_id, person_ids = coalesce(r.person_ids, '{}'), notes = r.notes
     where id = p.item_id and circle_id = p.circle_id;
  end if;
end $$;

-- Replacing a function keeps its grants, but say it again: this one is for the approval functions only.
revoke execute on function public.money_apply(public.money_proposals) from public, anon, authenticated;
---------------------
---------------------
---------------------
---------------------
alter table public.money_types add column if not exists sort_order integer;
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'money_types';
