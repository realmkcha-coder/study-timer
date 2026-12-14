-- v23: 🛡️ 집중깨기 서버 검사 + 기록, 차민규ㅂㅅ(친구코드 35C75E) 제재 (다시 실행해도 안전)
--
-- 1) 서버가 집중깨기 횟수를 검사 (앱을 거치지 않고 서버를 직접 불러도 막힘)
--    - 1분에 평소 480회, 콤보 중 4800회까지 (사람이 1초에 8번씩 1분 내내 누르는 정도)
--    - 하루 100,000회까지
--    - 넘으면 거부 (메시지에 '매크로'가 들어 있어 앱은 쌓인 횟수를 버리고 다시 보내지 않음)
-- 2) 들어온 시각·횟수를 break_log 에 기록 (부정 조사용)
-- 3) 차민규ㅂㅅ: 부정으로 얻은 것 전부 회수 + 배틀 영구정지 + 배틀·부자 랭킹 제외 + 칭호

alter table public.profiles add column if not exists brk_win_start timestamptz;
alter table public.profiles add column if not exists brk_win_cnt int not null default 0;

create table if not exists public.break_log (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  n int not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists break_log_user_at on public.break_log(user_id, at);
alter table public.break_log enable row level security;   -- 정책 없음: 앱에서 못 읽음

create or replace function public.add_break(p_n integer default 1)
returns void language plpgsql security definer set search_path = public as $$
declare p profiles; before bigint; today bigint; ups int; won int := 0; i int; lim int; wcnt int;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
  if p_n is null or p_n < 1 or p_n > 1000 then raise exception '잘못된 횟수'; end if;
  select * into p from profiles where id = auth.uid() for update;
  if p.break_ban_until > now() then raise exception '매크로가 감지돼서 집중깨기가 금지됐어요'; end if;

  -- 1분 창 검사
  lim := case when p.combo_until > now() then 4800 else 480 end;
  wcnt := case when p.brk_win_start > now() - interval '1 minute' then p.brk_win_cnt else 0 end;
  select coalesce(break_cnt, 0) into today from daily where user_id = auth.uid() and day = study_day(now());
  if wcnt + p_n > lim or coalesce(today, 0) + p_n > 100000 then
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

-- ---------- 차민규ㅂㅅ (친구코드 35C75E, 닉네임을 바꿔도 친구코드로 찾음) ----------
-- 집중깨기 기록 0 (파이트권은 이걸로 다시 계산됨)
update public.daily set break_cnt = 0
where user_id = (select id from public.profiles where friend_code = '35C75E');
-- 쌀로 바꾼 기록은 처음 10장만큼만 남겨서 파이트권 0장 (빚 없이)
-- 재화·가챠권·콤보권·강화권 0, 매크로 감지 기록 +1
update public.profiles set
  ex_tickets = 10, rice = 0, hetban = 0, gacha = 0, combo = 0, combo_until = null,
  enh2 = 0, enh3 = 0, enh4 = 0, enh5 = 0, macro_cnt = macro_cnt + 1,
  battle_ban_until = 'infinity', auto_on = false, rich_ban = true,
  rating = 1500, rd = 350, rated_at = null,
  forced_title = '매크로 유저'
where friend_code = '35C75E';
-- 강화한 몬스터는 1성으로
update public.monsters set star = 1
where owner = (select id from public.profiles where friend_code = '35C75E') and star > 1;
-- 걸려 있던 도전 취소, 빠른 배틀 대기열에서 빼기
update public.battles set status = 'canceled', finished_at = now()
where status = 'pending' and (select id from public.profiles where friend_code = '35C75E') in (a, b);
delete from public.quick_queue where user_id = (select id from public.profiles where friend_code = '35C75E');

-- 결과 확인
select p.nickname, p.friend_code, tickets_of(p.id) as fight_tickets, p.rice, p.hetban, p.gacha, p.combo,
       p.enh2 + p.enh3 + p.enh4 + p.enh5 as enh_total,
       (select coalesce(sum(break_cnt), 0) from public.daily d where d.user_id = p.id) as breaks,
       (select count(*) from public.monsters m where m.owner = p.id and m.star > 1) as starred,
       p.battle_ban_until, p.rich_ban, title_shown(p) as title
from public.profiles p where p.friend_code = '35C75E';
