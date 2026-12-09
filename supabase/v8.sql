-- =========================================================
-- 공부 타이머 v8: 추천인 이벤트 + 칭호
--   회원가입할 때 추천인의 친구 코드를 넣으면, 추천인은 추천 3명마다 햇반 1개 (제한 없음)
--   추천받은 횟수는 따로 기록. 추천인과는 자동으로 친구가 됨
--   칭호: '뉴비' (가입 후 14일 동안 선택 가능), '인싸' (추천 10명 이상)
-- v7.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.profiles add column if not exists referred_by uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists referral_cnt integer not null default 0;     -- 추천받은 횟수
alter table public.profiles add column if not exists referral_hetban integer not null default 0;  -- 추천으로 받은 햇반
alter table public.profiles add column if not exists title text;                                  -- 고른 칭호

-- 가입 전에 추천인 친구 코드가 맞는지 확인 (로그인 전이라 anon 도 호출)
create or replace function public.friend_code_exists(p_code text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where friend_code = upper(trim(p_code)))
$$;

-- 가입 직후 앱이 호출 (가입 후 하루 안에, 한 번만). 추천인과 서로 친구가 됨
drop function if exists public.set_referrer(text);
create function public.set_referrer(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p profiles; r profiles; gave boolean;
begin
  if me is null then raise exception '로그인이 필요해요'; end if;
  select * into p from profiles where id = me for update;
  if not found then raise exception '프로필이 없어요'; end if;
  if p.referred_by is not null then return jsonb_build_object('ok', false, 'reason', 'already'); end if;
  if p.created_at < now() - interval '1 day' then raise exception '추천인은 가입할 때만 입력할 수 있어요'; end if;
  select * into r from profiles where friend_code = upper(trim(p_code)) for update;
  if not found then raise exception '추천인 친구 코드를 찾을 수 없어요'; end if;
  if r.id = me then raise exception '내 친구 코드는 추천인으로 넣을 수 없어요'; end if;
  gave := (r.referral_cnt + 1) % 3 = 0;            -- 3명, 6명, 9명 … 째에 햇반 1개
  update profiles set referred_by = r.id where id = me;
  insert into friends(user_id, friend_id) values (me, r.id), (r.id, me) on conflict do nothing;
  update profiles set referral_cnt = referral_cnt + 1,
         referral_hetban = referral_hetban + case when gave then 1 else 0 end,
         hetban = hetban + case when gave then 1 else 0 end
  where id = r.id;
  return jsonb_build_object('ok', true, 'nickname', r.nickname, 'hetban', gave);
end $$;

-- ---------- 칭호 ----------
-- 지금 달 수 있는 칭호 목록
create or replace function public.titles_of(p profiles)
returns text[] language sql stable as $$
  select array_remove(array[
    case when p.created_at > now() - interval '14 days' then '뉴비' end,
    case when p.referral_cnt >= 10 then '인싸' end
  ], null)
$$;
-- 실제로 보이는 칭호 (조건이 끝나면 자동으로 안 보임)
create or replace function public.title_shown(p profiles)
returns text language sql stable as $$
  select case when p.title = any(titles_of(p)) then p.title end
$$;

create or replace function public.set_title(p_title text)
returns void language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  select * into p from profiles where id = auth.uid();
  if not found then raise exception '로그인이 필요해요'; end if;
  if p_title is not null and not (p_title = any(titles_of(p))) then
    raise exception '아직 달 수 없는 칭호예요';
  end if;
  update profiles set title = p_title where id = auth.uid();
end $$;

-- 지갑 + 추천 현황 + 칭호
create or replace function public.my_wallet()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tickets', tickets_of(p.id), 'rice', p.rice, 'hetban', p.hetban,
    'referral_cnt', p.referral_cnt, 'referral_hetban', p.referral_hetban,
    'referred_by', (select nickname from profiles x where x.id = p.referred_by),
    'title', title_shown(p), 'titles', to_jsonb(titles_of(p)),
    'newbie_until', p.created_at + interval '14 days')
  from profiles p where p.id = auth.uid()
$$;

-- 아무나의 추천받은 횟수 (프로필에 표시)
create or replace function public.referral_count(p_uid uuid)
returns integer language sql stable security definer set search_path = public as $$
  select referral_cnt from profiles where id = p_uid
$$;

-- ---------- 닉네임 옆 칭호가 나오도록 목록 함수 갱신 ----------
drop function if exists public.friend_summary();
create function public.friend_summary()
returns table(id uuid, nickname text, friend_code text, running_since timestamptz,
              today_sec integer, today_cnt integer, total_cnt bigint, is_me boolean,
              rating integer, provisional boolean, last_seen timestamptz, online boolean, title text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname,
         case when p.id = auth.uid() then p.friend_code end,
         p.running_since,
         coalesce(t.study_sec, 0), coalesce(t.break_cnt, 0),
         coalesce((select sum(d.break_cnt) from daily d where d.user_id = p.id), 0),
         p.id = auth.uid(), round(p.rating)::int, p.rd > 110,
         p.last_seen, is_online(p), title_shown(p)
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
              can_fight boolean, is_me boolean, is_friend boolean, req_sent boolean, req_got boolean,
              last_seen timestamptz, online boolean, title text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, w.wins, w.losses,
         (select count(*) from monsters m where m.owner = p.id),
         tickets_of(p.id) > 0,
         p.id = auth.uid(),
         exists (select 1 from friends f where f.user_id = auth.uid() and f.friend_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = auth.uid() and r.to_id = p.id),
         exists (select 1 from friend_requests r where r.from_id = p.id and r.to_id = auth.uid()),
         p.last_seen, is_online(p), title_shown(p)
  from profiles p
  cross join lateral (
    select count(*) filter (where (b.a = p.id and b.winner = 0) or (b.b = p.id and b.winner = 1)) as wins,
           count(*) filter (where (b.a = p.id and b.winner = 1) or (b.b = p.id and b.winner = 0)) as losses
    from battles b where b.status = 'done' and p.id in (b.a, b.b)
  ) w
  order by p.rating desc, w.wins desc, p.created_at
  limit 300
$$;

drop function if exists public.rich_ranking();
create function public.rich_ranking()
returns table(id uuid, nickname text, bio text, rating integer, provisional boolean,
              tickets integer, rice integer, hetban integer, wealth bigint,
              is_me boolean, last_seen timestamptz, online boolean, title text)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.bio, round(p.rating)::int, p.rd > 110, null::int, p.rice, p.hetban,
         p.hetban::bigint * 10 + p.rice, p.id = auth.uid(), p.last_seen, is_online(p), title_shown(p)
  from profiles p
  order by p.hetban::bigint * 10 + p.rice desc, p.hetban desc, p.created_at
  limit 300
$$;

revoke execute on function public.set_referrer(text), public.my_wallet(), public.referral_count(uuid),
  public.friend_code_exists(text), public.titles_of(profiles), public.title_shown(profiles), public.set_title(text),
  public.friend_summary(), public.ranking(), public.rich_ranking() from public, anon;
grant execute on function public.set_referrer(text), public.my_wallet(), public.referral_count(uuid),
  public.set_title(text), public.friend_summary(), public.ranking(), public.rich_ranking() to authenticated;
grant execute on function public.friend_code_exists(text) to anon, authenticated;
