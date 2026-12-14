-- v18: ⛔ 배틀 정지 (다시 실행해도 안전)
-- profiles.battle_ban_until 이 지금보다 뒤면: 도전 / 도전 받기 / 수락 / 빠른 배틀 / 자동 배틀 모두 불가
-- 정지 풀기: update public.profiles set battle_ban_until = null where nickname = '닉네임';

alter table public.profiles add column if not exists battle_ban_until timestamptz;

create or replace function public.battle_banned(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select battle_ban_until > now() from profiles where id = p_uid), false)
$$;

-- 배틀이 새로 생기거나(도전·자동·빠른 배틀) 수락돼서 시작될 때 검사
create or replace function public.battles_ban_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or (old.status = 'pending' and new.status = 'live') or (old.status = 'pending' and new.status = 'done') then
    if battle_banned(new.a) then raise exception '배틀이 정지된 계정이라 배틀할 수 없어요'; end if;
    if battle_banned(new.b) then raise exception '상대가 배틀 정지 상태라 배틀할 수 없어요'; end if;
  end if;
  return new;
end $$;
drop trigger if exists battles_ban_check on public.battles;
create trigger battles_ban_check before insert or update on public.battles
  for each row execute function public.battles_ban_check();

-- 빠른 배틀 대기열에도 못 들어가게
create or replace function public.quick_ban_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if battle_banned(new.user_id) then raise exception '배틀이 정지된 계정이라 빠른 배틀을 할 수 없어요'; end if;
  return new;
end $$;
drop trigger if exists quick_ban_check on public.quick_queue;
create trigger quick_ban_check before insert or update on public.quick_queue
  for each row execute function public.quick_ban_check();

-- ⛔ 민규맘 님 배틀 정지 (기간 없음, 풀 때까지)
update public.profiles set battle_ban_until = 'infinity', auto_on = false where nickname = '민규맘';
-- 걸려 있던 도전은 취소, 빠른 배틀 대기열에서 빼기
update public.battles set status = 'canceled', finished_at = now()
where status = 'pending' and (a in (select id from public.profiles where nickname = '민규맘')
                           or b in (select id from public.profiles where nickname = '민규맘'));
delete from public.quick_queue where user_id in (select id from public.profiles where nickname = '민규맘');

-- 결과 확인: 아래에 1줄이 보이면 정지된 거예요
select nickname, battle_ban_until from public.profiles where nickname = '민규맘';
