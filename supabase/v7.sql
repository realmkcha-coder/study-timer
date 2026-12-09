-- =========================================================
-- 공부 타이머 v7: 배틀 보상 (언더독 배율) + 부자 랭킹은 햇반·쌀만
--   참가비: 둘 다 파이트권 1장 (기존과 같음)
--   이긴 사람: 4장 × 배율.  배율 = 10^((상대 레이팅 - 내 레이팅) / 800), 0.5배 ~ 3배
--     (같은 레이팅 ×1 → +4,  100 낮으면 ×1.33 → +5,  200 낮으면 ×1.78 → +7,
--      400 낮으면 ×3 → +12,  200 높으면 ×0.56 → +2, 최소 2장)
--   진 사람: 1장 추가 차감, 훨씬 약한 상대에게 졌으면(상대 배율 1.5배 이상) 2장. 0장 아래로는 안 내려감
--   레이팅은 배틀 시작 전 기준. 지금까지의 배틀에는 소급하지 않음
-- v6.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.battles add column if not exists a_reward integer;
alter table public.battles add column if not exists b_reward integer;

create or replace function public.reward_mult(p_me double precision, p_opp double precision)
returns double precision language sql immutable as $$
  select least(greatest(power(10, (p_opp - p_me) / 800), 0.5), 3)
$$;

create or replace function public.reward_battle(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare bt battles; ra double precision; rb double precision; wr double precision; lr double precision;
        win int; pen int; loser uuid;
begin
  select * into bt from battles where id = p_id;
  if bt.status <> 'done' or bt.winner is null or bt.a_reward is not null then return; end if;
  ra := coalesce(bt.a_rating - bt.a_delta, 1500);    -- 배틀 전 레이팅
  rb := coalesce(bt.b_rating - bt.b_delta, 1500);
  if bt.winner = 0 then wr := ra; lr := rb; loser := bt.b; else wr := rb; lr := ra; loser := bt.a; end if;
  win := greatest(round(4 * reward_mult(wr, lr))::int, 2);
  pen := case when reward_mult(wr, lr) >= 1.5 then 2 else 1 end;
  pen := least(pen, greatest(tickets_of(loser), 0));
  update battles set a_reward = case when bt.winner = 0 then win else -pen end,
                     b_reward = case when bt.winner = 1 then win else -pen end
  where id = p_id;
end $$;

create or replace function public.battle_save(p_id bigint, p_st jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare ev jsonb := coalesce(p_st -> 'ev', '[]'); done boolean := (p_st ->> 'w') is not null;
begin
  update battles set state = p_st - 'ev', log = coalesce(log, '[]'::jsonb) || ev,
    status = case when done then 'done' else 'live' end,
    winner = (p_st ->> 'w')::smallint,
    deadline = case when done then null else now() + make_interval(secs => jsonb_array_length(ev) * 2.2 + 25) end,
    finished_at = case when done then now() end
  where id = p_id;
  if done then
    perform rate_battle(p_id);
    perform reward_battle(p_id);
  end if;
end $$;

-- 파이트권 = 얻은 것 - 배틀 참가비 + 배틀 보상/차감 - 쌀로 바꾼 것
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
    + coalesce((select sum(case when b.a = p_uid then coalesce(b.a_reward, 0) else coalesce(b.b_reward, 0) end)
                from battles b where b.status = 'done' and p_uid in (b.a, b.b)), 0)
    - coalesce((select ex_tickets from profiles where id = p_uid), 0)
  )::int
$$;

-- 부자 랭킹: 재산 = 햇반×10 + 쌀 (파이트권은 안 셈)
create or replace function public.rich_ranking()
returns table(id uuid, nickname text, bio text, rating integer, provisional boolean,
              tickets integer, rice integer, hetban integer, wealth bigint,
              is_me boolean, last_seen timestamptz, online boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, null::int, p.rice, p.hetban,
         p.hetban::bigint * 10 + p.rice, p.id = auth.uid(), p.last_seen, is_online(p)
  from profiles p
  order by p.hetban::bigint * 10 + p.rice desc, p.hetban desc, p.created_at
  limit 300
$$;

-- 보상을 화면에 보여 주도록 조회 함수 갱신
create or replace function public.get_battle(p_id bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'a', b.a, 'b', b.b, 'status', b.status, 'winner', b.winner,
    'log', coalesce(b.log, '[]'::jsonb), 'wait', (b.state ->> 'wait')::int, 'deadline', b.deadline, 'now', now(),
    'a_delta', b.a_delta, 'b_delta', b.b_delta, 'a_rating', b.a_rating, 'b_rating', b.b_rating,
    'a_reward', b.a_reward, 'b_reward', b.b_reward,
    'a_team', case when b.a = auth.uid() then b.a_team else hide_stats(b.a_team) end,
    'b_team', case when b.b = auth.uid() then b.b_team else hide_stats(b.b_team) end)
  from battles b where b.id = p_id and auth.uid() in (b.a, b.b)
$$;

drop function if exists public.recent_battles(uuid);
create function public.recent_battles(p_uid uuid)
returns table(id uuid, opponent text, opp_rating integer, won boolean, delta integer,
              at timestamptz, battle_id bigint, mine boolean, reward integer)
language sql stable security definer set search_path = public as $$
  select case when b.a = p_uid then b.b else b.a end,
         p.nickname,
         case when b.a = p_uid then b.b_rating else b.a_rating end,
         (b.a = p_uid and b.winner = 0) or (b.b = p_uid and b.winner = 1),
         case when b.a = p_uid then b.a_delta else b.b_delta end,
         b.finished_at, b.id, auth.uid() in (b.a, b.b),
         case when auth.uid() = p_uid then case when b.a = p_uid then b.a_reward else b.b_reward end end
  from battles b
  join profiles p on p.id = case when b.a = p_uid then b.b else b.a end
  where b.status = 'done' and p_uid in (b.a, b.b)
  order by b.finished_at desc limit 15
$$;

create or replace function public.my_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tickets', tickets_of(auth.uid()),
    'monsters', (select count(*) from monsters where owner = auth.uid()),
    'rating', (select round(rating)::int from profiles where id = auth.uid()),
    'provisional', (select rd > 110 from profiles where id = auth.uid()),
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'from', p.nickname,
          'from_id', b.a, 'from_rating', round(p.rating)::int, 'at', b.created_at) order by b.id)
        from battles b join profiles p on p.id = b.a
        where b.b = auth.uid() and b.status = 'pending' and b.created_at > now() - interval '10 minutes'), '[]'),
    'outgoing', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'to', p.nickname,
          'to_id', b.b, 'at', b.created_at) order by b.id)
        from battles b join profiles p on p.id = b.b
        where b.a = auth.uid() and b.status = 'pending' and b.created_at > now() - interval '10 minutes'), '[]'),
    'live', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'my_turn', (b.state ->> 'wait')::int = case when b.a = auth.uid() then 0 else 1 end,
          'deadline', b.deadline) order by b.id)
        from battles b join profiles p on p.id = case when b.a = auth.uid() then b.b else b.a end
        where b.status = 'live' and auth.uid() in (b.a, b.b)), '[]'),
    'results', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'status', b.status, 'won', b.winner = 0, 'delta', b.a_delta, 'rating', b.a_rating,
          'reward', b.a_reward) order by b.id)
        from battles b join profiles p on p.id = b.b
        where b.a = auth.uid() and not b.a_seen and b.status in ('done', 'declined')), '[]'),
    'friend_reqs', coalesce((select jsonb_agg(jsonb_build_object('id', r.from_id, 'nickname', p.nickname,
          'rating', round(p.rating)::int))
        from friend_requests r join profiles p on p.id = r.from_id where r.to_id = auth.uid()), '[]')
  )
$$;

revoke execute on function public.reward_mult(double precision, double precision), public.reward_battle(bigint),
  public.battle_save(bigint, jsonb), public.tickets_of(uuid), public.rich_ranking(), public.get_battle(bigint),
  public.recent_battles(uuid), public.my_status() from public, anon;
grant execute on function public.reward_mult(double precision, double precision) to anon, authenticated;
grant execute on function public.tickets_of(uuid), public.rich_ranking(), public.get_battle(bigint),
  public.recent_battles(uuid), public.my_status() to authenticated;
