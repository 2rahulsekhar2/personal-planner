-- Hourly reminders on a task: on the day it is due, every N hours between two times of day, until it is done.
--   tasks.hourly = {"every": 1, "from": "09:00", "to": "18:00"}   (null: none; 00:00 to 23:59 is all day)
-- The app's reminder job (app/api/cron/reminders, lib/hourly-reminders.ts) writes each hour's reminder a little
-- ahead into public.reminders, marked hourly, and the sender that already runs every minute delivers it.
-- Until this has been run the app does not offer hourly reminders.

alter table public.tasks add column if not exists hourly jsonb;
alter table public.tasks drop constraint if exists tasks_hourly_check;
alter table public.tasks add constraint tasks_hourly_check check (
  hourly is null or (
    jsonb_typeof(hourly -> 'every') = 'number' and (hourly ->> 'every')::numeric between 1 and 12
    and hourly ->> 'from' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and hourly ->> 'to' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and hourly ->> 'from' <= hourly ->> 'to'
  )
);

alter table public.reminders add column if not exists hourly boolean not null default false;
-- One reminder a task and an hour. A cancelled one (the task was edited) does not count, so it can be written again.
create unique index if not exists reminders_task_hourly on public.reminders (task_id, send_at) where hourly and status <> 'cancelled';

-- Same trigger as in 0023, also fired by a change to the hourly rule: the waiting hourly reminders are cancelled
-- with the others, and the reminder job writes the new ones within a minute.
drop trigger if exists tasks_reminder on public.tasks;
create trigger tasks_reminder after insert or update of notify_at, extra_notify_at, state, title, due_date, due_time, hourly
on public.tasks for each row execute function public.sync_task_reminder();
