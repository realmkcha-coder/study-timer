-- =========================================================
-- 공부 타이머 v6: 교환소 (파이트권 10장 → 쌀 1개, 쌀 10개 → 햇반 1개) + 부자 랭킹
-- v5.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.profiles add column if not exists ex_tickets integer not null default 0;  -- 쌀로 바꾼 파이트권
alter table public.profiles add column if not exists rice integer not null default 0;
alter table public.profiles add column if not exists hetban integer not null default 0;

-- 파이트권 = 얻은 것 - 배틀에 쓴 것 - 쌀로 바꾼 것
create or replace function public.tickets_of(p_uid uuid)
returns integer language sql stable security definer set search_path = public as $$
  with t as (select study_day(now()) as d),
  live as (
    select coalesce(floor(extract(epoch from now() - greatest(p.running_since,
             study_day_start((select d from t)))))::int, 0) as sec
    from profiles p where p.id = p_uid and p.running_since is not null
  )
  select (10
    + coalesce((select sum(
        (case when x.day = (select d from t)
              then x.study_sec + coalesce((select sec from live), 0)
              else x.study_sec end) / 1800 * 10
        + x.break_cnt / 100) from daily x where x.user_id = p_uid), 0)
    + case when not exists (select 1 from daily x where x.user_id = p_uid and x.day = (select d from t))
           then coalesce((select sec from live), 0) / 1800 * 10 else 0 end
    - (select count(*) from battles b where b.status in ('done', 'live') and p_uid in (b.a, b.b))
    - coalesce((select ex_tickets from profiles where id = p_uid), 0)
  )::int
$$;

-- 교환: p_kind = 'rice' (파이트권 10 → 쌀 1) / 'hetban' (쌀 10 → 햇반 1), p_n 개
create or replace function public.exchange(p_kind text, p_n int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p profiles; free int;
begin
  if me is null then raise exception '로그인이 필요해요'; end if;
  if p_n is null or p_n < 1 or p_n > 100000 then raise exception '개수를 확인해 주세요'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));      -- 배틀 시작과 동시에 바꾸지 않게
  select * into p from profiles where id = me for update;
  if p_kind = 'rice' then
    -- 보낸 도전에 묶인 파이트권은 못 바꿈
    free := tickets_of(me) - (select count(*) from battles where a = me and status = 'pending'
                              and created_at > now() - interval '10 minutes');
    if free < p_n * 10 then raise exception '파이트권이 부족해요 (쌀 1개 = 파이트권 10장)'; end if;
    update profiles set ex_tickets = ex_tickets + p_n * 10, rice = rice + p_n where id = me;
  elsif p_kind = 'hetban' then
    if p.rice < p_n * 10 then raise exception '쌀이 부족해요 (햇반 1개 = 쌀 10개)'; end if;
    update profiles set rice = rice - p_n * 10, hetban = hetban + p_n where id = me;
  else
    raise exception '잘못된 교환이에요';
  end if;
  select * into p from profiles where id = me;
  return jsonb_build_object('tickets', tickets_of(me), 'rice', p.rice, 'hetban', p.hetban);
end $$;

create or replace function public.my_wallet()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tickets', tickets_of(p.id), 'rice', p.rice, 'hetban', p.hetban)
  from profiles p where p.id = auth.uid()
$$;

-- 부자 랭킹: 재산 = 햇반×10 + 쌀 (쌀 개수로 환산, 파이트권은 안 셈)
create or replace function public.rich_ranking()
returns table(id uuid, nickname text, bio text, rating integer, provisional boolean,
              tickets integer, rice integer, hetban integer, wealth bigint,
              is_me boolean, last_seen timestamptz, online boolean)
language sql stable security definer set search_path = public as $$
  select x.id, x.nickname, x.bio, x.rating, x.provisional, x.tickets, x.rice, x.hetban,
         x.hetban::bigint * 10 + x.rice, x.is_me, x.last_seen, x.online
  from (
    select p.id, p.nickname, p.bio, round(p.rating)::int as rating, p.rd > 110 as provisional,
           tickets_of(p.id) as tickets, p.rice, p.hetban, p.id = auth.uid() as is_me,
           p.last_seen, is_online(p) as online, p.created_at
    from profiles p
  ) x
  order by 9 desc, x.hetban desc, x.rice desc, x.created_at
  limit 300
$$;

revoke execute on function public.exchange(text, int), public.my_wallet(), public.rich_ranking() from public, anon;
grant execute on function public.exchange(text, int), public.my_wallet(), public.rich_ranking() to authenticated;
