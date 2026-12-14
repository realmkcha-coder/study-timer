-- v21: 🏷️ 강제 칭호 (본인이 바꾸거나 뗄 수 없음). 다시 실행해도 안전
-- 떼기: update public.profiles set forced_title = null where friend_code = '친구코드';

alter table public.profiles add column if not exists forced_title text;

create or replace function public.titles_of(p profiles)
returns text[] language sql stable as $$
  select array_remove(array[
    p.forced_title,
    case when p.created_at > now() - interval '14 days' then '뉴비' end,
    case when p.referral_cnt >= 10 then '인싸' end
  ], null)
$$;
-- 강제 칭호가 있으면 항상 그것만 보임
create or replace function public.title_shown(p profiles)
returns text language sql stable as $$
  select coalesce(p.forced_title, case when p.title = any(titles_of(p)) then p.title end)
$$;

-- 민규맘 계정(영구 배틀정지된 계정, 닉네임이 바뀌어도 찾아짐)에 칭호
update public.profiles set forced_title = '최초의 매크로 유저'
where battle_ban_until = 'infinity' or nickname = '민규맘';

-- 결과 확인
select nickname, friend_code, title_shown(p) as shown from public.profiles p where forced_title is not null;