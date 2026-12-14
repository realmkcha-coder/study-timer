-- v20: 💰 부자 랭킹 제외 (햇반·쌀은 그대로 둠). 다시 실행해도 안전
-- 풀기: update public.profiles set rich_ban = false where nickname = '닉네임';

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

-- 민규맘 부자 랭킹에서 제외
update public.profiles set rich_ban = true where nickname = '민규맘';

-- 결과 확인: rich_ban = true, 햇반·쌀은 그대로
select nickname, rich_ban, hetban, rice from public.profiles where nickname = '민규맘';