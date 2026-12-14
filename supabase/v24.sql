-- v24: 집중깨기 서버 한도 완화 (손가락 여러 개로 빠르게 눌러도 걸리지 않게). 다시 실행해도 안전
--   1분에 평소 1200회(초당 20회), 콤보 중 12000회, 하루 300,000회

create or replace function public.add_break(p_n integer default 1)
returns void language plpgsql security definer set search_path = public as $$
declare p profiles; before bigint; today bigint; ups int; won int := 0; i int; lim int; wcnt int;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if p_n is null or p_n < 1 or p_n > 1000 then raise exception '잘못된 횟수'; end if;
  select * into p from profiles where id = auth.uid() for update;
  if p.break_ban_until > now() then raise exception '매크로가 감지돼서 집중깨기가 금지됐어요'; end if;

  -- 1분 창 검사
  lim := case when p.combo_until > now() then 12000 else 1200 end;
  wcnt := case when p.brk_win_start > now() - interval '1 minute' then p.brk_win_cnt else 0 end;
  select coalesce(break_cnt, 0) into today from daily where user_id = auth.uid() and day = study_day(now());
  if wcnt + p_n > lim or coalesce(today, 0) + p_n > 300000 then
    insert into break_log(user_id, n, ok) values (auth.uid(), p_n, false);
    raise exception '집중깨기가 너무 빨라서 매크로가 의심돼요. 이번 횟수는 기록되지 않았어요';
  end if;
  update profiles set
    brk_win_start = case when wcnt = 0 then now() else brk_win_start end,
    brk_win_cnt = wcnt + p_n
  where id = auth.uid();
  insert into break_log(user_id, n, ok) values (auth.uid(), p_n, true);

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

revoke execute on function public.add_break(integer) from public, anon;
grant execute on function public.add_break(integer) to authenticated;