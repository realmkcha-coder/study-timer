-- v17: 🚫 집중깨기 매크로 방지 (다시 실행해도 안전)
-- 앱이 매크로(기계처럼 일정한 간격의 연타)를 감지하면 macro_ban() 호출 → 1시간 동안 add_break 거부

alter table public.profiles add column if not exists break_ban_until timestamptz;
alter table public.profiles add column if not exists macro_cnt int not null default 0;

create or replace function public.macro_ban()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  update profiles set break_ban_until = greatest(now(), coalesce(break_ban_until, now())) + interval '1 hour',
                      macro_cnt = macro_cnt + 1
  where id = auth.uid();
  return my_wallet();
end $$;

-- 집중깨기 기록 + 집중요괴 레벨업마다 5% 확률로 가챠권 (매크로 금지 중이면 거부)
create or replace function public.add_break(p_n integer default 1)
returns void language plpgsql security definer set search_path = public as $$
declare before bigint; ups int; won int := 0; i int; ban timestamptz;
begin
  if p_n < 1 or p_n > 1000 then raise exception '잘못된 횟수'; end if;
  select break_ban_until into ban from profiles where id = auth.uid() for update;
  if ban > now() then raise exception '매크로가 감지돼서 집중깨기가 금지됐어요'; end if;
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

create or replace function public.my_wallet()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('tickets', tickets_of(p.id), 'rice', p.rice, 'hetban', p.hetban,
    'referral_cnt', p.referral_cnt, 'referral_hetban', p.referral_hetban,
    'referred_by', (select nickname from profiles x where x.id = p.referred_by),
    'title', title_shown(p), 'titles', to_jsonb(titles_of(p)),
    'newbie_until', p.created_at + interval '14 days',
    'gacha', p.gacha, 'enh', jsonb_build_object('2', p.enh2, '3', p.enh3, '4', p.enh4, '5', p.enh5),
    'combo', p.combo, 'combo_until', case when p.combo_until > now() then p.combo_until end,
    'ban_until', case when p.break_ban_until > now() then p.break_ban_until end, 'now', now())
  from profiles p where p.id = auth.uid()
$$;

revoke execute on function public.macro_ban(), public.add_break(integer), public.my_wallet() from public, anon;
grant execute on function public.macro_ban(), public.add_break(integer), public.my_wallet() to authenticated;
