-- =========================================================
-- 공부 타이머 v4: 빠른 배틀 (자동 매칭)
--   빠른 배틀을 켠 사람끼리, 앱을 켜 두고 있으면 레이팅이 가까운 순서로 자동으로 잡힘.
--   켤 때 3마리를 정해 두고, 잡히면 수락 없이 바로 배틀 시작 (둘 다 파이트권 1장).
-- v3.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

create table if not exists public.quick_queue (
  user_id   uuid primary key references public.profiles(id) on delete cascade,
  team      jsonb not null,                       -- 켤 때의 3마리 스냅샷
  joined_at timestamptz not null default now(),
  seen_at   timestamptz not null default now(),   -- 앱이 켜져 있는지 (5초마다 갱신)
  matched   bigint                                -- 다른 사람이 나를 잡았을 때 배틀 id
);
alter table public.quick_queue enable row level security;   -- 정책 없음: 함수로만 접근
revoke all on public.quick_queue from anon, authenticated;

alter table public.battles add column if not exists quick boolean not null default false;

-- 매칭 가능한지: 파이트권(보낸 도전에 묶인 것 제외) 1장 이상, 진행 중인 배틀 없음
create or replace function public.quick_ready(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select tickets_of(p_uid) - (select count(*) from battles where a = p_uid and status = 'pending'
                              and created_at > now() - interval '10 minutes') >= 1
     and not exists (select 1 from battles where status = 'live' and p_uid in (a, b))
$$;

-- 빠른 배틀 켜기 (3마리 지정). 켜자마자 상대를 찾아봄
create or replace function public.quick_join(p_team bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare team jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  team := team_snapshot(p_team);
  if tickets_of(auth.uid()) - (select count(*) from battles where a = auth.uid() and status = 'pending'
                               and created_at > now() - interval '10 minutes') < 1 then
    raise exception '파이트권이 없어요. 공부하거나 집중깨기로 얻을 수 있어요';
  end if;
  insert into quick_queue(user_id, team) values (auth.uid(), team)
  on conflict (user_id) do update set team = excluded.team, joined_at = now(), seen_at = now(), matched = null;
  return quick_poll();
end $$;

-- 대기 중 확인 (앱이 5초마다 호출): 잡혔으면 배틀 id, 아니면 레이팅이 가장 가까운 상대를 찾아 매칭
create or replace function public.quick_poll()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); q quick_queue; o quick_queue; myr double precision;
  nid bigint; sd bigint; waiting int;
begin
  if me is null then return jsonb_build_object('on', false); end if;
  perform pg_advisory_xact_lock(hashtext('quick_match'));      -- 매칭은 한 번에 하나씩
  select * into q from quick_queue where user_id = me;
  if not found then return jsonb_build_object('on', false); end if;
  if q.matched is not null then                                 -- 다른 사람이 나를 잡음
    delete from quick_queue where user_id = me;
    return jsonb_build_object('on', false, 'battle', q.matched,
      'vs', (select p.nickname from battles b join profiles p on p.id = b.a where b.id = q.matched));
  end if;
  if not quick_ready(me) then
    if exists (select 1 from battles where status = 'live' and me in (a, b)) then
      update quick_queue set seen_at = now() where user_id = me;  -- 배틀 끝나면 이어서 대기
      return jsonb_build_object('on', true, 'since', q.joined_at, 'busy', true);
    end if;
    delete from quick_queue where user_id = me;
    return jsonb_build_object('on', false, 'reason', 'tickets');
  end if;
  update quick_queue set seen_at = now() where user_id = me;
  select rating into myr from profiles where id = me;
  select x.* into o from quick_queue x join profiles p on p.id = x.user_id
  where x.user_id <> me and x.matched is null and x.seen_at > now() - interval '30 seconds'
    and quick_ready(x.user_id)
  order by abs(p.rating - myr), x.joined_at
  limit 1;
  if not found then
    select count(*) into waiting from quick_queue x
    where x.user_id <> me and x.matched is null and x.seen_at > now() - interval '30 seconds';
    return jsonb_build_object('on', true, 'since', q.joined_at, 'waiting', waiting);
  end if;
  perform lock_users(me, o.user_id);
  if not (quick_ready(me) and quick_ready(o.user_id)) then       -- 그 사이 다른 배틀이 시작됨
    return jsonb_build_object('on', true, 'since', q.joined_at, 'waiting', 0);
  end if;
  sd := floor(random() * 2147483645)::bigint + 1;
  insert into battles(a, b, a_team, b_team, seed, log, quick, a_seen)
  values (me, o.user_id, q.team, o.team, sd, '[]'::jsonb, true, true) returning id into nid;
  perform battle_save(nid, battle_step(battle_new(q.team, o.team, sd), q.team, o.team));
  delete from quick_queue where user_id = me;
  update quick_queue set matched = nid where user_id = o.user_id;
  return jsonb_build_object('on', false, 'battle', nid,
    'vs', (select nickname from profiles where id = o.user_id));
end $$;

create or replace function public.quick_leave()
returns void language sql security definer set search_path = public as $$
  delete from quick_queue where user_id = auth.uid()
$$;

-- 지금 빠른 배틀 대기 중인 사람 수 (앱 켜 둔 사람만)
create or replace function public.quick_count()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from quick_queue where matched is null and seen_at > now() - interval '30 seconds'
$$;

revoke execute on function public.quick_ready(uuid), public.quick_join(bigint[]), public.quick_poll(),
  public.quick_leave(), public.quick_count() from public, anon;
grant execute on function public.quick_join(bigint[]), public.quick_poll(), public.quick_leave(),
  public.quick_count() to authenticated;
