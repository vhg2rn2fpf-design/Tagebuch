-- Tagebuch: одна таблица для задач, выполнений и целей.
-- Вставить целиком в Supabase → SQL Editor → Run. Повторный запуск безопасен.

create table if not exists public.items (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null check (kind in ('task', 'occurrence', 'goal', 'note')),
  id         text        not null,
  data       jsonb       not null,
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);

create index if not exists items_user_updated on public.items (user_id, updated_at);

-- Доступ через API только для вошедших пользователей.
grant select, insert, update, delete on public.items to authenticated;
revoke all on public.items from anon;

-- Каждый видит и меняет только свои записи.
alter table public.items enable row level security;

drop policy if exists "own items: select" on public.items;
drop policy if exists "own items: insert" on public.items;
drop policy if exists "own items: update" on public.items;
drop policy if exists "own items: delete" on public.items;

create policy "own items: select" on public.items for select to authenticated using (auth.uid() = user_id);
create policy "own items: insert" on public.items for insert to authenticated with check (auth.uid() = user_id);
create policy "own items: update" on public.items for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own items: delete" on public.items for delete to authenticated using (auth.uid() = user_id);

-- Время изменения ставит сервер: так устройства надёжно забирают только новое.
create or replace function public.items_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists items_touch on public.items;
create trigger items_touch before insert or update on public.items
  for each row execute function public.items_touch();
