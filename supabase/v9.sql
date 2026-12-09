-- =========================================================
-- 공부 타이머 v9: 가챠 · 강화
--   집중요괴가 1레벨 오를 때마다(누적 집중깨기 100회마다) 5% 확률로 가챠권 1장
--   가챠 1번: 2성 강화권 5%, 3성 3%, 4성 1%, 5성 0.1%, 나머지(90.9%)는 꽝  (균등분포 난수)
--   강화권을 내 몬스터에 쓰면 스탯 배율: 1성 ×1 (기본), 2성 ×1.2, 3성 ×1.3, 4성 ×1.4, 5성 ×2
--   강화는 되돌릴 수 없고 지금보다 높은 별로만 가능. 몬스터를 놓아주면 강화도 같이 사라짐
--   지금 가입되어 있는 모든 사용자에게 가챠권 100장 (이 파일을 여러 번 실행해도 한 번만)
-- v8.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.monsters add column if not exists star smallint not null default 1;
alter table public.monsters drop constraint if exists monsters_star_check;
alter table public.monsters add constraint monsters_star_check check (star between 1 and 5);

alter table public.profiles add column if not exists gacha integer not null default 0;   -- 가챠권
alter table public.profiles add column if not exists enh2 integer not null default 0;    -- 강화권 (별 개수별)
alter table public.profiles add column if not exists enh3 integer not null default 0;
alter table public.profiles add column if not exists enh4 integer not null default 0;
alter table public.profiles add column if not exists enh5 integer not null default 0;
alter table public.profiles add column if not exists gacha_gift boolean not null default false;

-- 초기 사용자 선물: 가챠권 100장 (한 번만)
update public.profiles set gacha = gacha + 100, gacha_gift = true where not gacha_gift;
alter table public.profiles alter column gacha_gift set default true;   -- 앞으로 가입하는 사람은 선물 대상 아님

create or replace function public.star_mult(p_star int)
returns numeric language sql immutable as $$
  select case p_star when 2 then 1.2 when 3 then 1.3 when 4 then 1.4 when 5 then 2.0 else 1.0 end
$$;

-- 집중깨기 기록 + 집중요괴 레벨업마다 5% 확률로 가챠권
create or replace function public.add_break(p_n integer default 1)
returns void language plpgsql security definer set search_path = public as $$
declare before bigint; ups int; won int := 0; i int;
begin
  if p_n < 1 or p_n > 1000 then raise exception '잘못된 횟수'; end if;
  perform 1 from profiles where id = auth.uid() for update;
  select coalesce(sum(break_cnt), 0) into before from daily where user_id = auth.uid();
  insert into daily(user_id, day, break_cnt)
  values (auth.uid(), study_day(now()), p_n)
  on conflict (user_id, day) do update set break_cnt = daily.break_cnt + excluded.break_cnt;
  ups := (before + p_n) / 100 - before / 100;
  for i in 1..ups loop
    if random() < 0.05 then won := won + 1; end if;
  end loop;
  if won > 0 then update profiles set gacha = gacha + won where id = auth.uid(); end if;
end $$;

-- 가챠 뽑기 (p_n 번). 결과: 별 개수 배열 (0 = 꽝)
create or replace function public.gacha_pull(p_n int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p profiles; res int[] := '{}'; r double precision; s int; i int;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if p_n is null or p_n < 1 or p_n > 100 then raise exception '한 번에 1~100번까지 뽑을 수 있어요'; end if;
  select * into p from profiles where id = auth.uid() for update;
  if p.gacha < p_n then raise exception '가챠권이 부족해요'; end if;
  for i in 1..p_n loop
    r := random();
    s := case when r < 0.001 then 5 when r < 0.011 then 4 when r < 0.041 then 3 when r < 0.091 then 2 else 0 end;
    res := res || s;
  end loop;
  update profiles set gacha = gacha - p_n,
    enh2 = enh2 + (select count(*) from unnest(res) x where x = 2),
    enh3 = enh3 + (select count(*) from unnest(res) x where x = 3),
    enh4 = enh4 + (select count(*) from unnest(res) x where x = 4),
    enh5 = enh5 + (select count(*) from unnest(res) x where x = 5)
  where id = auth.uid();
  return jsonb_build_object('results', to_jsonb(res), 'wallet', my_wallet());
end $$;

-- 강화: 강화권(p_star성)을 내 몬스터에 사용. 지금보다 높은 별로만, 되돌리기 없음
create or replace function public.enhance(p_monster bigint, p_star int)
returns void language plpgsql security definer set search_path = public as $$
declare m monsters; have int;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if p_star not between 2 and 5 then raise exception '강화권을 골라 주세요'; end if;
  select * into m from monsters where id = p_monster and owner = auth.uid() for update;
  if not found then raise exception '내 도감에 없는 몬스터예요'; end if;
  if p_star <= m.star then raise exception '지금보다 높은 별의 강화권만 쓸 수 있어요'; end if;
  perform 1 from profiles where id = auth.uid() for update;
  execute format('select enh%s from profiles where id = $1', p_star) into have using auth.uid();
  if have < 1 then raise exception '%성 강화권이 없어요', p_star; end if;
  execute format('update profiles set enh%1$s = enh%1$s - 1 where id = $1', p_star) using auth.uid();
  update monsters set star = p_star where id = p_monster;
end $$;

-- 배틀 스냅샷에 강화 배율 적용 (배틀 엔진은 그대로)
create or replace function public.team_snapshot(p_team bigint[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare res jsonb := '[]'::jsonb; mid bigint; m monsters; k numeric;
begin
  if p_team is null or array_length(p_team, 1) <> 3
     or (select count(distinct x) from unnest(p_team) x) <> 3 then
    raise exception '서로 다른 3마리를 골라 주세요';
  end if;
  foreach mid in array p_team loop
    select * into m from monsters where id = mid and owner = auth.uid();
    if not found then raise exception '내 도감에 없는 몬스터예요'; end if;
    k := star_mult(m.star);
    res := res || jsonb_build_array(jsonb_build_object('name', m.name, 'type', m.type, 'star', m.star,
             'atk', floor(m.atk * k)::int, 'def', floor(m.def * k)::int,
             'tec', floor(m.tec * k)::int, 'rage', floor(m.rage * k)::int));
  end loop;
  return res;
end $$;

-- 지갑: 파이트권 · 쌀 · 햇반 · 추천 · 칭호 · 가챠권 · 강화권
create or replace function public.my_wallet()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tickets', tickets_of(p.id), 'rice', p.rice, 'hetban', p.hetban,
    'referral_cnt', p.referral_cnt, 'referral_hetban', p.referral_hetban,
    'referred_by', (select nickname from profiles x where x.id = p.referred_by),
    'title', title_shown(p), 'titles', to_jsonb(titles_of(p)),
    'newbie_until', p.created_at + interval '14 days',
    'gacha', p.gacha, 'enh', jsonb_build_object('2', p.enh2, '3', p.enh3, '4', p.enh4, '5', p.enh5))
  from profiles p where p.id = auth.uid()
$$;

revoke execute on function public.star_mult(int), public.gacha_pull(int), public.enhance(bigint, int),
  public.team_snapshot(bigint[]), public.my_wallet(), public.add_break(integer) from public, anon;
grant execute on function public.gacha_pull(int), public.enhance(bigint, int), public.my_wallet(),
  public.add_break(integer) to authenticated;
