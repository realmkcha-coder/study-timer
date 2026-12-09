-- =========================================================
-- 공부 타이머 v2: 닉네임+PIN 로그인, 자기소개, 도감/배틀/파이트권, 랭킹,
--                 친구 신청, 게시판(신고 5회 자동 삭제), 회원 탈퇴
-- schema.sql 을 실행한 뒤에, 이 파일 전체를 SQL Editor 에 붙여넣고 Run.
-- 여러 번 실행해도 안전합니다.
-- =========================================================

-- ---------- 프로필 확장 ----------
alter table public.profiles add column if not exists bio text not null default '';
alter table public.profiles add column if not exists login_email text;
do $$ begin
  alter table public.profiles add constraint profiles_bio_len check (char_length(bio) <= 100);
exception when duplicate_object then null; end $$;
do $$ begin
  create unique index profiles_nick_lower on public.profiles (lower(nickname));
exception when duplicate_table then null;
          when unique_violation then raise notice '닉네임 중복이 있어 고유 인덱스를 만들지 못했어요';
end $$;

-- ---------- 새 테이블 ----------
create table if not exists public.monsters (
  id         bigserial primary key,
  owner      uuid not null references public.profiles(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 12),
  type       smallint not null check (type between 0 and 17),
  atk        smallint not null check (atk  between 0 and 1000),
  def        smallint not null check (def  between 0 and 1000),
  tec        smallint not null check (tec  between 0 and 1000),
  rage       smallint not null check (rage between 0 and 1000),
  created_at timestamptz not null default now(),
  check (atk + def + tec + rage = 1000)
);
create index if not exists monsters_owner on public.monsters(owner);

create table if not exists public.battles (
  id          bigserial primary key,
  a           uuid not null references public.profiles(id) on delete cascade,  -- 도전한 사람
  b           uuid not null references public.profiles(id) on delete cascade,  -- 도전받은 사람
  status      text not null default 'pending'
              check (status in ('pending', 'declined', 'canceled', 'done')),
  a_team      jsonb not null,
  b_team      jsonb,
  seed        bigint,
  winner      smallint,               -- 0 = a 승, 1 = b 승
  log         jsonb,
  a_seen      boolean not null default false,
  created_at  timestamptz not null default now(),
  finished_at timestamptz,
  check (a <> b)
);
create index if not exists battles_a on public.battles(a, status);
create index if not exists battles_b on public.battles(b, status);

create table if not exists public.friend_requests (
  from_id    uuid not null references public.profiles(id) on delete cascade,
  to_id      uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (from_id, to_id),
  check (from_id <> to_id)
);

create table if not exists public.posts (
  id         bigserial primary key,
  author     uuid not null references public.profiles(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 60),
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create table if not exists public.comments (
  id         bigserial primary key,
  post_id    bigint not null references public.posts(id) on delete cascade,
  author     uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists comments_post on public.comments(post_id);
create table if not exists public.reports (
  kind      char(1) not null check (kind in ('p', 'c')),
  target    bigint not null,
  reporter  uuid not null references public.profiles(id) on delete cascade,
  primary key (kind, target, reporter)
);

alter table public.monsters        enable row level security;
alter table public.battles         enable row level security;
alter table public.friend_requests enable row level security;
alter table public.posts           enable row level security;
alter table public.comments        enable row level security;
alter table public.reports         enable row level security;

drop policy if exists "own monsters" on public.monsters;
create policy "own monsters" on public.monsters for select to authenticated using (owner = auth.uid());
drop policy if exists "my battles" on public.battles;
create policy "my battles" on public.battles for select to authenticated using (auth.uid() in (a, b));
grant select on public.monsters, public.battles to authenticated;
-- friend_requests / posts / comments / reports 는 함수로만 접근

-- ---------- 계정 ----------
create or replace function public.login_email(p_nick text)
returns text language sql stable security definer set search_path = public as $$
  select login_email from profiles where lower(nickname) = lower(trim(p_nick)) limit 1
$$;

create or replace function public.nickname_taken(p_nick text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where lower(nickname) = lower(trim(p_nick)))
$$;

drop function if exists public.ensure_profile(text);
create or replace function public.ensure_profile(p_nickname text default null, p_bio text default '')
returns public.profiles language plpgsql security definer set search_path = public as $$
declare r profiles; nick text; em text; tries int := 0;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  select * into r from profiles where id = auth.uid();
  if found then return r; end if;
  em := (select email from auth.users where id = auth.uid());
  nick := left(coalesce(nullif(trim(p_nickname), ''), '공부러'), 20);
  loop
    begin
      insert into profiles(id, nickname, bio, login_email)
      values (auth.uid(), nick, left(coalesce(trim(p_bio), ''), 100),
              case when em like '%@studytimer.app' then em end)
      returning * into r;
      return r;
    exception when unique_violation then
      select * into r from profiles where id = auth.uid();
      if found then return r; end if;
      tries := tries + 1;
      if tries > 20 then raise; end if;
      -- 닉네임이 겹치면 숫자를 붙임 (친구코드가 겹친 경우엔 그냥 다시)
      if exists (select 1 from profiles where lower(nickname) = lower(nick)) then
        nick := left(coalesce(nullif(trim(p_nickname), ''), '공부러'), 16) || (floor(random() * 9000) + 1000)::int;
      end if;
    end;
  end loop;
end $$;

create or replace function public.set_nickname(p_nickname text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if char_length(trim(p_nickname)) not between 1 and 20 then
    raise exception '닉네임은 1~20자로 해주세요';
  end if;
  if exists (select 1 from profiles where lower(nickname) = lower(trim(p_nickname)) and id <> auth.uid()) then
    raise exception '이미 있는 닉네임이에요';
  end if;
  update profiles set nickname = trim(p_nickname) where id = auth.uid();
end $$;

create or replace function public.set_bio(p_bio text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if char_length(trim(p_bio)) > 100 then raise exception '자기소개는 100자까지예요'; end if;
  update profiles set bio = trim(p_bio) where id = auth.uid();
end $$;

create or replace function public.delete_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ---------- 파이트권 ----------
-- 처음 10장 + 날마다 (공부 30분당 10장, 집중깨기 100회당 1장) - 배틀 1번에 1장
create or replace function public.tickets_of(p_uid uuid)
returns integer language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Seoul')::date as d),
  live as (
    select coalesce(floor(extract(epoch from now() - greatest(p.running_since,
             ((select d from t)::timestamp at time zone 'Asia/Seoul'))))::int, 0) as sec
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

-- ---------- 도감 ----------
create or replace function public.create_monster(p_name text, p_type int, p_atk int, p_def int, p_tec int, p_rage int)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  perform 1 from profiles where id = auth.uid() for update;
  if (select count(*) from monsters where owner = auth.uid()) >= 50 then
    raise exception '도감은 50마리까지예요';
  end if;
  if char_length(trim(p_name)) not between 1 and 12 then raise exception '이름은 1~12자로 해주세요'; end if;
  if p_type not between 0 and 17 then raise exception '타입을 골라 주세요'; end if;
  if least(p_atk, p_def, p_tec, p_rage) < 0 or p_atk + p_def + p_tec + p_rage <> 1000 then
    raise exception '스탯 합계가 1000이어야 해요';
  end if;
  insert into monsters(owner, name, type, atk, def, tec, rage)
  values (auth.uid(), trim(p_name), p_type, p_atk, p_def, p_tec, p_rage) returning id into nid;
  return nid;
end $$;

create or replace function public.delete_monster(p_id bigint)
returns void language sql security definer set search_path = public as $$
  delete from monsters where id = p_id and owner = auth.uid()
$$;

-- ---------- 배틀 엔진 (tools/battle_sim.py 와 똑같은 계산) ----------
create or replace function public.battle_sim(p_a jsonb, p_b jsonb, p_seed bigint)
returns jsonb language plpgsql immutable as $$
declare
  chart constant text := '222222101222222222421211404222241241221122110222422224224201424424122222242224121221422222211212211122424241212144221422242222022222242222224212222222421111242224222224124112442122222422422412122122222042222241122122221411421142122122222442221112412422244222221222221202222222221222222420212222242222224211241222221122222442';
  K constant int := 500; HPV constant int := 600; NP constant int := 40; NA constant int := 95;
  SA constant int := 90; CR constant int := 6; GA constant int := 25; GH constant int := 10;
  SPD constant bigint := 1000000; MAXA constant int := 160;
  s bigint := greatest(abs(p_seed) % 2147483647, 1);
  ty int[]; atk int[]; df int[]; tec int[]; rg int[]; hp int[]; g int[];
  cur int[] := array[0, 0]; nt bigint[];
  lg jsonb := '[]'::jsonb; winner int; m jsonb;
  sd int; o int; mi int; ti int; mult int; skp int; mv text; pw int; acc int; m2 int;
  hit boolean; crit int; dmg int; num bigint; den bigint; ev jsonb; i int; r int; h0 int; h1 int;
begin
  for i in 0..5 loop
    m := case when i < 3 then p_a -> i else p_b -> (i - 3) end;
    ty[i + 1] := (m ->> 'type')::int;  atk[i + 1] := (m ->> 'atk')::int;
    df[i + 1] := (m ->> 'def')::int;   tec[i + 1] := (m ->> 'tec')::int;
    rg[i + 1] := (m ->> 'rage')::int;  hp[i + 1] := HPV;  g[i + 1] := 0;
  end loop;
  nt := array[SPD / (rg[1] + K), SPD / (rg[4] + K)];
  for i in 1..MAXA loop
    if nt[1] < nt[2] then sd := 0;
    elsif nt[2] < nt[1] then sd := 1;
    else s := s * 48271 % 2147483647; sd := (s % 2)::int;
    end if;
    o := 1 - sd;
    mi := sd * 3 + cur[sd + 1] + 1;
    ti := o * 3 + cur[o + 1] + 1;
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
      dmg := greatest(num / den, 1)::int;
      hp[ti] := greatest(0, hp[ti] - dmg);
      g[ti] := g[ti] + GH;
    end if;
    if mv <> 'b' then g[mi] := g[mi] + GA; end if;
    nt[sd + 1] := nt[sd + 1] + SPD / (rg[mi] + K);
    ev := jsonb_build_object('s', sd, 'm', mv, 'h', case when hit then 1 else 0 end, 'c', crit,
                             'x', m2, 'd', dmg, 'hp', hp[ti]);
    if hp[ti] = 0 then
      ev := ev || '{"ko": 1}'::jsonb;
      lg := lg || jsonb_build_array(ev);
      cur[o + 1] := cur[o + 1] + 1;
      if cur[o + 1] >= 3 then winner := sd; exit; end if;
      r := o * 3 + cur[o + 1] + 1;
      nt[o + 1] := nt[sd + 1] + (SPD / (rg[r] + K)) / 2;
    else
      lg := lg || jsonb_build_array(ev);
    end if;
  end loop;
  if winner is null then
    h0 := hp[1] + hp[2] + hp[3]; h1 := hp[4] + hp[5] + hp[6];
    winner := case when h0 >= h1 then 0 else 1 end;
    lg := lg || '[{"to": 1}]'::jsonb;
  end if;
  return jsonb_build_object('w', winner, 'log', lg);
end $$;

-- 내 몬스터 3마리 → 배틀용 스냅샷 (도감에서 지워도 배틀 기록은 남음)
create or replace function public.team_snapshot(p_team bigint[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb := '[]'::jsonb; mid bigint; m monsters;
begin
  if p_team is null or array_length(p_team, 1) <> 3
     or (select count(distinct x) from unnest(p_team) x) <> 3 then
    raise exception '서로 다른 3마리를 골라 주세요';
  end if;
  foreach mid in array p_team loop
    select * into m from monsters where id = mid and owner = auth.uid();
    if not found then raise exception '내 도감에 없는 몬스터예요'; end if;
    res := res || jsonb_build_array(jsonb_build_object('name', m.name, 'type', m.type,
             'atk', m.atk, 'def', m.def, 'tec', m.tec, 'rage', m.rage));
  end loop;
  return res;
end $$;

create or replace function public.lock_users(x uuid, y uuid)
returns void language sql security definer set search_path = public as $$
  select pg_advisory_xact_lock(hashtext(least(x, y)::text)),
         pg_advisory_xact_lock(hashtext(greatest(x, y)::text))
$$;

-- 도전 신청 (10분 안에 수락하지 않으면 만료)
create or replace function public.challenge(p_target uuid, p_team bigint[])
returns bigint language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nid bigint; team jsonb;
begin
  if me is null then raise exception '로그인이 필요해요'; end if;
  if p_target = me then raise exception '나에게는 도전할 수 없어요'; end if;
  if not exists (select 1 from profiles where id = p_target) then raise exception '없는 사용자예요'; end if;
  perform lock_users(me, p_target);
  team := team_snapshot(p_team);
  if exists (select 1 from battles where a = me and b = p_target and status = 'pending'
             and created_at > now() - interval '10 minutes') then
    raise exception '이미 이 친구에게 도전 중이에요';
  end if;
  if tickets_of(me) - (select count(*) from battles where a = me and status = 'pending'
                       and created_at > now() - interval '10 minutes') < 1 then
    raise exception '파이트권이 없어요. 공부하거나 집중깨기로 얻을 수 있어요';
  end if;
  if tickets_of(p_target) < 1 then raise exception '상대가 파이트권이 없어서 도전할 수 없어요'; end if;
  if (select count(*) from monsters where owner = p_target) < 3 then
    raise exception '상대 도감에 몬스터가 3마리 미만이라 도전할 수 없어요';
  end if;
  insert into battles(a, b, a_team) values (me, p_target, team) returning id into nid;
  return nid;
end $$;

-- 도전 수락/거절. 수락하면 서버에서 바로 배틀을 계산해 결과를 저장
create or replace function public.respond_challenge(p_id bigint, p_accept boolean, p_team bigint[] default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare bt battles; team jsonb; sd bigint; res jsonb;
begin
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
  return p_id;
end $$;

create or replace function public.cancel_challenge(p_id bigint)
returns void language sql security definer set search_path = public as $$
  update battles set status = 'canceled', finished_at = now()
  where id = p_id and a = auth.uid() and status = 'pending'
$$;

create or replace function public.mark_seen(p_id bigint)
returns void language sql security definer set search_path = public as $$
  update battles set a_seen = true where id = p_id and a = auth.uid()
$$;

-- 내 상태 한 번에: 파이트권, 도감 수, 받은 도전, 보낸 도전, 친구 신청, 안 본 결과
create or replace function public.my_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tickets', tickets_of(auth.uid()),
    'monsters', (select count(*) from monsters where owner = auth.uid()),
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'from', p.nickname,
          'from_id', b.a, 'at', b.created_at) order by b.id)
        from battles b join profiles p on p.id = b.a
        where b.b = auth.uid() and b.status = 'pending' and b.created_at > now() - interval '10 minutes'), '[]'),
    'outgoing', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'to', p.nickname,
          'to_id', b.b, 'at', b.created_at) order by b.id)
        from battles b join profiles p on p.id = b.b
        where b.a = auth.uid() and b.status = 'pending' and b.created_at > now() - interval '10 minutes'), '[]'),
    'results', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'status', b.status, 'won', b.winner = 0) order by b.id)
        from battles b join profiles p on p.id = b.b
        where b.a = auth.uid() and not b.a_seen and b.status in ('done', 'declined')), '[]'),
    'friend_reqs', coalesce((select jsonb_agg(jsonb_build_object('id', r.from_id, 'nickname', p.nickname))
        from friend_requests r join profiles p on p.id = r.from_id where r.to_id = auth.uid()), '[]')
  )
$$;

-- ---------- 랭킹 / 프로필 (모두 공개: 닉네임, 자기소개, 전적) ----------
create or replace function public.ranking()
returns table(id uuid, nickname text, bio text, wins bigint, losses bigint, monsters bigint,
              can_fight boolean, is_me boolean, is_friend boolean, req_sent boolean, req_got boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, w.wins, w.losses,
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
  order by w.wins desc, w.losses asc, p.created_at
  limit 300
$$;

create or replace function public.recent_battles(p_uid uuid)
returns table(id uuid, opponent text, won boolean, at timestamptz, battle_id bigint, mine boolean)
language sql stable security definer set search_path = public as $$
  select case when b.a = p_uid then b.b else b.a end,
         p.nickname,
         (b.a = p_uid and b.winner = 0) or (b.b = p_uid and b.winner = 1),
         b.finished_at, b.id, auth.uid() in (b.a, b.b)
  from battles b
  join profiles p on p.id = case when b.a = p_uid then b.b else b.a end
  where b.status = 'done' and p_uid in (b.a, b.b)
  order by b.finished_at desc limit 15
$$;

-- ---------- 친구 신청 ----------
create or replace function public.send_friend_request(p_to uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_to = auth.uid() then raise exception '나에게는 보낼 수 없어요'; end if;
  if not exists (select 1 from profiles where id = p_to) then raise exception '없는 사용자예요'; end if;
  if exists (select 1 from friends where user_id = auth.uid() and friend_id = p_to) then
    return 'already';
  end if;
  -- 상대도 나에게 신청했었다면 바로 친구
  if exists (select 1 from friend_requests where from_id = p_to and to_id = auth.uid()) then
    delete from friend_requests where from_id = p_to and to_id = auth.uid();
    insert into friends(user_id, friend_id) values (auth.uid(), p_to), (p_to, auth.uid()) on conflict do nothing;
    return 'friends';
  end if;
  insert into friend_requests(from_id, to_id) values (auth.uid(), p_to) on conflict do nothing;
  return 'sent';
end $$;

create or replace function public.respond_friend_request(p_from uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from friend_requests where from_id = p_from and to_id = auth.uid();
  if not found then raise exception '없는 친구 신청이에요'; end if;
  if p_accept then
    insert into friends(user_id, friend_id) values (auth.uid(), p_from), (p_from, auth.uid()) on conflict do nothing;
  end if;
end $$;

-- ---------- 게시판 ----------
create or replace function public.list_posts(p_before bigint default null)
returns table(id bigint, title text, nickname text, created_at timestamptz, comment_cnt bigint, mine boolean)
language sql stable security definer set search_path = public as $$
  select po.id, po.title, pr.nickname, po.created_at,
         (select count(*) from comments c where c.post_id = po.id), po.author = auth.uid()
  from posts po join profiles pr on pr.id = po.author
  where p_before is null or po.id < p_before
  order by po.id desc limit 30
$$;

create or replace function public.get_post(p_id bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', po.id, 'title', po.title, 'body', po.body, 'nickname', pr.nickname,
    'created_at', po.created_at, 'mine', po.author = auth.uid(),
    'reported', exists (select 1 from reports r where r.kind = 'p' and r.target = po.id and r.reporter = auth.uid()),
    'comments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'body', c.body, 'nickname', cp.nickname, 'created_at', c.created_at,
        'mine', c.author = auth.uid(),
        'reported', exists (select 1 from reports r where r.kind = 'c' and r.target = c.id and r.reporter = auth.uid()))
        order by c.id)
      from comments c join profiles cp on cp.id = c.author where c.post_id = po.id), '[]'))
  from posts po join profiles pr on pr.id = po.author where po.id = p_id
$$;

create or replace function public.create_post(p_title text, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if char_length(trim(p_title)) not between 1 and 60 then raise exception '제목은 1~60자로 써 주세요'; end if;
  if char_length(trim(p_body)) not between 1 and 2000 then raise exception '내용은 1~2000자로 써 주세요'; end if;
  if (select count(*) from posts where author = auth.uid() and created_at > now() - interval '10 minutes') >= 5 then
    raise exception '글을 너무 자주 쓰고 있어요. 잠시 후에 써 주세요';
  end if;
  insert into posts(author, title, body) values (auth.uid(), trim(p_title), trim(p_body)) returning id into nid;
  return nid;
end $$;

create or replace function public.create_comment(p_post bigint, p_body text)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if not exists (select 1 from posts where id = p_post) then raise exception '삭제된 글이에요'; end if;
  if char_length(trim(p_body)) not between 1 and 500 then raise exception '댓글은 1~500자로 써 주세요'; end if;
  if (select count(*) from comments where author = auth.uid() and created_at > now() - interval '10 minutes') >= 20 then
    raise exception '댓글을 너무 자주 쓰고 있어요. 잠시 후에 써 주세요';
  end if;
  insert into comments(post_id, author, body) values (p_post, auth.uid(), trim(p_body)) returning id into nid;
  return nid;
end $$;

create or replace function public.delete_post(p_id bigint)
returns void language sql security definer set search_path = public as $$
  delete from posts where id = p_id and author = auth.uid()
$$;
create or replace function public.delete_comment(p_id bigint)
returns void language sql security definer set search_path = public as $$
  delete from comments where id = p_id and author = auth.uid()
$$;

-- 신고: 한 사람당 한 번, 5명 이상 신고하면 자동 삭제
create or replace function public.report(p_kind text, p_id bigint)
returns text language plpgsql security definer set search_path = public as $$
declare who uuid; n int;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if p_kind = 'p' then select author into who from posts where id = p_id for update;
  elsif p_kind = 'c' then select author into who from comments where id = p_id for update;
  else raise exception '잘못된 신고'; end if;
  if who is null then raise exception '이미 삭제됐어요'; end if;
  if who = auth.uid() then raise exception '내 글은 신고할 수 없어요'; end if;
  insert into reports(kind, target, reporter) values (p_kind, p_id, auth.uid()) on conflict do nothing;
  if not found then raise exception '이미 신고했어요'; end if;
  select count(*) into n from reports where kind = p_kind and target = p_id;
  if n >= 5 then
    if p_kind = 'p' then delete from posts where id = p_id; else delete from comments where id = p_id; end if;
    return 'deleted';
  end if;
  return 'reported';
end $$;

-- ---------- 실행 권한 ----------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.server_now(), public.login_email(text), public.nickname_taken(text),
  public.battle_sim(jsonb, jsonb, bigint) to anon, authenticated;
grant execute on function
  public.ensure_profile(text, text), public.set_nickname(text), public.set_bio(text), public.delete_account(),
  public.start_timer(), public.stop_timer(timestamptz), public.add_break(integer),
  public.add_friend(text), public.remove_friend(uuid), public.import_days(jsonb),
  public.friend_summary(), public.is_me_or_friend(uuid), public.tickets_of(uuid),
  public.create_monster(text, int, int, int, int, int), public.delete_monster(bigint),
  public.challenge(uuid, bigint[]), public.respond_challenge(bigint, boolean, bigint[]),
  public.cancel_challenge(bigint), public.mark_seen(bigint), public.my_status(),
  public.ranking(), public.recent_battles(uuid),
  public.send_friend_request(uuid), public.respond_friend_request(uuid, boolean),
  public.list_posts(bigint), public.get_post(bigint), public.create_post(text, text),
  public.create_comment(bigint, text), public.delete_post(bigint), public.delete_comment(bigint),
  public.report(text, bigint)
to authenticated;
