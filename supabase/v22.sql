-- v22: ⛔ 배틀 정지된 계정은 배틀 랭킹에서도 제외 (다시 실행해도 안전)
-- 배틀 자체는 v18 에서 양쪽 모두 막힘 (도전·도전받기·수락·빠른 배틀·자동 배틀)

create or replace function public.ranking()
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
  where not coalesce(p.battle_ban_until > now(), false)
  order by p.rating desc, w.wins desc, p.created_at
  limit 300
$$;

-- 결과 확인: 배틀 정지된 계정 (이 계정들은 랭킹에 안 나옴)
select nickname, friend_code, battle_ban_until from public.profiles where battle_ban_until > now();