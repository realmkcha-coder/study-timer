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


-- ---------- 🎁 선물함: 접속하면 문구와 함께 받기 ----------
create table if not exists public.gifts (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  code text not null,                     -- 같은 선물을 두 번 넣지 않게
  gacha int not null default 0,
  title text not null,
  msg text not null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, code)
);
alter table public.gifts enable row level security;   -- 직접 읽기/쓰기 금지 (함수로만)

-- 안 받은 선물을 받고 지갑에 더함. 받은 선물 목록을 돌려줌
create or replace function public.claim_gifts()
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  with g as (
    update gifts set claimed_at = now()
    where user_id = auth.uid() and claimed_at is null
    returning gacha, title, msg
  )
  select coalesce(jsonb_agg(jsonb_build_object('gacha', gacha, 'title', title, 'msg', msg)), '[]'::jsonb) into res from g;
  update profiles set gacha = gacha + coalesce((select sum((x->>'gacha')::int) from jsonb_array_elements(res) x), 0)
  where id = auth.uid();
  return res;
end $$;
revoke execute on function public.claim_gifts() from public, anon;
grant execute on function public.claim_gifts() to authenticated;

-- 버그 제보 감사 선물: 저세민인데일민이라고불러주세요 님께 가챠권 500장
insert into public.gifts(user_id, code, gacha, title, msg)
select id, 'bugreport-2026-12-13', 500, '🐞 버그 제보 감사 선물',
       '집중깨기 기록이 안 올라가던 버그와 파이트권이 음수가 되던 버그를 알려줘서 정말 고마워요! 덕분에 고칠 수 있었어요. 감사의 의미로 가챠권 500장을 드려요 🎁'
from public.profiles where nickname = '저세민인데일민이라고불러주세요'
on conflict (user_id, code) do nothing;

-- 결과 확인: 아래에 1줄이 보이면 선물이 등록된 거예요
select p.nickname, g.gacha, g.claimed_at from public.gifts g join public.profiles p on p.id = g.user_id
where g.code = 'bugreport-2026-12-13';