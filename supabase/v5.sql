-- =========================================================
-- 공부 타이머 v5: 온라인/오프라인 · 최근 접속 표시
--   앱 화면을 보고 있으면 30초마다 접속 신호 → 온라인
--   화면을 나가면 바로 오프라인, 신호가 70초 끊겨도 오프라인. "N분 전 접속" 표시
-- v4.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.profiles add column if not exists last_seen timestamptz;
alter table public.profiles add column if not exists away boolean not null default true;

create or replace function public.ping(p_on boolean default true)
returns void language sql security definer set search_path = public as $$
  update profiles set last_seen = now(), away = not p_on where id = auth.uid()
$$;

create or replace function public.is_online(p profiles)
returns boolean language sql stable as $$
  select not p.away and p.last_seen > now() - interval '70 seconds'
$$;

drop function if exists public.friend_summary();
create function public.friend_summary()
returns table(id uuid, nickname text, friend_code text, running_since timestamptz,
              today_sec integer, today_cnt integer, total_cnt bigint, is_me boolean,
              rating integer, provisional boolean, last_seen timestamptz, online boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname,
         case when p.id = auth.uid() then p.friend_code end,
         p.running_since,
         coalesce(t.study_sec, 0), coalesce(t.break_cnt, 0),
         coalesce((select sum(d.break_cnt) from daily d where d.user_id = p.id), 0),
         p.id = auth.uid(), round(p.rating)::int, p.rd > 110,
         p.last_seen, is_online(p)
  from profiles p
  left join daily t on t.user_id = p.id and t.day = study_day(now())
  where p.id = auth.uid()
     or p.id in (select friend_id from friends where user_id = auth.uid())
  order by (p.id = auth.uid()) desc, p.nickname
$$;

drop function if exists public.ranking();
create function public.ranking()
returns table(id uuid, nickname text, bio text, rating integer, provisional boolean,
              wins bigint, losses bigint, monsters bigint,
              can_fight boolean, is_me boolean, is_friend boolean, req_sent boolean, req_got boolean,
              last_seen timestamptz, online boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, w.wins, w.losses,
         (select count(*) from monsters m where m.owner = p.id),
         tickets_of(p.id) > 0,
         p.id = auth.uid(),
         exists (select 1 from friends f where f.user_id = auth.uid() and f.friend_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = auth.uid() and r.to_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = p.id and r.to_id = auth.uid()),
         p.last_seen, is_online(p)
  from profiles p
  cross join lateral (
    select count(*) filter (where (b.a = p.id and b.winner = 0) or (b.b = p.id and b.winner = 1)) as wins,
           count(*) filter (where (b.a = p.id and b.winner = 1) or (b.b = p.id and b.winner = 0)) as losses
    from battles b where b.status = 'done' and p.id in (b.a, b.b)
  ) w
  order by p.rating desc, w.wins desc, p.created_at
  limit 300
$$;

revoke execute on function public.ping(boolean), public.is_online(profiles),
  public.friend_summary(), public.ranking() from public, anon;
grant execute on function public.ping(boolean), public.friend_summary(), public.ranking() to authenticated;
