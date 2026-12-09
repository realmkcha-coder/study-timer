-- =========================================================
-- 공부 타이머 v11: 배틀 화면에 상대 몬스터의 강화 별(몇 성)도 표시
--   상대 팀은 이름 · 타입 · 별만 (스탯은 계속 비공개)
-- v10.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

create or replace function public.hide_stats(team jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', m ->> 'name', 'type', (m ->> 'type')::int,
           'star', coalesce((m ->> 'star')::int, 1))
         order by ord), '[]'::jsonb)
  from jsonb_array_elements(team) with ordinality as x(m, ord)
$$;
