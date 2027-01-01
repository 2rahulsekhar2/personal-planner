-- Money v2: what a bank may still see in a month that is not in the budget, as one income and one expense figure.
-- They only feed the expected balance; the actual balance never counts them.
-- Until this has been run, Money v2 works without its expected columns.

create table if not exists public.money_expected (
  bank_id uuid not null references public.money_banks (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  income numeric(14, 2) not null default 0 check (income >= 0),
  expense numeric(14, 2) not null default 0 check (expense >= 0),
  primary key (bank_id, month)
);
alter table public.money_expected enable row level security;

-- Read by whoever can read the bank; changed, like its balance, only by the person who added the bank.
drop policy if exists read_money_expected on public.money_expected;
create policy read_money_expected on public.money_expected for select
  using (exists (select 1 from public.money_banks b where b.id = bank_id));  -- the bank's own policy decides
drop policy if exists write_money_expected on public.money_expected;
create policy write_money_expected on public.money_expected for all
  using (exists (select 1 from public.money_banks b where b.id = bank_id and b.user_id = auth.uid()
                  and ((b.circle_id is null and public.has_money()) or (b.circle_id is not null and public.money_family_edit(b.circle_id)))))
  with check (exists (select 1 from public.money_banks b where b.id = bank_id and b.user_id = auth.uid()
                  and ((b.circle_id is null and public.has_money()) or (b.circle_id is not null and public.money_family_edit(b.circle_id)))));
grant select, insert, update, delete on public.money_expected to authenticated;
grant all on public.money_expected to service_role;

-- Money v2 can be the side that was open last.
alter table public.profiles drop constraint if exists profiles_last_mode_check;
alter table public.profiles add constraint profiles_last_mode_check check (last_mode in ('time', 'money', 'money2'));

-- Backups and imports: the same two functions as in 0018, now with the expected amounts.
create or replace function public.money_snapshot() returns jsonb
language plpgsql stable set search_path = public as $$
declare
  t text;
  found jsonb;
  snap jsonb := '{}';
begin
  foreach t in array array['money_banks', 'money_types', 'money_increases', 'money_people', 'money_months', 'money_items'] loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x where user_id = auth.uid() and circle_id is null', t) into found;
    snap := snap || jsonb_build_object(t, found);
  end loop;
  select coalesce(jsonb_agg(to_jsonb(e)), '[]') into found from public.money_entries e
   where exists (select 1 from public.money_items i where i.id = e.item_id and i.user_id = auth.uid() and i.circle_id is null);
  snap := snap || jsonb_build_object('money_entries', found);
  select coalesce(jsonb_agg(to_jsonb(x)), '[]') into found from public.money_expected x
   where exists (select 1 from public.money_banks b where b.id = x.bank_id and b.user_id = auth.uid() and b.circle_id is null);
  return snap || jsonb_build_object('money_expected', found);
end $$;

-- p holds rows by table name, in the shape money_snapshot() returns. A table that p does not name is left alone.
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
    insert into public.money_expected (bank_id, month, income, expense)
    select x.bank_id, x.month, x.income, x.expense
      from jsonb_populate_recordset(null::public.money_expected, p -> 'money_expected') x
      join public.money_banks b on b.id = x.bank_id and b.user_id = auth.uid() and b.circle_id is null
    on conflict do nothing;
  elsif p ? 'money_banks' then
    insert into public.money_expected (bank_id, month, income, expense)
    select b.id, x.month, x.income, x.expense
      from jsonb_populate_recordset(null::public.money_expected, snap -> 'money_expected') x
      join jsonb_populate_recordset(null::public.money_banks, snap -> 'money_banks') o on o.id = x.bank_id
      join public.money_banks b on b.user_id = auth.uid() and b.circle_id is null and lower(trim(b.name)) = lower(trim(o.name))
    on conflict do nothing;
  end if;
end $$;
