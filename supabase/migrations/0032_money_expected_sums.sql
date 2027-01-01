-- Money v2: an amount typed as a sum, like =5000+2500*2, keeps the sum beside its answer, so editing it shows how
-- it was worked out: a bank's expected amounts, and a month's amount of an item. Null for a plain amount.
-- Until this has been run, sums still work but only their answer is kept. Safe to run more than once.

alter table public.money_expected add column if not exists income_sum text check (length(income_sum) <= 200);
alter table public.money_expected add column if not exists expense_sum text check (length(expense_sum) <= 200);
alter table public.money_entries add column if not exists amount_sum text check (length(amount_sum) <= 200);

-- Same function as in 0031, now carrying the sums through an import or a restore. (money_snapshot already takes every column.)
create or replace function public.money_replace(p jsonb, p_label text) returns void
language plpgsql set search_path = public as $$
declare
  t text;
  snap jsonb := public.money_snapshot();
begin
  if not public.has_money() then
    raise exception 'Money is not turned on';
  end if;
  if exists (select 1 from jsonb_each(snap) where value <> '[]'::jsonb) then
    insert into public.money_backups (label, data) values (p_label, snap);
  end if;
  -- Only the ten newest backups are kept.
  delete from public.money_backups where user_id = auth.uid()
    and id not in (select id from public.money_backups where user_id = auth.uid() order by created_at desc limit 10);

  -- Entries and items go first: they point at the lists. Only private rows are removed.
  if p ? 'money_entries' then
    delete from public.money_entries e
     where exists (select 1 from public.money_items i where i.id = e.item_id and i.user_id = auth.uid() and i.circle_id is null);
  end if;
  foreach t in array array['money_items', 'money_months', 'money_people', 'money_increases', 'money_types', 'money_banks'] loop
    if p ? t then
      execute format('delete from public.%I where user_id = auth.uid() and circle_id is null', t);
    end if;
  end loop;
  foreach t in array array['money_banks', 'money_types', 'money_increases', 'money_people', 'money_months', 'money_items'] loop
    if p ? t then
      -- Every row is written as the caller's own and private, whatever it carried. A row that was shared when an
      -- older backup was taken is left out.
      execute format(
        'insert into public.%I select * from jsonb_populate_recordset(null::public.%I, (select coalesce(jsonb_agg(jsonb_build_object(''created_at'', now()) || e || jsonb_build_object(''user_id'', auth.uid())), ''[]'') from jsonb_array_elements($1) e where e ->> ''circle_id'' is null))',
        t, t) using p -> t;
    end if;
  end loop;
  if p ? 'money_entries' then
    -- Only months of the private items just written.
    insert into public.money_entries select * from jsonb_populate_recordset(null::public.money_entries,
      (select coalesce(jsonb_agg(e || jsonb_build_object('user_id', auth.uid())), '[]') from jsonb_array_elements(p -> 'money_entries') e
        where exists (select 1 from public.money_items i where i.id = (e ->> 'item_id')::uuid and i.user_id = auth.uid() and i.circle_id is null)));
  end if;
  -- Expected amounts went with their banks above. A backup brings its own; an import names none, so the ones there
  -- were stay with the bank of the same name.
  if p ? 'money_expected' then
    insert into public.money_expected (bank_id, month, income, expense, income_sum, expense_sum)
    select x.bank_id, x.month, x.income, x.expense, x.income_sum, x.expense_sum
      from jsonb_populate_recordset(null::public.money_expected, p -> 'money_expected') x
      join public.money_banks b on b.id = x.bank_id and b.user_id = auth.uid() and b.circle_id is null
    on conflict do nothing;
  elsif p ? 'money_banks' then
    insert into public.money_expected (bank_id, month, income, expense, income_sum, expense_sum)
    select b.id, x.month, x.income, x.expense, x.income_sum, x.expense_sum
      from jsonb_populate_recordset(null::public.money_expected, snap -> 'money_expected') x
      join jsonb_populate_recordset(null::public.money_banks, snap -> 'money_banks') o on o.id = x.bank_id
      join public.money_banks b on b.user_id = auth.uid() and b.circle_id is null and lower(trim(b.name)) = lower(trim(o.name))
    on conflict do nothing;
  end if;
end $$;
