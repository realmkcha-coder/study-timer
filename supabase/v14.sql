-- =========================================================
-- 공부 타이머 v14: 자동 배틀은 같은 상대에게 하루 3번까지
--   (공부 하루 = 06:00 KST 기준) 3번을 넘기면 일반 도전(10분 안에 수락)으로 보내짐.
-- 여러 번 실행해도 안전합니다.
-- =========================================================

-- 오늘 이 상대에게 남은 자동 배틀 횟수
create or replace function public.auto_left(p_target uuid)
returns int language sql stable security definer set search_path = public as $$
  select greatest(3 - (select count(*) from battles where a = auth.uid() and b = p_target and b_auto
                       and created_at >= study_day_start(study_day(now())))::int, 0)
$$;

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
  -- 같은 상대에게 자동 배틀은 하루(06시 기준) 3번까지. 넘으면 일반 도전(수락 대기)으로
  if auto_ready(tp) and (select count(*) from battles where a = me and b = p_target and b_auto
                         and created_at >= study_day_start(study_day(now()))) < 3 then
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

revoke execute on function public.challenge(uuid, bigint[]), public.auto_left(uuid) from public, anon;
grant execute on function public.challenge(uuid, bigint[]), public.auto_left(uuid) to authenticated;