-- =========================================================
-- 공부 타이머 v13: 🤖 자동 배틀
--   자동 배틀을 켜고 3마리를 등록해 두면, 다른 사람이 도전했을 때 수락 없이 바로 배틀 시작.
--   등록한 사람만 해당. 첫 몬스터와 쓰러진 뒤 다음 몬스터는 상성이 유리한 쪽으로 자동 선택.
--   끄면 원래처럼 도전 신청 → 수락. (끄고 켜도 등록한 3마리는 기억)
-- 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.profiles add column if not exists auto_on boolean not null default false;
alter table public.profiles add column if not exists auto_team bigint[];
alter table public.battles add column if not exists b_auto boolean not null default false;
alter table public.battles add column if not exists b_seen boolean not null default true;

-- 주인을 지정해서 3마리 스냅샷 (내부용)
create or replace function public.team_snapshot_of(p_owner uuid, p_team bigint[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb := '[]'::jsonb; mid bigint; m monsters; k numeric;
begin
  if p_team is null or array_length(p_team, 1) <> 3
     or (select count(distinct x) from unnest(p_team) x) <> 3 then
    raise exception '서로 다른 3마리를 골라 주세요';
  end if;
  foreach mid in array p_team loop
    select * into m from monsters where id = mid and owner = p_owner;
    if not found then raise exception '내 도감에 없는 몬스터예요'; end if;
    k := star_mult(m.star);
    res := res || jsonb_build_array(jsonb_build_object('name', m.name, 'type', m.type, 'star', m.star,
             'atk', floor(m.atk * k)::int, 'def', floor(m.def * k)::int,
             'tec', floor(m.tec * k)::int, 'rage', floor(m.rage * k)::int));
  end loop;
  return res;
end $$;

create or replace function public.team_snapshot(p_team bigint[])
returns jsonb language sql stable security definer set search_path = public as $$
  select team_snapshot_of(auth.uid(), p_team)
$$;

-- 등록한 3마리가 아직 다 있는지
create or replace function public.auto_ready(p profiles)
returns boolean language sql stable security definer set search_path = public as $$
  select p.auto_on and p.auto_team is not null and array_length(p.auto_team, 1) = 3
     and (select count(*) from monsters m where m.owner = p.id and m.id = any(p.auto_team)) = 3
$$;

-- 자동 배틀 설정: p_on 켜기/끄기, p_team 바꿀 3마리 (null 이면 그대로)
create or replace function public.set_auto(p_on boolean, p_team bigint[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p profiles;
begin
  if me is null then raise exception '로그인이 필요해요'; end if;
  if p_team is not null then
    perform team_snapshot_of(me, p_team);              -- 내 몬스터 3마리인지 확인
    update profiles set auto_team = p_team where id = me;
  end if;
  select * into p from profiles where id = me;
  if p_on and (p.auto_team is null or
     (select count(*) from monsters m where m.owner = me and m.id = any(p.auto_team)) <> 3) then
    raise exception '자동 배틀에 낼 3마리를 먼저 골라 주세요';
  end if;
  update profiles set auto_on = p_on where id = me;
  return my_auto();
end $$;

create or replace function public.my_auto()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', auto_ready(p), 'team',
    coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'type', m.type, 'star', m.star)
                               order by array_position(p.auto_team, m.id))
              from monsters m where m.owner = p.id and m.id = any(p.auto_team)), '[]'::jsonb))
  from profiles p where p.id = auth.uid()
$$;

-- 진행 저장: 자동 배틀 쪽이 고를 차례면 상성이 유리한 몬스터로 바로 골라서 이어 감
create or replace function public.battle_save(p_id bigint, p_st jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare st jsonb := p_st; ev jsonb := coalesce(p_st -> 'ev', '[]'); done boolean; bt battles;
begin
  select * into bt from battles where id = p_id;
  while bt.b_auto and (st ->> 'w') is null and (st ->> 'wait')::int = 1 loop
    st := battle_choose(st, 1, battle_auto_idx(st, bt.a_team, bt.b_team), bt.a_team, bt.b_team);
    ev := ev || coalesce(st -> 'ev', '[]');
  end loop;
  done := (st ->> 'w') is not null;
  update battles set state = st - 'ev', log = coalesce(log, '[]'::jsonb) || ev,
    status = case when done then 'done' else 'live' end,
    winner = (st ->> 'w')::smallint,
    deadline = case when done then null else now() + make_interval(secs => jsonb_array_length(ev) * 2.2 + 25) end,
    finished_at = case when done then now() end
  where id = p_id;
  if done then
    perform rate_battle(p_id);
    perform reward_battle(p_id);
  end if;
end $$;

-- 도전: 상대가 자동 배틀을 켰으면 수락 없이 바로 시작
create or replace function public.challenge(p_target uuid, p_team bigint[])
returns bigint language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nid bigint; team jsonb; tp profiles; bteam jsonb; best int; sd bigint;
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
  if (select count(*) from monsters where owner = p_target) < 3 then
    raise exception '상대 도감에 몬스터가 3마리 미만이라 도전할 수 없어요';
  end if;
  select * into tp from profiles where id = p_target;
  if auto_ready(tp) then
    if tickets_of(p_target) - (select count(*) from battles where a = p_target and status = 'pending'
                               and created_at > now() - interval '10 minutes') < 1 then
      raise exception '상대가 파이트권이 없어서 도전할 수 없어요';
    end if;
    bteam := team_snapshot_of(p_target, tp.auto_team);
    -- 첫 몬스터: 내(도전자) 첫 몬스터에게 상성이 가장 유리한 것
    best := battle_auto_idx(jsonb_build_object('wait', 1, 'cur', '[0,0]'::jsonb, 'hp', '[1,1,1,1,1,1]'::jsonb), team, bteam);
    if best <> 0 then
      bteam := jsonb_build_array(bteam -> best) ||
               (select jsonb_agg(v order by o) from jsonb_array_elements(bteam) with ordinality x(v, o) where o - 1 <> best);
    end if;
    sd := floor(random() * 2147483645)::bigint + 1;
    insert into battles(a, b, a_team, b_team, seed, log, a_seen, b_auto, b_seen)
    values (me, p_target, team, bteam, sd, '[]'::jsonb, true, true, false) returning id into nid;
    perform battle_save(nid, battle_step(battle_new(team, bteam, sd), team, bteam));
    return nid;
  end if;
  if tickets_of(p_target) < 1 then raise exception '상대가 파이트권이 없어서 도전할 수 없어요'; end if;
  insert into battles(a, b, a_team) values (me, p_target, team) returning id into nid;
  return nid;
end $$;

create or replace function public.mark_seen(p_id bigint)
returns void language sql security definer set search_path = public as $$
  update battles set a_seen = a_seen or a = auth.uid(), b_seen = b_seen or b = auth.uid()
  where id = p_id and auth.uid() in (a, b)
$$;

create or replace function public.my_status()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tickets', tickets_of(auth.uid()),
    'monsters', (select count(*) from monsters where owner = auth.uid()),
    'rating', (select round(rating)::int from profiles where id = auth.uid()),
    'provisional', (select rd > 110 from profiles where id = auth.uid()),
    'auto', (select auto_ready(p) from profiles p where p.id = auth.uid()),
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
          'auto', b.b_auto and b.b = auth.uid(),
          'deadline', b.deadline) order by b.id)
        from battles b join profiles p on p.id = case when b.a = auth.uid() then b.b else b.a end
        where b.status = 'live' and auth.uid() in (b.a, b.b)), '[]'),
    'results', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'status', b.status, 'won', b.winner = 0, 'delta', b.a_delta, 'rating', b.a_rating,
          'reward', b.a_reward) order by b.id)
        from battles b join profiles p on p.id = b.b
        where b.a = auth.uid() and not b.a_seen and b.status in ('done', 'declined')), '[]'),
    'auto_results', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'vs', p.nickname,
          'won', b.winner = 1, 'delta', b.b_delta, 'rating', b.b_rating, 'reward', b.b_reward) order by b.id)
        from battles b join profiles p on p.id = b.a
        where b.b = auth.uid() and b.b_auto and not b.b_seen and b.status = 'done'), '[]'),
    'friend_reqs', coalesce((select jsonb_agg(jsonb_build_object('id', r.from_id, 'nickname', p.nickname,
          'rating', round(p.rating)::int))
        from friend_requests r join profiles p on p.id = r.from_id where r.to_id = auth.uid()), '[]')
  )
$$;

drop function if exists public.ranking();
create function public.ranking()
returns table(id uuid, nickname text, bio text, rating integer, provisional boolean,
              wins bigint, losses bigint, monsters bigint,
              can_fight boolean, is_me boolean, is_friend boolean, req_sent boolean, req_got boolean,
              last_seen timestamptz, online boolean, title text, auto boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, w.wins, w.losses,
         (select count(*) from monsters m where m.owner = p.id),
         tickets_of(p.id) > 0,
         p.id = auth.uid(),
         exists (select 1 from friends f where f.user_id = auth.uid() and f.friend_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = auth.uid() and r.to_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = p.id and r.to_id = auth.uid()),
         p.last_seen, is_online(p), title_shown(p), auto_ready(p)
  from profiles p
  cross join lateral (
    select count(*) filter (where (b.a = p.id and b.winner = 0) or (b.b = p.id and b.winner = 1)) as wins,
           count(*) filter (where (b.a = p.id and b.winner = 1) or (b.b = p.id and b.winner = 0)) as losses
    from battles b where b.status = 'done' and p.id in (b.a, b.b)
  ) w
  order by p.rating desc, w.wins desc, p.created_at
  limit 300
$$;

revoke execute on function public.team_snapshot_of(uuid, bigint[]), public.auto_ready(profiles),
  public.set_auto(boolean, bigint[]), public.my_auto(), public.battle_save(bigint, jsonb),
  public.challenge(uuid, bigint[]), public.mark_seen(bigint), public.my_status(), public.ranking(),
  public.team_snapshot(bigint[]) from public, anon;
grant execute on function public.set_auto(boolean, bigint[]), public.my_auto(), public.challenge(uuid, bigint[]),
  public.mark_seen(bigint), public.my_status(), public.ranking() to authenticated;
