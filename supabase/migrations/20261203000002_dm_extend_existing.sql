-- P2-DM-14 既存の配信（分割配信の前に作った、件数の上限つきの配信）も「条件に合う全員」を対象にする（2026-12-03 社長指示）
--  * 配信完了でない配信（送信可能・一時停止）について、作成時の絞り込み条件に合う送れる人のうち、まだ入っていない人を追加する。
--  * 追加した人は未送信。配信対象者数（target_count）は配信に入っている人数に合わせる。1 配信 30,000 人まで。
--  * 送信済みの人・既存の行は変更しない（ユニーク制約で同じ人は 2 行にならない）。
--  * 古い配信から順に追加する（進行中の配信に入った人は、他の配信には入らない）。

-- 配信の対象を条件に合う全員に広げる（内部用。画面・API からは呼べない）。追加した人数を返す
create or replace function dm_campaign_extend_internal(p_campaign uuid, p_cap int default 30000) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare camp dm_campaigns; s jsonb := rule('dm_settings'); have int; n int;
begin
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null or camp.status = 'done' then return 0; end if;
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
  update dm_campaigns set target_count = have + n where id = p_campaign;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.campaign_extend', 'dm_campaign', p_campaign::text, jsonb_build_object('added', n, 'targets', have + n));
  return n;
end $$;
revoke execute on function dm_campaign_extend_internal(uuid, int) from public, anon, authenticated;

do $$
declare r record;
begin
  for r in select id from dm_campaigns where status <> 'done' order by created_at loop
    perform dm_campaign_extend_internal(r.id);
  end loop;
end $$;
