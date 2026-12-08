-- Tagebuch: удаление аккаунта самим пользователем + дата согласия в админ-панели.
-- Вставить целиком в Supabase → SQL Editor → Run. Повторный запуск безопасен.

-- Пользователь удаляет свой аккаунт: стираются почта, пароль, все записи (items — каскадом),
-- его обращения и ошибки. Админ так себя удалить не может (чтобы не потерять доступ).
create or replace function public.delete_my_account() returns void
language plpgsql volatile security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if exists (select 1 from public.admins where user_id = me) then raise exception 'admin account cannot be deleted here'; end if;
  delete from public.feedback where user_id = me;
  delete from public.error_log where user_id = me;
  delete from auth.users where id = me;
end $$;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- Список пользователей для админа: добавлена дата согласия с условиями.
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

revoke all on function public.admin_users() from public;
grant execute on function public.admin_users() to authenticated;
