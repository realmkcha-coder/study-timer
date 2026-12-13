-- v16: 파이트권 계산 고침 (다시 실행해도 안전)
-- 타이머를 켠 채 새벽 6시(공부 하루 경계)를 넘기면, 어제 몫 공부시간의 파이트권이
-- 타이머를 끌 때까지 빠져서 파이트권이 갑자기 줄거나 음수가 되던 문제.
-- 켜져 있는 타이머를 공부 날짜별로 나눠서 각 날짜에 더함 (끌 때 stop_timer 가 나누는 방식과 같음)

create or replace function public.tickets_of(p_uid uuid)
returns integer language sql stable security definer set search_path = public as $$
  with rs as (
    select running_since as s from profiles where id = p_uid and running_since is not null and running_since < now()
  ),
  live as (
    select g.d,
           floor(extract(epoch from least(now(), study_day_start(g.d + 1)) - greatest(rs.s, study_day_start(g.d))))::int as sec
    from rs cross join lateral (
      select gs::date as d
      from generate_series(study_day(rs.s)::timestamp, study_day(now())::timestamp, interval '1 day') gs
    ) g
  ),
  days as (
    select coalesce(x.study_sec, 0) + coalesce(l.sec, 0) as sec, coalesce(x.break_cnt, 0) as bc
    from (select * from daily where user_id = p_uid) x
    full join live l on l.d = x.day
  )
  select (10
    + coalesce((select sum(sec / 1800 * 10 + bc / 100) from days), 0)
    - (select count(*) from battles b where b.status in ('done', 'live') and p_uid in (b.a, b.b))
    + coalesce((select sum(case when b.a = p_uid then coalesce(b.a_reward, 0) else coalesce(b.b_reward, 0) end)
                from battles b where b.status = 'done' and p_uid in (b.a, b.b)), 0)
    - coalesce((select ex_tickets from profiles where id = p_uid), 0)
  )::int
$$;

revoke execute on function public.tickets_of(uuid) from public, anon;
grant execute on function public.tickets_of(uuid) to authenticated;
