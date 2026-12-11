-- =====================================================================
-- 専用ページに LP③（面談担当・西島のイラスト入り、白×青）を追加する（2026-12-11 社長指示 P2-DM-26）
--  * 3 = 西島のイラスト入り。追いかけSMS（反応した人向け）の配信は作成時に LP③ を初期値にする
--  * 配信詳細でいつでも LP①②③ に切り替えられる
-- =====================================================================
alter table dm_campaigns drop constraint if exists dm_campaigns_lp_variant_check;
alter table dm_campaigns add constraint dm_campaigns_lp_variant_check check (lp_variant in (1, 2, 3));
comment on column dm_campaigns.lp_variant is '専用ページのデザイン（1=特別オファー型、2=問いかけ型、3=西島のイラスト入り）';
alter table dm_recipients drop constraint if exists dm_recipients_lp_variant_check;
alter table dm_recipients add constraint dm_recipients_lp_variant_check check (lp_variant in (1, 2, 3));

create or replace function dm_campaign_set_lp_variant(p_campaign uuid, p_variant int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_variant is null or p_variant not in (1, 2, 3) then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_campaigns set lp_variant = p_variant where id = p_campaign;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  perform write_audit('dm.set_lp_variant', 'dm_campaigns', p_campaign::text, jsonb_build_object('lp_variant', p_variant));
end $$;
revoke execute on function dm_campaign_set_lp_variant(uuid, int) from public, anon;
grant execute on function dm_campaign_set_lp_variant(uuid, int) to authenticated;

-- 追いかけ配信は作成時に LP③ を使う（作成後の変更は配信詳細から）
create or replace function dm_followup_default_lp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.followup then new.lp_variant := 3; end if;
  return new;
end $$;
drop trigger if exists dm_campaigns_followup_lp on dm_campaigns;
create trigger dm_campaigns_followup_lp before insert on dm_campaigns
  for each row execute function dm_followup_default_lp();
