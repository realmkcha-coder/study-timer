-- =========================================================
-- 공부 타이머 v3: 공부 하루 기준을 새벽 6시로, 레이팅(Glicko, chess.com 방식)
-- v2.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

-- ---------- 공부 하루: 한국 시간 새벽 6시 ~ 다음 날 새벽 6시 ----------
create or replace function public.study_day(ts timestamptz)
returns date language sql immutable as $$
  select ((ts at time zone 'Asia/Seoul') - interval '6 hours')::date
$$;
create or replace function public.study_day_start(d date)
returns timestamptz language sql immutable as $$
  select (d::timestamp + interval '6 hours') at time zone 'Asia/Seoul'
$$;

create or replace function public.stop_timer(p_end timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare s timestamptz; e timestamptz; d date; seg_end timestamptz;
begin
  select running_since into s from profiles where id = auth.uid() for update;
  if s is null then return; end if;
  e := least(coalesce(p_end, now()), now());
  if e < s then e := s; end if;
  while s < e loop
    d := study_day(s);
    seg_end := least(e, study_day_start(d + 1));
    insert into daily(user_id, day, study_sec)
    values (auth.uid(), d, floor(extract(epoch from seg_end - s))::int)
    on conflict (user_id, day) do update set study_sec = daily.study_sec + excluded.study_sec;
    s := seg_end;
  end loop;
  update profiles set running_since = null where id = auth.uid();
end $$;

create or replace function public.add_break(p_n integer default 1)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_n < 1 or p_n > 1000 then raise exception '잘못된 횟수'; end if;
  insert into daily(user_id, day, break_cnt)
  values (auth.uid(), study_day(now()), p_n)
  on conflict (user_id, day) do update set break_cnt = daily.break_cnt + excluded.break_cnt;
end $$;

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
    - (select count(*) from battles b where b.status = 'done' and p_uid in (b.a, b.b))
  )::int
$$;

-- ---------- 레이팅 ----------
alter table public.profiles add column if not exists rating double precision not null default 1500;
alter table public.profiles add column if not exists rd double precision not null default 350;
alter table public.profiles add column if not exists rated_at timestamptz;
alter table public.battles add column if not exists a_delta integer;
alter table public.battles add column if not exists b_delta integer;
alter table public.battles add column if not exists a_rating integer;
alter table public.battles add column if not exists b_rating integer;

-- Glicko-1 (chess.com 방식). 판마다 바로 반영, 오래 쉬면 RD(불확실도)가 다시 커짐
create or replace function public.rate_battle(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare
  bt battles; pa profiles; pb profiles;
  q constant double precision := ln(10) / 400;
  c2 constant double precision := 18.0 ^ 2;       -- 하루에 RD^2 가 c^2 만큼 증가 (약 1년이면 350으로)
  rda double precision; rdb double precision; ga double precision; gb double precision;
  ea double precision; eb double precision; d2a double precision; d2b double precision;
  sa double precision; na double precision; nb double precision; nrda double precision; nrdb double precision;
  ts timestamptz;
begin
  select * into bt from battles where id = p_id;
  if bt.status <> 'done' or bt.winner is null then return; end if;
  ts := coalesce(bt.finished_at, now());
  select * into pa from profiles where id = bt.a for update;
  select * into pb from profiles where id = bt.b for update;
  rda := least(sqrt(pa.rd ^ 2 + c2 * greatest(extract(epoch from ts - coalesce(pa.rated_at, ts)) / 86400, 0)), 350);
  rdb := least(sqrt(pb.rd ^ 2 + c2 * greatest(extract(epoch from ts - coalesce(pb.rated_at, ts)) / 86400, 0)), 350);
  gb := 1 / sqrt(1 + 3 * q ^ 2 * rdb ^ 2 / pi() ^ 2);    -- 상대(b)의 g
  ga := 1 / sqrt(1 + 3 * q ^ 2 * rda ^ 2 / pi() ^ 2);
  ea := 1 / (1 + 10 ^ (-gb * (pa.rating - pb.rating) / 400));
  eb := 1 / (1 + 10 ^ (-ga * (pb.rating - pa.rating) / 400));
  d2a := 1 / (q ^ 2 * gb ^ 2 * ea * (1 - ea));
  d2b := 1 / (q ^ 2 * ga ^ 2 * eb * (1 - eb));
  sa := case when bt.winner = 0 then 1 else 0 end;
  na := pa.rating + q / (1 / rda ^ 2 + 1 / d2a) * gb * (sa - ea);
  nb := pb.rating + q / (1 / rdb ^ 2 + 1 / d2b) * ga * ((1 - sa) - eb);
  nrda := greatest(sqrt(1 / (1 / rda ^ 2 + 1 / d2a)), 50);
  nrdb := greatest(sqrt(1 / (1 / rdb ^ 2 + 1 / d2b)), 50);
  update profiles set rating = na, rd = nrda, rated_at = ts where id = bt.a;
  update profiles set rating = nb, rd = nrdb, rated_at = ts where id = bt.b;
  update battles set a_delta = round(na)::int - round(pa.rating)::int, b_delta = round(nb)::int - round(pb.rating)::int,
         a_rating = round(na)::int, b_rating = round(nb)::int
  where id = p_id;
end $$;

create or replace function public.respond_challenge(p_id bigint, p_accept boolean, p_team bigint[] default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare bt battles; team jsonb; sd bigint; res jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  select * into bt from battles where id = p_id for update;
  if not found or bt.b <> auth.uid() then raise exception '없는 도전이에요'; end if;
  if bt.status <> 'pending' then raise exception '이미 끝난 도전이에요'; end if;
  if bt.created_at < now() - interval '10 minutes' then raise exception '도전이 만료됐어요 (10분)'; end if;
  if not p_accept then
    update battles set status = 'declined', finished_at = now() where id = p_id;
    return p_id;
  end if;
  perform lock_users(bt.a, bt.b);
  team := team_snapshot(p_team);
  if tickets_of(bt.b) < 1 then raise exception '파이트권이 없어요'; end if;
  if tickets_of(bt.a) < 1 then raise exception '도전한 친구의 파이트권이 없어져서 배틀할 수 없어요'; end if;
  sd := floor(random() * 2147483645)::bigint + 1;
  res := battle_sim(bt.a_team, team, sd);
  update battles set status = 'done', b_team = team, seed = sd,
         winner = (res ->> 'w')::smallint, log = res -> 'log', finished_at = now()
  where id = p_id;
  perform rate_battle(p_id);
  return p_id;
end $$;

-- 지금까지의 배틀로 레이팅을 처음부터 다시 계산 (이 파일을 다시 실행해도 같은 결과)
do $$
declare r record;
begin
  update public.profiles set rating = 1500, rd = 350, rated_at = null;
  for r in select id from public.battles where status = 'done' order by finished_at, id loop
    perform public.rate_battle(r.id);
  end loop;
end $$;

-- ---------- 닉네임 옆 레이팅이 나오도록 조회 함수들 갱신 ----------
drop function if exists public.friend_summary();
create function public.friend_summary()
returns table(id uuid, nickname text, friend_code text, running_since timestamptz,
              today_sec integer, today_cnt integer, total_cnt bigint, is_me boolean,
              rating integer, provisional boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname,
         case when p.id = auth.uid() then p.friend_code end,
         p.running_since,
         coalesce(t.study_sec, 0), coalesce(t.break_cnt, 0),
         coalesce((select sum(d.break_cnt) from daily d where d.user_id = p.id), 0),
         p.id = auth.uid(), round(p.rating)::int, p.rd > 110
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
              can_fight boolean, is_me boolean, is_friend boolean, req_sent boolean, req_got boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, w.wins, w.losses,
         (select count(*) from monsters m where m.owner = p.id),
         tickets_of(p.id) > 0,
         p.id = auth.uid(),
         exists (select 1 from friends f where f.user_id = auth.uid() and f.friend_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = auth.uid() and r.to_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = p.id and r.to_id = auth.uid())
  from profiles p
  cross join lateral (
    select count(*) filter (where (b.a = p.id and b.winner = 0) or (b.b = p.id and b.winner = 1)) as wins,
           count(*) filter (where (b.a = p.id and b.winner = 1) or (b.b = p.id and b.winner = 0)) as losses
    from battles b where b.status = 'done' and p.id in (b.a, b.b)
  ) w
  order by p.rating desc, w.wins desc, p.created_at
  limit 300
$$;

drop function if exists public.recent_battles(uuid);
create function public.recent_battles(p_uid uuid)
returns table(id uuid, opponent text, opp_rating integer, won boolean, delta integer,
              at timestamptz, battle_id bigint, mine boolean)
language sql stable security definer set search_path = public as $$
  select case when b.a = p_uid then b.b else b.a end,
         p.nickname,
         case when b.a = p_uid then b.b_rating else b.a_rating end,
         (b.a = p_uid and b.winner = 0) or (b.b = p_uid and b.winner = 1),
         case when b.a = p_uid then b.a_delta else b.b_delta end,
         b.finished_at, b.id, auth.uid() in (b.a, b.b)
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
    'results', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'status', b.status, 'won', b.winner = 0, 'delta', b.a_delta, 'rating', b.a_rating) order by b.id)
        from battles b join profiles p on p.id = b.b
        where b.a = auth.uid() and not b.a_seen and b.status in ('done', 'declined')), '[]'),
    'friend_reqs', coalesce((select jsonb_agg(jsonb_build_object('id', r.from_id, 'nickname', p.nickname,
          'rating', round(p.rating)::int))
        from friend_requests r join profiles p on p.id = r.from_id where r.to_id = auth.uid()), '[]')
  )
$$;

-- ---------- 몬스터 스탯 비공개 ----------
-- 배틀 테이블을 직접 읽지 못하게 하고, 상대 팀은 이름·타입만 내려줌
revoke select on public.battles from authenticated;
create or replace function public.hide_stats(team jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', m ->> 'name', 'type', (m ->> 'type')::int)
         order by ord), '[]'::jsonb)
  from jsonb_array_elements(team) with ordinality as x(m, ord)
$$;
create or replace function public.get_battle(p_id bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'a', b.a, 'b', b.b, 'status', b.status, 'winner', b.winner,
    'log', b.log, 'a_delta', b.a_delta, 'b_delta', b.b_delta, 'a_rating', b.a_rating, 'b_rating', b.b_rating,
    'a_team', case when b.a = auth.uid() then b.a_team else hide_stats(b.a_team) end,
    'b_team', case when b.b = auth.uid() then b.b_team else hide_stats(b.b_team) end)
  from battles b where b.id = p_id and auth.uid() in (b.a, b.b)
$$;

-- ---------- 실행 권한 ----------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.server_now(), public.login_email(text), public.nickname_taken(text),
  public.battle_sim(jsonb, jsonb, bigint), public.study_day(timestamptz), public.study_day_start(date)
to anon, authenticated;
grant execute on function
  public.ensure_profile(text, text), public.set_nickname(text), public.set_bio(text), public.delete_account(),
  public.start_timer(), public.stop_timer(timestamptz), public.add_break(integer),
  public.add_friend(text), public.remove_friend(uuid), public.import_days(jsonb),
  public.friend_summary(), public.is_me_or_friend(uuid), public.tickets_of(uuid),
  public.create_monster(text, int, int, int, int, int), public.delete_monster(bigint),
  public.challenge(uuid, bigint[]), public.respond_challenge(bigint, boolean, bigint[]),
  public.cancel_challenge(bigint), public.mark_seen(bigint), public.my_status(),
  public.ranking(), public.recent_battles(uuid), public.get_battle(bigint),
  public.send_friend_request(uuid), public.respond_friend_request(uuid, boolean),
  public.list_posts(bigint), public.get_post(bigint), public.create_post(text, text),
  public.create_comment(bigint, text), public.delete_post(bigint), public.delete_comment(bigint),
  public.report(text, bigint)
to authenticated;
