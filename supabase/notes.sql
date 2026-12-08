-- Tagebuch: разрешить хранить записи дня (Page) в той же таблице items.
-- Выполнить один раз: Supabase → SQL Editor → New query → вставить → Run.
alter table public.items drop constraint if exists items_kind_check;
alter table public.items add constraint items_kind_check
  check (kind in ('task', 'occurrence', 'goal', 'note'));
