-- v12: 🏪 GS25 편의점 — 햇반 1개 → 가챠권 50장 교환권 (다시 실행해도 안전)
-- exchange(p_kind, p_n) 에 'gacha' 추가, 결과에 gacha 포함

create or replace function public.exchange(p_kind text, p_n int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p profiles; free int;
begin
  if me is null then raise exception '로그인이 필요해요'; end if;
  if p_n is null or p_n < 1 or p_n > 100000 then raise exception '개수를 확인해 주세요'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));      -- 배틀 시작과 동시에 바꾸지 않게
  select * into p from profiles where id = me for update;
  if p_kind = 'rice' then
    -- 보낸 도전에 묶인 파이트권은 못 바꿈
    free := tickets_of(me) - (select count(*) from battles where a = me and status = 'pending'
                              and created_at > now() - interval '10 minutes');
    if free < p_n * 10 then raise exception '파이트권이 부족해요 (쌀 1개 = 파이트권 10장)'; end if;
    update profiles set ex_tickets = ex_tickets + p_n * 10, rice = rice + p_n where id = me;
  elsif p_kind = 'hetban' then
    if p.rice < p_n * 10 then raise exception '쌀이 부족해요 (햇반 1개 = 쌀 10개)'; end if;
    update profiles set rice = rice - p_n * 10, hetban = hetban + p_n where id = me;
  elsif p_kind = 'gacha' then
    if p_n > 1000 then raise exception '한 번에 1000개까지만 바꿀 수 있어요'; end if;
    if p.hetban < p_n then raise exception '햇반이 부족해요 (가챠권 50장 = 햇반 1개)'; end if;
    update profiles set hetban = hetban - p_n, gacha = gacha + p_n * 50 where id = me;
  else
    raise exception '잘못된 교환이에요';
  end if;
  select * into p from profiles where id = me;
  return jsonb_build_object('tickets', tickets_of(me), 'rice', p.rice, 'hetban', p.hetban, 'gacha', p.gacha);
end $$;

revoke execute on function public.exchange(text, int) from public, anon;
grant execute on function public.exchange(text, int) to authenticated;
