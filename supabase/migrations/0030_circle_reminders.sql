-- Reminders for the family: everyone in the circle an appointment is shared with gets a reminder, not only the
-- people listed as going. Each member's reminder is timed by their own default (Settings), or an hour before
-- when that default is "No reminder": it is on unless they turn it off.
-- A member can turn it off for one appointment, or for the rest of a series (appointment_reminder_mutes).
-- Busy-only appointments remind nobody but their creator: the circle does not know what they are.
-- Someone who answered "can't" still gets no reminder. Until this has been run the app does not offer the switch.

create table if not exists public.appointment_reminder_mutes (
  appointment_id uuid not null references public.appointments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (appointment_id, user_id)
);
create index if not exists appointment_reminder_mutes_user_idx on public.appointment_reminder_mutes (user_id);

alter table public.appointment_reminder_mutes enable row level security;
drop policy if exists read_own_mutes on public.appointment_reminder_mutes;
create policy read_own_mutes on public.appointment_reminder_mutes for select using (user_id = auth.uid());
-- Written only through set_reminder_muted below.
revoke all on public.appointment_reminder_mutes from anon, authenticated;
grant select on public.appointment_reminder_mutes to authenticated;

-- Same function as in 0009, plus: busy-only appointments and muted ones get no reminder.
create or replace function public.queue_participant_reminder(a public.appointments, uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  mins integer;
  tz text;
begin
  if a.user_id = uid then return; end if;    -- the creator's own reminders are sync_appointment_reminder's
  update public.reminders set status = 'cancelled'
   where appointment_id = a.id and user_id = uid and status = 'pending';
  if a.status = 'cancelled' or a.starts_at <= now() or a.busy_only then return; end if;
  if exists (select 1 from public.appointment_participants p where p.appointment_id = a.id and p.user_id = uid and p.reply = 'cant') then return; end if;
  if exists (select 1 from public.appointment_reminder_mutes x where x.appointment_id = a.id and x.user_id = uid) then return; end if;
  if not exists (select 1 from public.circle_members m
                  where m.circle_id = a.circle_id and m.user_id = uid and (m.expires_at is null or m.expires_at > a.starts_at)) then
    return;
  end if;

  select p.default_reminder_minutes, p.time_zone into mins, tz from public.profiles p where p.user_id = uid;
  -- On by default: their own default time, or an hour when they have none. Turning it off is per appointment.
  mins := coalesce(mins, 60);

  insert into public.reminders (user_id, appointment_id, send_at, title, body)
  values (
    uid, a.id, greatest(a.starts_at - make_interval(mins => mins), now()),
    a.title,
    a.title || ' starts at ' || public.fmt_local_time(a.starts_at, coalesce(tz, 'UTC')) || '.'
      || case when a.status = 'tentative' then ' (Tentative)' else '' end
  );
end $$;

-- Same function as in 0023, except that every member of the circle is reminded, not only the people going.
create or replace function public.sync_appointment_reminder() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tz text;
  p record;
begin
  -- A new time is a new question: everyone listed is asked again, and gets a reminder again.
  if tg_op = 'UPDATE' and (new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at) then
    update public.appointment_participants set reply = null where appointment_id = new.id and reply is not null;
  end if;

  update public.reminders set status = 'cancelled'
   where appointment_id = new.id and status = 'pending';

  if new.status = 'cancelled' or new.starts_at <= now() then
    return new;
  end if;

  select coalesce(pr.time_zone, 'UTC') into tz from public.profiles pr where pr.user_id = new.user_id;
  tz := coalesce(tz, 'UTC');
  insert into public.reminders (user_id, appointment_id, send_at, title, body)
  select new.user_id, new.id, s.send_at,
         new.title,
         new.title || ' starts at ' || public.fmt_local_time(new.starts_at, tz) || '.'
           || case when new.status = 'tentative' then ' (Tentative)' else '' end
    from (select distinct greatest(new.starts_at - make_interval(mins => m), now()) as send_at
            from unnest(array_append(new.extra_reminder_minutes, new.reminder_minutes)) as m
           where m is not null) s;

  if new.circle_id is not null then
    for p in select user_id from public.circle_members where circle_id = new.circle_id and user_id <> new.user_id loop
      perform public.queue_participant_reminder(new, p.user_id);
    end loop;
  end if;
  return new;
end $$;

-- Also fired by sharing, unsharing and busy-only, which change who is reminded.
drop trigger if exists appointments_reminder on public.appointments;
create trigger appointments_reminder after insert or update of starts_at, ends_at, status, reminder_minutes, extra_reminder_minutes, title, circle_id, busy_only
on public.appointments for each row execute function public.sync_appointment_reminder();

-- Taking someone off the going list no longer stops their reminder: they are still in the circle.
-- Same trigger as in 0008; both ways now just work the person's reminder out again.
create or replace function public.participant_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
begin
  select * into a from public.appointments where id = coalesce(new.appointment_id, old.appointment_id);
  if a.id is not null then perform public.queue_participant_reminder(a, coalesce(new.user_id, old.user_id)); end if;
  return coalesce(new, old);
end $$;

-- Joining a circle brings reminders for what is coming up in it; leaving stops them.
create or replace function public.circle_member_reminders() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
begin
  if tg_op = 'DELETE' then
    update public.reminders r set status = 'cancelled'
      from public.appointments ap
     where r.appointment_id = ap.id and ap.circle_id = old.circle_id and ap.user_id <> old.user_id
       and r.user_id = old.user_id and r.status = 'pending';
    return old;
  end if;
  for a in select * from public.appointments
            where circle_id = new.circle_id and user_id <> new.user_id and starts_at > now() and status <> 'cancelled' loop
    perform public.queue_participant_reminder(a, new.user_id);
  end loop;
  return new;
end $$;
drop trigger if exists circle_members_reminders on public.circle_members;
create trigger circle_members_reminders after insert or delete on public.circle_members
for each row execute function public.circle_member_reminders();

-- A member turns their reminder for someone else's shared appointment off (p_muted) or back on.
-- p_series: also every later appointment of the same series. Returns how many appointments changed.
create or replace function public.set_reminder_muted(p_appt uuid, p_muted boolean, p_series boolean default false) returns integer
language plpgsql security definer set search_path = public as $$
declare
  first public.appointments;
  a public.appointments;
  n integer := 0;
begin
  select * into first from public.appointments where id = p_appt;
  if first.id is null or first.circle_id is null or first.user_id = auth.uid()
     or not public.is_circle_member(first.circle_id) then
    raise exception 'This is not a shared appointment of someone else';
  end if;
  for a in select * from public.appointments
            where (id = first.id
                   or (p_series and first.series_id is not null and series_id = first.series_id and starts_at >= first.starts_at))
              and circle_id = first.circle_id loop
    if p_muted then
      insert into public.appointment_reminder_mutes (appointment_id, user_id) values (a.id, auth.uid()) on conflict do nothing;
    else
      delete from public.appointment_reminder_mutes where appointment_id = a.id and user_id = auth.uid();
    end if;
    perform public.queue_participant_reminder(a, auth.uid());
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.set_reminder_muted(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_reminder_muted(uuid, boolean, boolean) to authenticated;
revoke execute on function public.circle_member_reminders() from public, anon, authenticated;

-- Reminders for what is already planned: every member, for every coming shared appointment.
do $$
declare
  a public.appointments;
  m record;
begin
  for a in select * from public.appointments
            where circle_id is not null and not busy_only and status <> 'cancelled' and starts_at > now() loop
    for m in select user_id from public.circle_members where circle_id = a.circle_id and user_id <> a.user_id loop
      perform public.queue_participant_reminder(a, m.user_id);
    end loop;
  end loop;
end $$;
