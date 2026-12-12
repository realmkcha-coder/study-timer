-- =========================================================
-- 공부 타이머 v15: 🔥 집중깨기 1시간 콤보권
--   가챠 1번마다 10% 확률로 콤보권 (별 강화권 9.1%와 따로, 나머지 꽝)
--   콤보권을 쓰면 1시간 동안 집중깨기 1번 = 10회. 콤보 중에 또 쓰면 1시간 연장.
--   가챠 결과 숫자: 0 꽝 · 1 콤보권 · 2~5 별 강화권
-- 여러 번 실행해도 안전합니다.
-- =========================================================

alter table public.profiles add column if not exists combo integer not null default 0;   -- 콤보권 보유
alter table public.profiles add column if not exists combo_until timestamptz;             -- 콤보 끝나는 시각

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
    s := case when r < 0.001 then 5 when r < 0.011 then 4 when r < 0.041 then 3 when r < 0.091 then 2
              when r < 0.191 then 1 else 0 end;
    res := res || s;
  end loop;
  update profiles set gacha = gacha - p_n,
    combo = combo + (select count(*) from unnest(res) x where x = 1),
    enh2 = enh2 + (select count(*) from unnest(res) x where x = 2),
    enh3 = enh3 + (select count(*) from unnest(res) x where x = 3),
    enh4 = enh4 + (select count(*) from unnest(res) x where x = 4),
    enh5 = enh5 + (select count(*) from unnest(res) x where x = 5)
  where id = auth.uid();
  return jsonb_build_object('results', to_jsonb(res), 'wallet', my_wallet());
end $$;

-- 콤보권 사용: 1시간 동안 집중깨기 ×10 (콤보 중이면 끝나는 시각에서 1시간 연장)
create or replace function public.use_combo()
returns jsonb language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  select * into p from profiles where id = auth.uid() for update;
  if p.combo < 1 then raise exception '콤보권이 없어요'; end if;
  update profiles set combo = combo - 1,
    combo_until = greatest(now(), coalesce(combo_until, now())) + interval '1 hour'
  where id = auth.uid();
  return my_wallet();
end $$;

create or replace function public.my_wallet()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tickets', tickets_of(p.id), 'rice', p.rice, 'hetban', p.hetban,
    'referral_cnt', p.referral_cnt, 'referral_hetban', p.referral_hetban,
    'referred_by', (select nickname from profiles x where x.id = p.referred_by),
    'title', title_shown(p), 'titles', to_jsonb(titles_of(p)),
    'newbie_until', p.created_at + interval '14 days',
    'gacha', p.gacha, 'enh', jsonb_build_object('2', p.enh2, '3', p.enh3, '4', p.enh4, '5', p.enh5),
    'combo', p.combo, 'combo_until', case when p.combo_until > now() then p.combo_until end, 'now', now())
  from profiles p where p.id = auth.uid()
$$;

revoke execute on function public.gacha_pull(int), public.use_combo(), public.my_wallet() from public, anon;
grant execute on function public.gacha_pull(int), public.use_combo(), public.my_wallet() to authenticated;
