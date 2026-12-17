-- =====================================================================
-- P1-SCOUT-07/08：SMS 返信の自動分類（①②③・停止）と、LP アクセス・返信の即時通知（指示書 6・9・14 章）
--   * 朝のスカウト SMS・留守電 SMS を送った人（30 日以内）からの返信だけを、人材事業の関心として分類する。
--     それ以外の返信（通常の DM・個別のやり取り）は今までどおり（dm_classify_sms_reply）。
--   * ①/1 → キャリア面談希望（S ランク・通知）、②/2 → 市場価値診断希望（S ランク・通知）、
--     ③/3 → 興味なし（人材事業の架電・SMS の対象から外す。住宅事業側には影響しない）、
--     停止語 → 配信停止、「はい」「電話ください」等 → 折り返し希望、
--     それ以外・あいまい（「1と2」「面談はちょっと…」等）→ 要確認（人が確認するまで自動の SMS を止める）。
--   * 分類はあとから人が直せる（scout_reply_review）。直した記録は監査ログに残す。
-- 仮仕様：分類の語句（docs/13_open_questions.md E30）
-- =====================================================================

-- ---------- 分類 ----------
create or replace function scout_classify_reply(p_text text) returns text
language sql immutable as $$
  with t as (
    select btrim(translate(coalesce(p_text, ''), '０１２３４５６７８９ＡＢＣ', '0123456789ABC'), E' \t\r\n　。、！!？?．.・') as s
  )
  select case
    when s = '' then 'review'
    -- 停止は最優先（既存のはっきりした停止語の判定をそのまま使う）
    when dm_classify_sms_reply(s) = 'opt_out' then 'opt_out'
    when s ~* '^(ストップ|すとっぷ|ｽﾄｯﾌﾟ|配信拒否|受信拒否)(して|してください|お願いします)?$' then 'opt_out'
    -- 番号が 2 つ以上（「1と2」「1か3」）は人が確認
    when (select count(distinct m[1]) from regexp_matches(s, '([①②③]|(?<![0-9])[123](?![0-9]))', 'g') m) >= 2 then 'review'
    when s ~ '^(①|1)(番|番で|番です|番でお願いします|番希望|です|で|でお願いします|希望|希望です|お願いします|をお願いします)?$' then 'interview_wanted'
    when s ~ '^(②|2)(番|番で|番です|番でお願いします|番希望|です|で|でお願いします|希望|希望です|お願いします|をお願いします)?$' then 'diagnosis_wanted'
    when s ~ '^(③|3)(番|番で|番です|です|で)?$' then 'not_interested'
    -- 否定を含む文は言葉での判定をしない（「面談は希望しません」を面談希望にしない）
    when s ~ '(ない|ません|しない|不要|いらない|結構|やめ|止め)' and s !~ '^(興味|きょうみ)(が|は)?(ない|ありません|無い)(です)?$' then 'review'
    when s ~ '^(キャリア)?面談(を|の)?(希望|お願い|したい|受けたい)' then 'interview_wanted'
    when s ~ '^(市場価値)?診断(を|の)?(希望|お願い|したい|受けたい)' then 'diagnosis_wanted'
    when s ~ '^(興味|きょうみ)(が|は)?(ない|ありません|無い)(です)?$' then 'not_interested'
    when s ~ '^(はい|ハイ|ﾊｲ|お願いします|電話(ください|下さい|お願いします|ほしい|欲しい|して)|折り返し(ください|下さい|お願いします)?|連絡(ください|下さい|お願いします))$' then 'callback'
    else 'review' end
  from t
$$;
comment on function scout_classify_reply(text) is '朝のスカウト・留守電 SMS への返信の分類（仮仕様 E30）。迷うものは review（人が確認）';

-- 通知先：管理者・PM・架電する人（共通キューで 2 人が協力して架電する運用のため全員）
create or replace function scout_notify(p_contact uuid, p_link text, p_title text, p_kind text default 'scout') returns void
language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select distinct ur.user_id, p_kind, left(p_title, 200), null, p_link
  from user_roles ur join users u on u.id = ur.user_id and u.status = 'active'
  where ur.role in ('admin', 'pm', 'team_leader', 'caller')
    and not exists(select 1 from notifications n where n.user_id = ur.user_id and n.link = p_link and n.title = left(p_title, 200) and n.read_at is null)
$$;
revoke execute on function scout_notify(uuid, text, text, text) from public, anon, authenticated;

-- 朝のスカウト・留守電 SMS を 30 日以内に送った人か
create or replace function scout_contact_recent(p_contact uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from scout_call_items i where i.contact_id = p_contact and i.list_date >= jst_today() - 30)
      or exists(select 1 from sms_messages s where s.contact_id = p_contact and s.kind = 'voicemail' and s.direction = 'out'
                and s.status = 'sent' and s.created_at > now() - interval '30 days')
$$;
revoke execute on function scout_contact_recent(uuid) from public, anon, authenticated;

-- 返信を反映する（関心・架電リスト・通知）。p_kind は scout_classify_reply の結果
create or replace function scout_apply_reply(p_contact uuid, p_kind text, p_text text, p_link text) returns void
language plpgsql security definer set search_path = public as $$
declare nm text; title text;
begin
  select coalesce(nullif(btrim(c.last_name), ''), 'お客') into nm from contacts c where c.id = p_contact;
  if p_kind = 'opt_out' then
    -- 配信停止は dm_sms_inbound 側で処理済み。関心も「興味なし」扱いにはしない（住宅事業の連絡は別）
    update scout_call_items set status = 'excluded', excluded_reason = 'opted_out'
    where contact_id = p_contact and status = 'pending' and list_date >= jst_today() - 30;
    perform scout_notify(p_contact, p_link, nm || '様から配信停止の返信がありました（今後は送りません）', 'scout_reply');
    return;
  end if;
  insert into contact_talent_status(contact_id, interest, source, hold_auto, last_text, updated_at, reviewed_by, reviewed_at)
  values (p_contact, p_kind, 'sms_reply', p_kind in ('review', 'not_interested'), left(p_text, 300), now(), null, null)
  on conflict (contact_id) do update set
    -- 面談・診断の希望のあとに来た雑談（要確認）で関心を消さない。保留だけかける
    interest = case when excluded.interest = 'review' and contact_talent_status.interest in ('interview_wanted', 'diagnosis_wanted', 'callback')
                    then contact_talent_status.interest else excluded.interest end,
    source = 'sms_reply', hold_auto = excluded.hold_auto, last_text = excluded.last_text, updated_at = now(), reviewed_by = null, reviewed_at = null;

  if p_kind = 'not_interested' then
    update scout_call_items set status = 'excluded', excluded_reason = 'not_interested'
    where contact_id = p_contact and status = 'pending' and list_date >= jst_today() - 30;
  end if;

  title := nm || '様から' || case p_kind
    when 'interview_wanted' then '「①キャリア面談希望」の返信がありました（Sランク・すぐに架電）'
    when 'diagnosis_wanted' then '「②市場価値診断希望」の返信がありました（Sランク）'
    when 'callback' then '「折り返し希望」の返信がありました'
    when 'not_interested' then '「③興味なし」の返信がありました（人材の架電・SMSの対象から外しました）'
    else '返信がありました（自動では判定できないため確認してください。確認まで自動SMSを止めています）' end;
  perform scout_notify(p_contact, p_link, title, 'scout_reply');
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'scout.reply', 'contact', p_contact::text, jsonb_build_object('kind', p_kind));
end $$;
revoke execute on function scout_apply_reply(uuid, text, text, text) from public, anon, authenticated;

-- ---------- 受信（既存の関数に、朝の配信の返信の分類を足す） ----------
create or replace function dm_sms_inbound(p_key text, p_phone text, p_text text, p_device text default null, p_external_id text default null)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare h text := rule('dm_sms_webhook')->>'key_hash'; ph text; r dm_recipients; kind text; t text := left(coalesce(p_text, ''), 1000);
        cid uuid; mid uuid; dev text := nullif(left(coalesce(p_device, ''), 20), ''); ext text := nullif(left(coalesce(p_external_id, ''), 200), '');
        link text; sk text; is_scout boolean := false;
begin
  if coalesce(h, '') = '' or p_key is null or encode(extensions.digest(p_key, 'sha256'), 'hex') <> h then return 'unauthorized'; end if;
  if p_phone is null or p_phone !~ '^\+81[0-9]{9,10}$' then return 'ignored'; end if;
  if dev is not null and dev !~ '^[A-Za-z0-9_-]{1,20}$' then dev := null; end if;
  if ext is not null and exists(select 1 from sms_messages where direction = 'in' and external_id = ext) then return 'duplicate'; end if;
  ph := phone_hash(p_phone);
  kind := dm_classify_sms_reply(t);
  -- この番号に 60 日以内に送った DM（最新）
  select r2.* into r from dm_recipients r2
  join dm_campaigns m on m.id = r2.campaign_id and m.channel = 'sms'
  join contact_phones p on p.contact_id = r2.contact_id and p.phone_hash = ph
  where r2.status = 'sent' and r2.sent_at > now() - interval '60 days'
  order by r2.sent_at desc limit 1
  for update of r2;
  -- お客様の特定：DM を送った人 → 個別に送った人 → その番号を持つ人が 1 人だけならその人（別人を推測で結び付けない）
  cid := r.contact_id;
  if cid is null then
    select s.contact_id into cid from sms_messages s where s.phone_hash = ph and s.contact_id is not null order by s.created_at desc limit 1;
  end if;
  if cid is null then
    select min(p.contact_id::text)::uuid into cid from contact_phones p join contacts c on c.id = p.contact_id and c.deleted_at is null
    where p.phone_hash = ph having count(distinct p.contact_id) = 1;
  end if;
  if length(t) > 0 then
    insert into sms_messages(contact_id, phone_hash, phone_tail, direction, body, device_key, status, external_id)
    values (cid, ph, case when cid is null then right(p_phone, 4) end, 'in', t, dev, 'received', ext)
    on conflict do nothing
    returning id into mid;
    if mid is null then return 'duplicate'; end if;
  end if;
  link := case when cid is not null then '/messages/' || cid::text when mid is not null then '/messages/n/' || mid::text end;

  -- 朝のスカウト・留守電 SMS を送った人の返信は、①②③で分類する（P1-SCOUT-07）
  if cid is not null and scout_contact_recent(cid) then
    is_scout := true;
    sk := scout_classify_reply(t);
    if sk = 'opt_out' then kind := 'opt_out'; end if;
    -- DM 側の反応の記録：面談・診断・折り返し＝電話希望、興味なし、その他＝返信
    if kind <> 'opt_out' then
      kind := case sk when 'interview_wanted' then 'call_wanted' when 'diagnosis_wanted' then 'call_wanted' when 'callback' then 'call_wanted'
                      when 'not_interested' then 'not_interested' else 'replied' end;
    end if;
  end if;

  if kind = 'opt_out' then
    insert into dm_optouts(phone_hash, source) values (ph, 'sms_reply') on conflict (phone_hash) do nothing;
    if cid is not null then perform dm_optout_contact(cid, 'sms_reply'); end if;
  end if;
  if is_scout then
    perform scout_apply_reply(cid, sk, t, link);
  elsif link is not null then
    perform sms_notify(cid, link, case kind when 'call_wanted' then 'SMSに「電話希望」の返信がありました' when 'opt_out' then 'SMSで「停止」の返信がありました（配信停止にしました）' else 'SMSが届きました' end);
  end if;

  if r.id is null then
    if cid is not null then
      insert into audit_logs(actor_id, action, target_type, target_id, diff)
      values (null, 'sms.inbound', 'contact', cid::text, jsonb_build_object('kind', kind));
    end if;
    return case when cid is null then 'unmatched' else 'message' end;
  end if;
  -- 電話希望・停止の後に来た雑談で上書きしない
  if kind = 'replied' and r.response in ('call_wanted', 'opt_out', 'not_interested') then
    update dm_recipients set reply_text = left(t, 300) where id = r.id;
    return 'kept';
  end if;
  update dm_recipients set response = kind, reply_text = left(t, 300), responded_at = now() where id = r.id;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.reply', 'contact', r.contact_id::text, jsonb_build_object('response', kind, 'source', 'sms'));
  return kind;
end $$;

-- ---------- 人が分類を確認・修正する ----------
create or replace function scout_reply_review(p_contact uuid, p_interest text) returns void
language plpgsql security definer set search_path = public as $$
declare old text; me uuid := app_user_id();
begin
  if not (can_call_role() or is_manager()) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_interest not in ('interview_wanted', 'diagnosis_wanted', 'callback', 'not_interested', 'none') then raise exception 'BAD_INTEREST'; end if;
  if not can_view_contact(p_contact) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select interest into old from contact_talent_status where contact_id = p_contact for update;
  if p_interest = 'none' then
    -- 「特に希望なし（通常どおり架電）」：要確認を外して自動の SMS も再開する
    if old = 'review' then
      delete from contact_talent_status where contact_id = p_contact;
    else
      update contact_talent_status set hold_auto = false, reviewed_by = me, reviewed_at = now(), updated_at = now() where contact_id = p_contact;
    end if;
    update scout_call_items set status = 'pending', excluded_reason = null
    where contact_id = p_contact and status = 'excluded' and excluded_reason = 'review' and list_date >= jst_today() - 30;
  else
    insert into contact_talent_status(contact_id, interest, source, hold_auto, updated_at, reviewed_by, reviewed_at)
    values (p_contact, p_interest, 'manual', p_interest = 'not_interested', now(), me, now())
    on conflict (contact_id) do update set interest = excluded.interest, source = 'manual', hold_auto = excluded.hold_auto,
      updated_at = now(), reviewed_by = me, reviewed_at = now();
    if p_interest = 'not_interested' then
      update scout_call_items set status = 'excluded', excluded_reason = 'not_interested'
      where contact_id = p_contact and status = 'pending' and list_date >= jst_today() - 30;
    else
      -- 興味なし・要確認で外していた人を、架電リストに戻す
      update scout_call_items set status = 'pending', excluded_reason = null
      where contact_id = p_contact and status = 'excluded' and excluded_reason in ('not_interested', 'review') and list_date >= jst_today() - 30;
    end if;
  end if;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (me, 'scout.reply_review', 'contact', p_contact::text, jsonb_build_object('from', old, 'to', p_interest));
end $$;
revoke all on function scout_reply_review(uuid, text) from public, anon;
grant execute on function scout_reply_review(uuid, text) to authenticated;

-- ---------- LP アクセスの通知（指示書 6 章） ----------
-- 最初にページを開いたとき・予約や診断を終えたとき（S ランクの行動）に、架電する人全員へ通知する。
create or replace function scout_lp_notify(r dm_recipients, p_event text, p_first_view boolean) returns void
language plpgsql security definer set search_path = public as $$
declare nm text; is_scout boolean; title text;
begin
  select m.scout into is_scout from dm_campaigns m where m.id = r.campaign_id;
  if not coalesce(is_scout, false) then return; end if;
  if not (p_first_view or p_event in ('form_submit', 'diagnosis_done')) then return; end if;
  select coalesce(nullif(btrim(c.last_name), ''), 'お客') into nm from contacts c where c.id = r.contact_id;
  title := nm || '様が' || case
    when p_event = 'form_submit' then '面談の予約・申し込みをしました（Sランク・すぐに架電）'
    when p_event = 'diagnosis_done' then '診断を最後まで終えました（Aランク）'
    else 'LPにアクセスしました' end;
  if p_first_view then
    update scout_call_items set first_lp_notified_at = now()
    where recipient_id = r.id and first_lp_notified_at is null;
    if not found then return; end if;  -- すでに通知済み（同時アクセス）
  end if;
  perform scout_notify(r.contact_id, '/call-center?contact=' || r.contact_id::text || '&scout=today', title, 'scout_lp');
end $$;
revoke execute on function scout_lp_notify(dm_recipients, text, boolean) from public, anon, authenticated;
