-- =====================================================================
-- P2-DM-25 DM に反応した人へ追いかけの SMS をまとめて送る（2026-12-11 社長指示
--   「DMに反応があった方に追従でSMSお送りしたい」）
--  * 今までの DM 配信は「反応済み」「最近送った人」を必ず除くため、反応した人へは 1 人ずつ
--    「SMS のやり取り」から送るしかなかった。
--  * 「追いかけ配信」を作れるようにする：反応の種類（専用ページを見ただけ・電話希望で未予約・SMS で返信・予約済み）
--    を選び、配信停止・今は不要・架電禁止・許諾なし・携帯番号なしの人は除く。
--    「まだ電話でお話しできていない人だけ」も選べる（DM を送ったあとにつながった通話がある人を除く）。
--  * 送り方は今までの SMS 配信と同じ（端末ごとの 1 日の上限・送信時間・30 秒間隔・停止の案内・送信直前の再確認）。
--  * 同じ人に追いかけを送りすぎない：ほかの追いかけ配信で N 日以内（dm_settings.followup_interval_days、初期 7 日）に
--    送った人は除く。
-- =====================================================================

alter table dm_campaigns add column followup boolean not null default false;
alter table dm_campaigns add column followup_kinds text[];
alter table dm_campaigns add column followup_not_talked boolean not null default false;
alter table dm_campaigns add constraint dm_campaigns_followup_check
  check (not followup or (channel = 'sms' and followup_kinds is not null and cardinality(followup_kinds) between 1 and 4
         and followup_kinds <@ array['opened', 'call_wanted', 'replied', 'booked']::text[]));

update call_rules set value = value || '{"followup_interval_days":7}'::jsonb
where key = 'dm_settings' and not (value ? 'followup_interval_days');

-- 反応した人の取り出しを速くする（反応した人は全体のごく一部）
create index if not exists dm_recipients_reacted_idx on dm_recipients(contact_id)
  where opened_at is not null or response is not null or booked_slot is not null;

-- その人の DM への反応（いちばん進んだもの）。予約 > 電話希望（未予約）> 返信 > 専用ページを見ただけ。
-- 停止・今は不要と答えた人は 'stopped'。反応が無ければ null
create or replace function dm_followup_kind(p_contact uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when bool_or(r.response in ('opt_out', 'not_interested')) then 'stopped'
    when bool_or(r.booked_slot is not null) then 'booked'
    when bool_or(r.response = 'call_wanted') then 'call_wanted'
    when bool_or(r.response = 'replied') then 'replied'
    when bool_or(r.opened_at is not null) then 'opened'
    else null end
  from dm_recipients r where r.contact_id = p_contact
$$;
revoke execute on function dm_followup_kind(uuid) from public, anon, authenticated;

-- DM を送ったあとに電話でお話しできた（つながった）か
create or replace function dm_followup_talked(p_contact uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from call_results cr where cr.contact_id = p_contact and cr.is_connected
                  and cr.call_started_at > (select min(r.sent_at) from dm_recipients r where r.contact_id = p_contact and r.status = 'sent'))
$$;
revoke execute on function dm_followup_talked(uuid) from public, anon, authenticated;

-- 送れない理由（null＝送れる）。作成・送信直前の再確認で同じ判定を使う
create or replace function dm_followup_block(p_contact uuid, p_kinds text[], p_not_talked boolean, p_campaign uuid default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare c contacts; k text; s jsonb := rule('dm_settings'); days int := greatest(coalesce((s->>'followup_interval_days')::int, 7), 0);
begin
  select * into c from contacts where id = p_contact;
  if c.id is null or c.deleted_at is not null then return 'not_eligible'; end if;
  k := dm_followup_kind(p_contact);
  if k is null then return 'no_reaction'; end if;
  if k = 'stopped' or exists(select 1 from dm_optouts o where o.contact_id = p_contact) then return 'opted_out'; end if;
  if c.consent_status is distinct from 'granted' or c.is_suppressed or not dm_name_ok(c.last_name) or dm_sms_phone(p_contact) is null then
    return 'not_eligible';
  end if;
  if not (k = any(p_kinds)) then return case when k = 'booked' then 'already_booked' else 'other_reaction' end; end if;
  if p_not_talked and dm_followup_talked(p_contact) then return 'already_talked'; end if;
  -- ほかの追いかけ配信で最近送った／ほかの配信でこれから送る
  if exists(select 1 from dm_recipients r join dm_campaigns m on m.id = r.campaign_id
            where r.contact_id = p_contact and r.campaign_id is distinct from p_campaign
              and ((m.followup and r.status = 'sent' and r.sent_at > now() - make_interval(days => days))
                   or (r.status in ('queued', 'sending', 'failed') and m.status <> 'done'))) then
    return 'recently_sent';
  end if;
  return null;
end $$;
revoke execute on function dm_followup_block(uuid, text[], boolean, uuid) from public, anon, authenticated;

create or replace function dm_followup_check_kinds(p_kinds text[]) returns void
language plpgsql immutable as $$
begin
  if p_kinds is null or cardinality(p_kinds) = 0 or cardinality(p_kinds) > 4
     or not (p_kinds <@ array['opened', 'call_wanted', 'replied', 'booked']::text[]) then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
end $$;

-- 対象者数（反応した人だけを数えるので軽い）
create or replace function dm_followup_preview(p_filter jsonb, p_kinds text[], p_not_talked boolean default true) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  perform dm_followup_check_kinds(p_kinds);
  execute format($q$
    with t as (
      select dm_followup_block(c.id, %L, %L) as why
      from contacts c
      where c.deleted_at is null
        and c.id in (select r.contact_id from dm_recipients r where r.opened_at is not null or r.response is not null or r.booked_slot is not null)
        and %s)
    select jsonb_build_object(
      'reacted', count(*) filter (where why is distinct from 'no_reaction'),
      'eligible', count(*) filter (where why is null),
      'excludedOptOut', count(*) filter (where why = 'opted_out'),
      'excludedNotEligible', count(*) filter (where why = 'not_eligible'),
      'excludedOtherReaction', count(*) filter (where why in ('other_reaction', 'already_booked')),
      'excludedTalked', count(*) filter (where why = 'already_talked'),
      'excludedRecent', count(*) filter (where why = 'recently_sent'))
    from t $q$, p_kinds, coalesce(p_not_talked, false), compile_filter(p_filter)) into res;
  return res;
end $$;

-- 追いかけ配信の作成（SMS のみ）
create or replace function dm_followup_create(p_name text, p_body text, p_filter jsonb, p_kinds text[], p_not_talked boolean default true)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := require_user(); cid uuid; n int;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  perform dm_followup_check_kinds(p_kinds);
  if coalesce(trim(p_name), '') = '' or char_length(trim(p_name)) > 80 or coalesce(trim(p_body), '') = '' or char_length(p_body) > 300 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  insert into dm_campaigns(name, channel, subject, body, filter_definition, created_by, followup, followup_kinds, followup_not_talked)
  values (trim(p_name), 'sms', 'SMS', p_body, coalesce(p_filter, '{}'), uid, true, p_kinds, coalesce(p_not_talked, false))
  returning id into cid;
  execute format($q$
    insert into dm_recipients(campaign_id, contact_id, token)
    select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
    from contacts c
    where c.deleted_at is null
      and c.id in (select r.contact_id from dm_recipients r where r.opened_at is not null or r.response is not null or r.booked_slot is not null)
      and %s and dm_followup_block(c.id, %L, %L, %L) is null
    order by c.id
    limit 30000
    on conflict (campaign_id, contact_id) do nothing $q$,
    cid, compile_filter(p_filter), p_kinds, coalesce(p_not_talked, false), cid);
  get diagnostics n = row_count;
  update dm_campaigns set target_count = n, status = case when n = 0 then 'done' else 'ready' end where id = cid;
  perform write_audit('dm.followup_create', 'dm_campaign', cid::text,
    jsonb_build_object('targets', n, 'kinds', p_kinds, 'notTalked', p_not_talked, 'filter', p_filter));
  return cid;
end $$;
revoke execute on function dm_followup_preview(jsonb, text[], boolean), dm_followup_create(text, text, jsonb, text[], boolean) from public, anon;
grant execute on function dm_followup_preview(jsonb, text[], boolean), dm_followup_create(text, text, jsonb, text[], boolean) to authenticated;

-- 送信直前の再確認：追いかけ配信は「反応した人向け」の判定で確かめる（最近 DM を送った人でも送れる）。
-- 作ったあとに予約した・電話でお話しできた・停止した人は送らない
create or replace function dm_prepare_claim(p_campaign uuid, p_channel text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare s jsonb := rule('dm_settings'); interval_days int := greatest(coalesce((s->>'resend_interval_days')::int, 30), 0); camp dm_campaigns;
begin
  select * into camp from dm_campaigns where id = p_campaign;
  -- 15 分以上「送信中」のまま（処理が途中で止まった）は、二重送信を避けるため再送せず「結果不明」にする
  update dm_recipients set status = 'failed', error_code = 'unknown_timeout'
  where campaign_id = p_campaign and status = 'sending' and claimed_at < now() - interval '15 minutes';

  if camp.followup then
    update dm_recipients r set status = 'skipped', error_code = left(b.why, 40)
    from (select x.id, dm_followup_block(x.contact_id, camp.followup_kinds, camp.followup_not_talked, p_campaign) as why
          from dm_recipients x where x.campaign_id = p_campaign and x.status = 'queued') b
    where r.id = b.id and b.why is not null and r.status = 'queued';
    return;
  end if;

  -- 送信直前の再確認（許諾・架電禁止・宛先・配信停止・他の配信で最近送った）
  update dm_recipients r set status = 'skipped',
    error_code = case when exists(select 1 from dm_recipients o where o.contact_id = r.contact_id and o.campaign_id <> r.campaign_id
                                   and o.status = 'sent' and o.sent_at > now() - make_interval(days => interval_days))
                      then 'recently_sent' else 'not_eligible' end
  from contacts c
  where r.campaign_id = p_campaign and r.status = 'queued' and c.id = r.contact_id
    and (c.deleted_at is not null or c.consent_status <> 'granted' or c.is_suppressed
         or (p_channel = 'email' and (c.email_normalized is null
             or exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized))))
         or (p_channel = 'sms' and dm_sms_phone(c.id) is null)
         or exists(select 1 from dm_recipients o where o.contact_id = r.contact_id and o.campaign_id <> r.campaign_id
                   and o.status = 'sent' and o.sent_at > now() - make_interval(days => interval_days)));
end $$;
revoke execute on function dm_prepare_claim(uuid, text) from public, anon, authenticated;

-- 「残りを追加」：追いかけ配信は反応した人の中から、まだ入っていない人を足す
create or replace function dm_campaign_extend_internal(p_campaign uuid, p_cap int default 30000, p_reopen boolean default false) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare camp dm_campaigns; s jsonb := rule('dm_settings'); have int; n int;
begin
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null or (camp.status = 'done' and not p_reopen) then return 0; end if;
  select count(*) into have from dm_recipients where campaign_id = p_campaign;
  if have >= p_cap then return 0; end if;
  if camp.followup then
    execute format($q$
      insert into dm_recipients(campaign_id, contact_id, token)
      select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
      from contacts c
      where c.deleted_at is null
        and c.id in (select r.contact_id from dm_recipients r where r.opened_at is not null or r.response is not null or r.booked_slot is not null)
        and c.id not in (select r.contact_id from dm_recipients r where r.campaign_id = %L)
        and %s and dm_followup_block(c.id, %L, %L, %L) is null
      order by c.id
      limit %s
      on conflict (campaign_id, contact_id) do nothing $q$,
      p_campaign, p_campaign, compile_filter(camp.filter_definition), camp.followup_kinds, camp.followup_not_talked, p_campaign, p_cap - have);
  else
    execute format($q$
      insert into dm_recipients(campaign_id, contact_id, token)
      select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
      from contacts c where %s and %s
      order by c.first_inquiry_at desc nulls last, c.id
      limit %s
      on conflict (campaign_id, contact_id) do nothing $q$,
      p_campaign, dm_eligible_sql((s->>'resend_interval_days')::int, camp.channel), compile_filter(camp.filter_definition), p_cap - have);
  end if;
  get diagnostics n = row_count;
  update dm_campaigns set target_count = have + n, status = case when n > 0 and status = 'done' then 'ready' else status end where id = p_campaign;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (app_user_id(), 'dm.campaign_extend', 'dm_campaign', p_campaign::text, jsonb_build_object('added', n, 'targets', have + n));
  return n;
end $$;
