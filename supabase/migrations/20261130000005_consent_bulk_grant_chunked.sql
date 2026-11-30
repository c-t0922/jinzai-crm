-- =====================================================================
-- 利用許諾の一括登録を分割実行にする（2026-11-30）
--  * 24 万件を 1 回で登録すると、Supabase の文のタイムアウト（authenticated は数秒）を超えて失敗するため、
--    1 回あたりの件数（p_limit、最大 20,000）を指定して繰り返し呼ぶ形にする。
--  * 対象・権限・監査ログの内容は従来と同じ。
-- =====================================================================

drop function if exists consent_bulk_grant(jsonb, text, text, text);

create or replace function consent_bulk_grant(p_filter jsonb, p_basis text, p_terms text, p_note text default null, p_limit int default 5000)
returns int
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); n int; lim int := least(greatest(coalesce(p_limit, 5000), 1), 20000);
begin
  if not is_admin() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(trim(p_basis),'') = '' then raise exception 'VALIDATION_ERROR: basis' using errcode = '22023'; end if;
  execute format($q$
    insert into consents(contact_id, status, basis, terms_version, recorded_by, note)
    select c.id, 'granted', %L, %L, %L, %L from contacts c
    where c.deleted_at is null and c.consent_status = 'unknown' and not c.is_suppressed and %s
    limit %s $q$,
    p_basis, p_terms, uid, p_note, compile_filter(p_filter), lim);
  get diagnostics n = row_count;
  if n > 0 then
    perform write_audit('consent.bulk_grant', 'contact', null, jsonb_build_object('count', n, 'basis', p_basis, 'filter', p_filter));
  end if;
  return n;
end $$;
revoke all on function consent_bulk_grant(jsonb, text, text, text, int) from public, anon;
grant execute on function consent_bulk_grant(jsonb, text, text, text, int) to authenticated;
