-- A type's place among the groups on the Money side (the year's and the month's), set by moving the group by hand.
-- Null until it has been moved: such groups keep the order they always had (largest first), after the placed ones.
-- Until this has been run the groups cannot be rearranged.
alter table public.money_types add column if not exists sort_order integer;
