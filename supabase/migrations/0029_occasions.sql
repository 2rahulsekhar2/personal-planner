-- Occasions: birthdays, anniversaries and other days that come back every year, for as long as there is someone to
-- remember. Each is stored once, as a day and a month (and the year, when known, for ages and years); the app works
-- out each year's date. They never take up time on the calendar and never end.
--   remind_days: how many days before to be told, 0 being the day itself. At most five, up to 60 days ahead.
-- The app's reminder job (app/api/cron/reminders, lib/occasion-reminders.ts) writes each reminder into
-- public.reminders as "occasion:<id>:<date>:<days>:<version>", and the sender that already runs every minute delivers it.
-- Until this has been run the app does not offer occasions.

create table if not exists public.occasions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  circle_id uuid references public.circles (id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 120),
  kind text not null default 'birthday' check (kind in ('birthday', 'anniversary', 'remembrance', 'other')),
  month smallint not null check (month between 1 and 12),
  day smallint not null check (day between 1 and 31),
  year smallint check (year between 1900 and 2100),
  remind_days smallint[] not null default '{0,1}'
    check (cardinality(remind_days) <= 5 and 0 <= all (remind_days) and 60 >= all (remind_days)),
  notes text check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- 29 February is allowed: in other years it falls on the 28th.
  check (day <= case when month = 2 then 29 when month in (4, 6, 9, 11) then 30 else 31 end)
);
create index if not exists occasions_user_idx on public.occasions (user_id);
create index if not exists occasions_circle_idx on public.occasions (circle_id) where circle_id is not null;

alter table public.occasions enable row level security;
drop policy if exists own_occasions on public.occasions;
create policy own_occasions on public.occasions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
-- Shared with a circle: every current member sees it; only its owner changes it.
drop policy if exists read_circle_occasions on public.occasions;
create policy read_circle_occasions on public.occasions for select using (circle_id is not null and public.is_circle_member(circle_id));

drop trigger if exists occasions_touch on public.occasions;
create trigger occasions_touch before update on public.occasions for each row execute function public.touch_updated_at();

-- Sharing needs a circle the owner may add to, as for appointments and tasks.
create or replace function public.check_occasion_circle() returns trigger
language plpgsql as $$
begin
  if new.circle_id is not null and not public.can_add_to_circle(new.circle_id, new.user_id) then
    raise exception 'You cannot share with that circle' using errcode = '23503';
  end if;
  return new;
end $$;
drop trigger if exists occasions_circle on public.occasions;
create trigger occasions_circle before insert or update of circle_id on public.occasions
for each row execute function public.check_occasion_circle();

-- Changed or deleted before a reminder went out: drop the waiting ones. The reminder job writes the new ones, under
-- a new name (the version is the time of the change), so the cancelled ones never stand in their way.
create or replace function public.cancel_occasion_reminders() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.reminders set status = 'cancelled'
   where status = 'pending' and money_ref like 'occasion:' || old.id || ':%';
  return coalesce(new, old);
end $$;
drop trigger if exists occasions_reminders on public.occasions;
create trigger occasions_reminders after update of name, kind, month, day, year, remind_days, circle_id or delete
on public.occasions for each row execute function public.cancel_occasion_reminders();
revoke execute on function public.cancel_occasion_reminders() from public, anon, authenticated;

grant select, insert, update, delete on public.occasions to authenticated;
grant all on public.occasions to service_role;
