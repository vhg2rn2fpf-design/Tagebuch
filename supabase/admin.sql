-- Tagebuch: обратная связь, журнал ошибок, статусы аккаунтов и админ-раздел.
-- Вставить целиком в Supabase → SQL Editor → Run. Повторный запуск безопасен.
-- Админ НЕ видит записи пользователей (таблица items): правила ниже дают ему только
-- обратную связь, журнал ошибок, список аккаунтов и числа (сколько задач, записей…), без текста.

-- ---------- Кто админ ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- ---------- Статус аккаунта: бан и удаление (с возможностью восстановить) ----------
create table if not exists public.account_status (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  banned     boolean not null default false,
  deleted_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.account_status enable row level security;
revoke all on public.account_status from anon, authenticated;
grant select on public.account_status to authenticated;
drop policy if exists "own status: select" on public.account_status;
create policy "own status: select" on public.account_status for select to authenticated using (auth.uid() = user_id);

-- Можно ли этому пользователю работать с данными (не забанен и не удалён).
create or replace function public.account_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.account_status
    where user_id = auth.uid() and (banned or deleted_at is not null)
  );
$$;
revoke all on function public.account_ok() from public;
grant execute on function public.account_ok() to authenticated;

-- Записи: как раньше «только свои», плюс заблокированный аккаунт не может ни читать, ни писать.
drop policy if exists "own items: select" on public.items;
drop policy if exists "own items: insert" on public.items;
drop policy if exists "own items: update" on public.items;
drop policy if exists "own items: delete" on public.items;
create policy "own items: select" on public.items for select to authenticated using (auth.uid() = user_id and public.account_ok());
create policy "own items: insert" on public.items for insert to authenticated with check (auth.uid() = user_id and public.account_ok());
create policy "own items: update" on public.items for update to authenticated using (auth.uid() = user_id and public.account_ok()) with check (auth.uid() = user_id and public.account_ok());
create policy "own items: delete" on public.items for delete to authenticated using (auth.uid() = user_id and public.account_ok());

-- ---------- Обратная связь ----------
create table if not exists public.feedback (
  id          bigint generated always as identity primary key,
  user_id     uuid default auth.uid() references auth.users (id) on delete set null,
  email       text check (email is null or char_length(email) <= 200),
  category    text not null check (category in ('idea', 'bug', 'question', 'other')),
  message     text not null check (char_length(message) between 1 and 4000),
  app_version text check (app_version is null or char_length(app_version) <= 40),
  device      text check (device is null or char_length(device) <= 300),
  status      text not null default 'new' check (status in ('new', 'read', 'done')),
  created_at  timestamptz not null default now()
);
create index if not exists feedback_created on public.feedback (created_at desc);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
grant insert on public.feedback to anon, authenticated;
grant select, update, delete on public.feedback to authenticated;

drop policy if exists "feedback: send" on public.feedback;
drop policy if exists "feedback: admin read" on public.feedback;
drop policy if exists "feedback: admin update" on public.feedback;
drop policy if exists "feedback: admin delete" on public.feedback;
create policy "feedback: send" on public.feedback for insert to anon, authenticated
  with check (user_id is not distinct from auth.uid() and status = 'new');
create policy "feedback: admin read" on public.feedback for select to authenticated using (public.is_admin());
create policy "feedback: admin update" on public.feedback for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "feedback: admin delete" on public.feedback for delete to authenticated using (public.is_admin());

-- Почту вошедшего пользователя подставляет сервер (подделать нельзя).
create or replace function public.feedback_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is not null then
    select u.email into new.email from auth.users u where u.id = new.user_id;
  end if;
  new.created_at := now();
  return new;
end $$;
drop trigger if exists feedback_fill on public.feedback;
create trigger feedback_fill before insert on public.feedback for each row execute function public.feedback_fill();

-- ---------- Журнал ошибок приложения ----------
create table if not exists public.error_log (
  id          bigint generated always as identity primary key,
  user_id     uuid default auth.uid() references auth.users (id) on delete set null,
  message     text not null check (char_length(message) between 1 and 1000),
  stack       text check (stack is null or char_length(stack) <= 4000),
  source      text check (source is null or char_length(source) <= 300),
  app_version text check (app_version is null or char_length(app_version) <= 40),
  device      text check (device is null or char_length(device) <= 300),
  hits        int  not null default 1 check (hits between 1 and 1000),
  created_at  timestamptz not null default now()
);
create index if not exists error_log_created on public.error_log (created_at desc);
alter table public.error_log enable row level security;
revoke all on public.error_log from anon, authenticated;
grant insert on public.error_log to anon, authenticated;
grant select, delete on public.error_log to authenticated;

drop policy if exists "errors: send" on public.error_log;
drop policy if exists "errors: admin read" on public.error_log;
drop policy if exists "errors: admin delete" on public.error_log;
create policy "errors: send" on public.error_log for insert to anon, authenticated
  with check (user_id is not distinct from auth.uid());
create policy "errors: admin read" on public.error_log for select to authenticated using (public.is_admin());
create policy "errors: admin delete" on public.error_log for delete to authenticated using (public.is_admin());

-- ---------- Функции админа (каждая сама проверяет, что вызывает админ) ----------

drop function if exists public.admin_users();
-- Все пользователи: почта, даты, статус и ЧИСЛА записей по видам. Тексты записей не отдаются.
create or replace function public.admin_users()
returns table (
  id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz, confirmed boolean,
  is_admin boolean, banned boolean, deleted_at timestamptz,
  tasks bigint, occurrences bigint, goals bigint, notes bigint, last_activity timestamptz,
  feedback bigint, errors bigint, terms_accepted_at text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  select u.id, u.email::text, u.created_at, u.last_sign_in_at, u.email_confirmed_at is not null,
         exists (select 1 from public.admins a where a.user_id = u.id),
         coalesce(s.banned, false), s.deleted_at,
         coalesce(c.tasks, 0), coalesce(c.occ, 0), coalesce(c.goals, 0), coalesce(c.notes, 0), c.last_at,
         (select count(*) from public.feedback f where f.user_id = u.id),
         (select count(*) from public.error_log e where e.user_id = u.id),
         u.raw_user_meta_data ->> 'terms_accepted_at'
  from auth.users u
  left join public.account_status s on s.user_id = u.id
  left join lateral (
    select count(*) filter (where i.kind = 'task' and not i.deleted)       as tasks,
           count(*) filter (where i.kind = 'occurrence' and not i.deleted) as occ,
           count(*) filter (where i.kind = 'goal' and not i.deleted)       as goals,
           count(*) filter (where i.kind = 'note' and not i.deleted)       as notes,
           max(i.updated_at)                                               as last_at
    from public.items i where i.user_id = u.id
  ) c on true
  order by u.created_at desc;
end $$;

-- ban / unban / delete (можно восстановить) / restore / purge (навсегда, только после delete).
create or replace function public.admin_set_account(target uuid, action text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if action not in ('ban', 'unban', 'delete', 'restore', 'purge') then raise exception 'Неизвестное действие'; end if;
  if target = auth.uid() then raise exception 'Нельзя менять свой аккаунт'; end if;
  if exists (select 1 from public.admins where user_id = target) then raise exception 'Нельзя менять аккаунт админа'; end if;
  if action = 'purge' then
    if not exists (select 1 from public.account_status where user_id = target and deleted_at is not null) then
      raise exception 'Сначала удалите аккаунт';
    end if;
    delete from auth.users where id = target;        -- записи удаляются вместе с ним (on delete cascade)
    return;
  end if;
  insert into public.account_status (user_id) values (target) on conflict (user_id) do nothing;
  update public.account_status set
    banned     = case action when 'ban' then true when 'unban' then false else banned end,
    deleted_at = case action when 'delete' then now() when 'restore' then null else deleted_at end,
    updated_at = now()
  where user_id = target;
end $$;

-- Статистика: только числа.
create or replace function public.admin_stats() returns json
language plpgsql stable security definer set search_path = '' as $$
declare r json;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select json_build_object(
    'users',        (select count(*) from auth.users),
    'new_7d',       (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'new_30d',      (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'active_1d',    (select count(distinct user_id) from public.items where updated_at > now() - interval '1 day'),
    'active_7d',    (select count(distinct user_id) from public.items where updated_at > now() - interval '7 days'),
    'active_30d',   (select count(distinct user_id) from public.items where updated_at > now() - interval '30 days'),
    'banned',       (select count(*) from public.account_status where banned),
    'deleted',      (select count(*) from public.account_status where deleted_at is not null),
    'tasks',        (select count(*) from public.items where kind = 'task' and not deleted),
    'occurrences',  (select count(*) from public.items where kind = 'occurrence' and not deleted),
    'goals',        (select count(*) from public.items where kind = 'goal' and not deleted),
    'notes',        (select count(*) from public.items where kind = 'note' and not deleted),
    'feedback_new', (select count(*) from public.feedback where status = 'new'),
    'errors_1d',    (select coalesce(sum(hits), 0) from public.error_log where created_at > now() - interval '1 day'),
    'errors_7d',    (select coalesce(sum(hits), 0) from public.error_log where created_at > now() - interval '7 days'),
    'days', (
      select json_agg(json_build_object('day', d::date,
        'active', (select count(distinct user_id) from public.items i where i.updated_at >= d and i.updated_at < d + interval '1 day'),
        'new',    (select count(*) from auth.users u where u.created_at >= d and u.created_at < d + interval '1 day')
      ) order by d)
      from generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d
    )
  ) into r;
  return r;
end $$;

revoke all on function public.admin_users() from public;
revoke all on function public.admin_set_account(uuid, text) from public;
revoke all on function public.admin_stats() from public;
grant execute on function public.admin_users() to authenticated;
grant execute on function public.admin_set_account(uuid, text) to authenticated;
grant execute on function public.admin_stats() to authenticated;

-- ---------- Назначить админа ----------
-- Впишите свою почту (ту, с которой входите в Tagebuch) и выполните эту строку вместе со всем файлом:
-- insert into public.admins (user_id) select id from auth.users where email = 'ВАША_ПОЧТА' on conflict do nothing;
