-- v19: 민규맘 레이팅 초기화 (처음 가입했을 때와 같이 1500, 배치 중 "?" 상태)
update public.profiles set rating = 1500, rd = 350, rated_at = null where nickname = '민규맘';

-- 결과 확인: 아래에 1500 / 350 이 보이면 초기화된 거예요
select nickname, round(rating) as rating, rd, battle_ban_until from public.profiles where nickname = '민규맘';