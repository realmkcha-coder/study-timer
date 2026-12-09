-- =========================================================
-- 공부 타이머 v10: 친구 도감 보기
--   친구의 몬스터 이름 · 타입 · 별(강화)만 보여 줌. 스탯은 계속 비공개
-- v9.sql 다음에 이 파일 전체를 SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- =========================================================

create or replace function public.friend_monsters(p_uid uuid)
returns table(id bigint, name text, type smallint, star smallint, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_me_or_friend(p_uid) then raise exception '친구의 도감만 볼 수 있어요'; end if;
  return query
    select m.id, m.name, m.type::smallint, m.star::smallint, m.created_at
    from monsters m where m.owner = p_uid
    order by m.star desc, m.id;
end $$;

revoke execute on function public.friend_monsters(uuid) from public, anon;
grant execute on function public.friend_monsters(uuid) to authenticated;
