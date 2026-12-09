-- =========================================================
-- 공부 타이머 DB 설정
-- Supabase 대시보드 → SQL Editor → New query 에 전체를 붙여넣고 Run.
-- 여러 번 실행해도 안전합니다.
-- =========================================================

-- ---------- 테이블 ----------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  nickname      text not null check (char_length(nickname) between 1 and 20),
  friend_code   text not null unique
                default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)),
  running_since timestamptz,             -- 공부 중이면 시작 시각, 아니면 null
  created_at    timestamptz not null default now()
);

create table if not exists public.daily (
  user_id   uuid not null references public.profiles(id) on delete cascade,
  day       date not null,                -- 한국 날짜
  study_sec integer not null default 0 check (study_sec >= 0),
  break_cnt integer not null default 0 check (break_cnt >= 0),
  primary key (user_id, day)
);

create table if not exists public.friends (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  friend_id  uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);

alter table public.profiles enable row level security;
alter table public.daily    enable row level security;
alter table public.friends  enable row level security;

-- ---------- 읽기 규칙: 나와 내 친구 것만 보임 ----------
create or replace function public.is_me_or_friend(target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select target = auth.uid()
      or exists (select 1 from friends where user_id = auth.uid() and friend_id = target)
$$;

drop policy if exists "read me or friends" on public.profiles;
create policy "read me or friends" on public.profiles
  for select to authenticated using (public.is_me_or_friend(id));

drop policy if exists "read me or friends" on public.daily;
create policy "read me or friends" on public.daily
  for select to authenticated using (public.is_me_or_friend(user_id));

drop policy if exists "read my friends" on public.friends;
create policy "read my friends" on public.friends
  for select to authenticated using (user_id = auth.uid());

-- 쓰기는 아래 함수들을 통해서만 (테이블에 직접 쓰기 권한 없음)
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.daily, public.friends to authenticated;

-- ---------- 함수 ----------
create or replace function public.server_now()
returns timestamptz language sql stable as $$ select now() $$;

create or replace function public.ensure_profile(p_nickname text default null)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare r profiles;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  select * into r from profiles where id = auth.uid();
  if found then return r; end if;
  loop
    begin
      insert into profiles(id, nickname)
      values (auth.uid(), left(coalesce(nullif(trim(p_nickname), ''), '공부러'), 20))
      returning * into r;
      return r;
    exception when unique_violation then
      select * into r from profiles where id = auth.uid();
      if found then return r; end if;   -- 동시에 만들어진 경우
      -- 아니면 친구코드가 겹친 것 → 다시 시도
    end;
  end loop;
end $$;

create or replace function public.set_nickname(p_nickname text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if char_length(trim(p_nickname)) not between 1 and 20 then
    raise exception '닉네임은 1~20자로 해주세요';
  end if;
  update profiles set nickname = trim(p_nickname) where id = auth.uid();
end $$;

create or replace function public.start_timer()
returns timestamptz language plpgsql security definer set search_path = public as $$
declare s timestamptz;
begin
  update profiles set running_since = coalesce(running_since, now())
  where id = auth.uid() returning running_since into s;
  return s;
end $$;

-- 공부 종료: 시작~끝 구간을 한국 날짜별로 나눠서 기록 (자정을 넘겨도 정확)
create or replace function public.stop_timer(p_end timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare s timestamptz; e timestamptz; d date; seg_end timestamptz;
begin
  select running_since into s from profiles where id = auth.uid() for update;
  if s is null then return; end if;
  e := least(coalesce(p_end, now()), now());
  if e < s then e := s; end if;
  while s < e loop
    d := (s at time zone 'Asia/Seoul')::date;
    seg_end := least(e, (d + 1)::timestamp at time zone 'Asia/Seoul');
    insert into daily(user_id, day, study_sec)
    values (auth.uid(), d, floor(extract(epoch from seg_end - s))::int)
    on conflict (user_id, day) do update set study_sec = daily.study_sec + excluded.study_sec;
    s := seg_end;
  end loop;
  update profiles set running_since = null where id = auth.uid();
end $$;

create or replace function public.add_break(p_n integer default 1)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_n < 1 or p_n > 1000 then raise exception '잘못된 횟수'; end if;
  insert into daily(user_id, day, break_cnt)
  values (auth.uid(), (now() at time zone 'Asia/Seoul')::date, p_n)
  on conflict (user_id, day) do update set break_cnt = daily.break_cnt + excluded.break_cnt;
end $$;

create or replace function public.add_friend(p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare f profiles;
begin
  select * into f from profiles where friend_code = upper(trim(p_code));
  if not found then raise exception '그런 친구 코드가 없어요'; end if;
  if f.id = auth.uid() then raise exception '내 코드는 추가할 수 없어요'; end if;
  insert into friends(user_id, friend_id) values (auth.uid(), f.id), (f.id, auth.uid())
  on conflict do nothing;
  return f.nickname;
end $$;

create or replace function public.remove_friend(p_friend uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from friends
  where (user_id = auth.uid() and friend_id = p_friend)
     or (user_id = p_friend and friend_id = auth.uid());
end $$;

-- 예전 PC 프로그램 기록(CSV) 가져오기. 같은 날은 큰 값을 유지 → 여러 번 가져와도 중복 안 됨
create or replace function public.import_days(p_rows jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into daily(user_id, day, study_sec, break_cnt)
  select auth.uid(), (x->>'day')::date,
         least(greatest((x->>'study_sec')::int, 0), 86400),
         least(greatest((x->>'break_cnt')::int, 0), 100000)
  from jsonb_array_elements(p_rows) x
  on conflict (user_id, day) do update
    set study_sec = greatest(daily.study_sec, excluded.study_sec),
        break_cnt = greatest(daily.break_cnt, excluded.break_cnt);
  get diagnostics n = row_count;
  return n;
end $$;

-- 나와 친구들의 오늘 상태 한 번에
create or replace function public.friend_summary()
returns table(id uuid, nickname text, friend_code text, running_since timestamptz,
              today_sec integer, today_cnt integer, total_cnt bigint, is_me boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname,
         case when p.id = auth.uid() then p.friend_code end,
         p.running_since,
         coalesce(t.study_sec, 0), coalesce(t.break_cnt, 0),
         coalesce((select sum(d.break_cnt) from daily d where d.user_id = p.id), 0),
         p.id = auth.uid()
  from profiles p
  left join daily t on t.user_id = p.id and t.day = (now() at time zone 'Asia/Seoul')::date
  where p.id = auth.uid()
     or p.id in (select friend_id from friends where user_id = auth.uid())
  order by (p.id = auth.uid()) desc, p.nickname
$$;

-- ---------- 실행 권한 ----------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.server_now() to anon, authenticated;
grant execute on function
  public.ensure_profile(text), public.set_nickname(text), public.start_timer(),
  public.stop_timer(timestamptz), public.add_break(integer), public.add_friend(text),
  public.remove_friend(uuid), public.import_days(jsonb), public.friend_summary(),
  public.is_me_or_friend(uuid)
to authenticated;
