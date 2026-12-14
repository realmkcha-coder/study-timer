-- v20: 💰 부자 랭킹 제외 (햇반·쌀은 그대로 둠). 다시 실행해도 안전
-- 대상은 닉네임이 아니라 계정(내부 id)으로 찾음 → 닉네임을 바꿔도 그대로 적용
-- 풀기: update public.profiles set rich_ban = false where friend_code = '친구코드';

alter table public.profiles add column if not exists rich_ban boolean not null default false;

create or replace function public.rich_ranking()
returns table(id uuid, nickname text, bio text, rating integer, provisional boolean,
              tickets integer, rice integer, hetban integer, wealth bigint,
              is_me boolean, last_seen timestamptz, online boolean, title text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, null::int, p.rice, p.hetban,
         p.hetban::bigint * 10 + p.rice, p.id = auth.uid(), p.last_seen, is_online(p), title_shown(p)
  from profiles p
  where not p.rich_ban
  order by p.hetban::bigint * 10 + p.rice desc, p.hetban desc, p.created_at
  limit 300
$$;

-- 민규맘 계정 = v18 에서 영구 배틀정지한 계정 (닉네임을 바꿨어도 찾아짐)
-- 레이팅 초기화(v19)도 같은 계정 기준으로 다시 적용 (배틀을 못 하니 다시 해도 같은 결과)
update public.profiles set rich_ban = true, rating = 1500, rd = 350, rated_at = null
where battle_ban_until = 'infinity' or nickname = '민규맘';

-- 결과 확인: 지금 닉네임, 친구코드(앞으로 이걸로 추적), 상태
select nickname, friend_code, battle_ban_until, rich_ban, round(rating) as rating, hetban, rice
from public.profiles where battle_ban_until = 'infinity' or rich_ban;