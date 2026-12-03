-- P2-DM-14 配信の画面から「条件に合う、まだ対象に入っていない人」を対象に追加できるようにする（2026-12-03 社長指示）
--  * 分割配信の前に件数の上限つきで作り、送り終えて「配信完了」になった配信（例：東京・30歳以下・年収300〜500万）も、
--    残りの人を対象に加えて続きを送れるようにする。追加した人がいれば配信中に戻す。
--  * 送信済みの人・既存の行は変えない（ユニーク制約で同じ人は 2 行にならない。30 日以内に DM を送った人は対象外）。
create or replace function dm_campaign_extend_internal(p_campaign uuid, p_cap int default 30000, p_reopen boolean default false) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare camp dm_campaigns; s jsonb := rule('dm_settings'); have int; n int;
begin
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null or (camp.status = 'done' and not p_reopen) then return 0; end if;
  select count(*) into have from dm_recipients where campaign_id = p_campaign;
  if have >= p_cap then return 0; end if;
  execute format($q$
    insert into dm_recipients(campaign_id, contact_id, token)
    select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
    from contacts c where %s and %s
    order by c.first_inquiry_at desc nulls last, c.id
    limit %s
    on conflict (campaign_id, contact_id) do nothing $q$,
    p_campaign, dm_eligible_sql((s->>'resend_interval_days')::int, camp.channel), compile_filter(camp.filter_definition), p_cap - have);
  get diagnostics n = row_count;
  update dm_campaigns set target_count = have + n, status = case when n > 0 and status = 'done' then 'ready' else status end where id = p_campaign;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (app_user_id(), 'dm.campaign_extend', 'dm_campaign', p_campaign::text, jsonb_build_object('added', n, 'targets', have + n));
  return n;
end $$;
drop function if exists dm_campaign_extend_internal(uuid, int);
revoke execute on function dm_campaign_extend_internal(uuid, int, boolean) from public, anon, authenticated;

-- 画面用（管理者・PM のみ）。追加した人数を返す
create or replace function dm_campaign_extend(p_campaign uuid) returns int
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return dm_campaign_extend_internal(p_campaign, 30000, true);
end $$;
revoke execute on function dm_campaign_extend(uuid) from public, anon;
grant execute on function dm_campaign_extend(uuid) to authenticated;
