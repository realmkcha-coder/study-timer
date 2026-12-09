-- =========================================================
-- 공부 타이머 v3: 공부 하루 기준을 새벽 6시로, 레이팅(Glicko, chess.com 방식)
--     + 몬스터가 쓰러지면 다음 몬스터를 직접 고르는 배틀, 몬스터 스탯 비공개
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
    - (select count(*) from battles b where b.status in ('done', 'live') and p_uid in (b.a, b.b))
  )::int
$$;

-- ---------- 배틀 엔진: 누가 쓰러지면 멈추고, 쓰러진 쪽이 다음 몬스터를 고름 ----------
-- (tools/battle_sim.py 의 new_state / step / choose / auto_idx 와 똑같은 계산)
alter table public.battles add column if not exists state jsonb;
alter table public.battles add column if not exists deadline timestamptz;
alter table public.battles drop constraint if exists battles_status_check;
alter table public.battles add constraint battles_status_check
  check (status in ('pending', 'declined', 'canceled', 'live', 'done'));

create or replace function public.jints(j jsonb)
returns bigint[] language sql immutable as $$
  select coalesce(array(select x::bigint from jsonb_array_elements_text(j) with ordinality t(x, o) order by o), '{}')
$$;
create or replace function public.battle_gap(p_rage int)
returns bigint language sql immutable as $$ select 1000000::bigint / (p_rage + 500) $$;

create or replace function public.battle_new(p_a jsonb, p_b jsonb, p_seed bigint)
returns jsonb language sql immutable as $$
  select jsonb_build_object('s', greatest(abs(p_seed) % 2147483647, 1),
    'hp', '[600,600,600,600,600,600]'::jsonb, 'g', '[0,0,0,0,0,0]'::jsonb, 'cur', '[0,0]'::jsonb,
    'nt', jsonb_build_array(battle_gap((p_a -> 0 ->> 'rage')::int), battle_gap((p_b -> 0 ->> 'rage')::int)),
    'n', 0, 'wait', null, 't', 0, 'w', null)
$$;

create or replace function public.battle_step(p_st jsonb, p_a jsonb, p_b jsonb)
returns jsonb language plpgsql immutable as $$
declare
  chart constant text := '222222101222222222421211404222241241221122110222422224224201424424122222242224121221422222211212211122424241212144221422242222022222242222224212222222421111242224222224124112442122222422422412122122222042222241122122221411421142122122222442221112412422244222221222221202222222221222222420212222242222224211241222221122222442';
  K constant int := 500; NP constant int := 40; NA constant int := 95;
  SA constant int := 90; CR constant int := 6; GA constant int := 25; GH constant int := 10; MAXA constant int := 160;
  s bigint := (p_st ->> 's')::bigint;
  hp bigint[] := jints(p_st -> 'hp'); g bigint[] := jints(p_st -> 'g');
  cur bigint[] := jints(p_st -> 'cur'); nt bigint[] := jints(p_st -> 'nt');
  n int := (p_st ->> 'n')::int; wt int; tt bigint := (p_st ->> 't')::bigint; w int;
  ty int[]; atk int[]; df int[]; tec int[]; rg int[];
  lg jsonb := '[]'::jsonb; m jsonb;
  sd int; o int; mi int; ti int; mult int; skp int; mv text; pw int; acc int; m2 int;
  hit boolean; crit int; dmg bigint; num bigint; den bigint; ev jsonb; i int;
begin
  for i in 0..5 loop
    m := case when i < 3 then p_a -> i else p_b -> (i - 3) end;
    ty[i + 1] := (m ->> 'type')::int;  atk[i + 1] := (m ->> 'atk')::int;
    df[i + 1] := (m ->> 'def')::int;   tec[i + 1] := (m ->> 'tec')::int;  rg[i + 1] := (m ->> 'rage')::int;
  end loop;
  while n < MAXA loop
    n := n + 1;
    if nt[1] < nt[2] then sd := 0;
    elsif nt[2] < nt[1] then sd := 1;
    else s := s * 48271 % 2147483647; sd := (s % 2)::int;
    end if;
    o := 1 - sd;
    mi := sd * 3 + cur[sd + 1]::int + 1;
    ti := o * 3 + cur[o + 1]::int + 1;
    mult := substr(chart, ty[mi] * 18 + ty[ti] + 1, 1)::int;
    skp := NP * (tec[mi] + K) / K;
    if g[mi] >= 100 then
      mv := 'b'; acc := 100;
      if mult > 0 then pw := skp; m2 := mult; else pw := NP; m2 := 2; end if;
      pw := pw * 5 / 2;
      g[mi] := 0;
    elsif skp * mult * SA > NP * 2 * NA then
      mv := 's'; pw := skp; acc := SA; m2 := mult;
    else
      mv := 'n'; pw := NP; acc := NA; m2 := 2;
    end if;
    s := s * 48271 % 2147483647;
    hit := (s % 100) < acc;
    crit := 0; dmg := 0;
    if hit then
      s := s * 48271 % 2147483647;
      crit := case when (s % 100) < CR then 1 else 0 end;
      s := s * 48271 % 2147483647;
      num := pw::bigint * (atk[mi] + K) * m2 * (85 + s % 16) * (case when crit = 1 then 3 else 2 end);
      den := (df[ti] + K)::bigint * 2 * 100 * 2;
      dmg := greatest(num / den, 1);
      hp[ti] := greatest(0, hp[ti] - dmg);
      g[ti] := g[ti] + GH;
    end if;
    if mv <> 'b' then g[mi] := g[mi] + GA; end if;
    nt[sd + 1] := nt[sd + 1] + battle_gap(rg[mi]);
    ev := jsonb_build_object('s', sd, 'm', mv, 'h', case when hit then 1 else 0 end, 'c', crit,
                             'x', m2, 'd', dmg, 'hp', hp[ti]);
    if hp[ti] = 0 then
      ev := ev || '{"ko": 1}'::jsonb;
      lg := lg || jsonb_build_array(ev);
      if hp[o * 3 + 1] + hp[o * 3 + 2] + hp[o * 3 + 3] = 0 then w := sd;
      else wt := o; tt := nt[sd + 1];
      end if;
      return jsonb_build_object('s', s, 'hp', to_jsonb(hp), 'g', to_jsonb(g), 'cur', to_jsonb(cur),
        'nt', to_jsonb(nt), 'n', n, 'wait', wt, 't', tt, 'w', w, 'ev', lg);
    end if;
    lg := lg || jsonb_build_array(ev);
  end loop;
  -- 시간 초과: 남은 HP 합이 큰 쪽 (같으면 도전자)
  w := case when hp[1] + hp[2] + hp[3] >= hp[4] + hp[5] + hp[6] then 0 else 1 end;
  lg := lg || '[{"to": 1}]'::jsonb;
  return jsonb_build_object('s', s, 'hp', to_jsonb(hp), 'g', to_jsonb(g), 'cur', to_jsonb(cur),
    'nt', to_jsonb(nt), 'n', n, 'wait', null, 't', tt, 'w', w, 'ev', lg);
end $$;

create or replace function public.battle_choose(p_st jsonb, p_side int, p_idx int, p_a jsonb, p_b jsonb)
returns jsonb language plpgsql immutable as $$
declare st jsonb; cur bigint[]; nt bigint[]; r jsonb;
begin
  if (p_st ->> 'wait') is null or (p_st ->> 'wait')::int <> p_side then raise exception '지금은 고를 차례가 아니에요'; end if;
  if p_idx not between 0 and 2 then raise exception '잘못된 선택'; end if;
  if (p_st -> 'hp' ->> (p_side * 3 + p_idx))::int = 0 then raise exception '이미 쓰러진 몬스터예요'; end if;
  cur := jints(p_st -> 'cur'); nt := jints(p_st -> 'nt');
  cur[p_side + 1] := p_idx;
  nt[p_side + 1] := (p_st ->> 't')::bigint
    + battle_gap(((case when p_side = 0 then p_a else p_b end) -> p_idx ->> 'rage')::int) / 2;
  st := p_st || jsonb_build_object('cur', to_jsonb(cur), 'nt', to_jsonb(nt), 'wait', null);
  r := battle_step(st, p_a, p_b);
  return r || jsonb_build_object('ev', jsonb_build_array(jsonb_build_object('sw', 1, 's', p_side, 'i', p_idx)) || (r -> 'ev'));
end $$;

-- 시간 안에 안 고르면: 상대 몬스터에게 상성이 가장 유리한 몬스터 (같으면 앞 번호)
create or replace function public.battle_auto_idx(p_st jsonb, p_a jsonb, p_b jsonb)
returns int language plpgsql immutable as $$
declare
  chart constant text := '222222101222222222421211404222241241221122110222422224224201424424122222242224121221422222211212211122424241212144221422242222022222242222224212222222421111242224222224124112442122222422422412122122222042222241122122221411421142122122222442221112412422244222221222221202222222221222222420212222242222224211241222221122222442';
  sd int := (p_st ->> 'wait')::int; mine jsonb; opp int; i int; my int; sc int; best int; bs int;
begin
  mine := case when sd = 0 then p_a else p_b end;
  opp := ((case when sd = 0 then p_b else p_a end) -> ((p_st -> 'cur' ->> (1 - sd))::int) ->> 'type')::int;
  for i in 0..2 loop
    continue when (p_st -> 'hp' ->> (sd * 3 + i))::int = 0;
    my := (mine -> i ->> 'type')::int;
    sc := substr(chart, my * 18 + opp + 1, 1)::int - substr(chart, opp * 18 + my + 1, 1)::int;
    if bs is null or sc > bs then best := i; bs := sc; end if;
  end loop;
  return best;
end $$;

-- 양쪽 모두 자동 선택으로 끝까지 (테스트용, tools/parity_test.py)
create or replace function public.battle_sim(p_a jsonb, p_b jsonb, p_seed bigint)
returns jsonb language plpgsql immutable as $$
declare st jsonb; lg jsonb;
begin
  st := battle_step(battle_new(p_a, p_b, p_seed), p_a, p_b);
  lg := st -> 'ev';
  while (st ->> 'w') is null loop
    st := battle_choose(st, (st ->> 'wait')::int, battle_auto_idx(st, p_a, p_b), p_a, p_b);
    lg := lg || (st -> 'ev');
  end loop;
  return jsonb_build_object('w', (st ->> 'w')::int, 'log', lg);
end $$;

-- 진행 결과 저장: 끝났으면 승패·레이팅, 아니면 고를 시간 = 새 장면 재생시간(행동당 2.2초) + 25초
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
  if done then perform rate_battle(p_id); end if;
end $$;

create or replace function public.choose_next(p_id bigint, p_idx int)
returns void language plpgsql security definer set search_path = public as $$
declare bt battles; sd int;
begin
  select * into bt from battles where id = p_id for update;
  if not found or auth.uid() is null or auth.uid() not in (bt.a, bt.b) then raise exception '없는 배틀이에요'; end if;
  if bt.status <> 'live' then raise exception '이미 끝난 배틀이에요'; end if;
  sd := case when auth.uid() = bt.a then 0 else 1 end;
  perform battle_save(p_id, battle_choose(bt.state, sd, p_idx, bt.a_team, bt.b_team));
end $$;

-- 고를 시간이 지났으면 자동 선택으로 진행 (배틀 참가자 누구나 호출 가능)
create or replace function public.advance_battle(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare bt battles;
begin
  select * into bt from battles where id = p_id for update;
  if not found or auth.uid() is null or auth.uid() not in (bt.a, bt.b) or bt.status <> 'live' or now() < bt.deadline then return false; end if;
  perform battle_save(p_id, battle_choose(bt.state, (bt.state ->> 'wait')::int,
    battle_auto_idx(bt.state, bt.a_team, bt.b_team), bt.a_team, bt.b_team));
  return true;
end $$;

create or replace function public.advance_overdue()
returns int language plpgsql security definer set search_path = public as $$
declare r record; k int := 0;
begin
  for r in select id from battles where status = 'live' and deadline < now() and auth.uid() in (a, b) loop
    if advance_battle(r.id) then k := k + 1; end if;
  end loop;
  return k;
end $$;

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
  update battles set b_team = team, seed = sd, log = '[]'::jsonb where id = p_id;
  -- 첫 번째로 고른 몬스터끼리 시작, 누가 쓰러질 때까지 진행
  perform battle_save(p_id, battle_step(battle_new(bt.a_team, team, sd), bt.a_team, team));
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
    'live', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'my_turn', (b.state ->> 'wait')::int = case when b.a = auth.uid() then 0 else 1 end,
          'deadline', b.deadline) order by b.id)
        from battles b join profiles p on p.id = case when b.a = auth.uid() then b.b else b.a end
        where b.status = 'live' and auth.uid() in (b.a, b.b)), '[]'),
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
    'log', coalesce(b.log, '[]'::jsonb), 'wait', (b.state ->> 'wait')::int, 'deadline', b.deadline, 'now', now(),
    'a_delta', b.a_delta, 'b_delta', b.b_delta, 'a_rating', b.a_rating, 'b_rating', b.b_rating,
    'a_team', case when b.a = auth.uid() then b.a_team else hide_stats(b.a_team) end,
    'b_team', case when b.b = auth.uid() then b.b_team else hide_stats(b.b_team) end)
  from battles b where b.id = p_id and auth.uid() in (b.a, b.b)
$$;

-- ---------- 실행 권한 ----------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.server_now(), public.login_email(text), public.nickname_taken(text),
  public.battle_sim(jsonb, jsonb, bigint), public.study_day(timestamptz), public.study_day_start(date),
  public.jints(jsonb), public.battle_gap(int), public.battle_new(jsonb, jsonb, bigint),
  public.battle_step(jsonb, jsonb, jsonb), public.battle_choose(jsonb, int, int, jsonb, jsonb),
  public.battle_auto_idx(jsonb, jsonb, jsonb), public.hide_stats(jsonb)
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
  public.choose_next(bigint, int), public.advance_battle(bigint), public.advance_overdue(),
  public.send_friend_request(uuid), public.respond_friend_request(uuid, boolean),
  public.list_posts(bigint), public.get_post(bigint), public.create_post(text, text),
  public.create_comment(bigint, text), public.delete_post(bigint), public.delete_comment(bigint),
  public.report(text, bigint)
to authenticated;
