-- v25: 🔓 집중깨기 금지(매크로 판정) 일시 해제. 새 기준으로 다시 걸리면 다시 금지됨
-- 풀리는 사람 목록 먼저 보기용으로 남겨 둠: 실행 결과에 풀린 사람이 나와요
with lifted as (
  update public.profiles set break_ban_until = null, brk_win_cnt = 0, brk_win_start = null
  where break_ban_until > now()
  returning nickname, friend_code, macro_cnt
)
select * from lifted;