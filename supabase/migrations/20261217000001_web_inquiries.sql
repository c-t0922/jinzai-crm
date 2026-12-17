-- =====================================================================
-- P4-01・02・07・08 外部 HP・LP・記事メディアからの問い合わせ受信（2026-12-17 社長指示）
--  * HP・LP・記事メディアは Codex 側で制作する。CRM は「受け取って営業・成約まで管理する」側。
--  * 受信は API キー（DB にはハッシュだけ）で認証し、送信側が発行する eventId で二重登録を防ぐ。
--  * 受け取った内容はまず受付箱（web_inquiry_inbox）に入れてから処理する。処理に失敗しても受付箱に残り、
--    管理画面から再処理できる（データを消さない）。処理が済んだら受付箱の本文（個人情報）は消す。
--    形式エラーの本文は管理者の確認用に残し、30 日で消す。同意の無い問い合わせ（CONSENT_REQUIRED）は保存しない。
--  * 集客経路はマスタ（inquiry_channels）で管理し、管理画面から追加できる。
--    分類は「UTM・参照元のドメイン・本人の自己申告」の決まった規則だけで行い、推測はしない。
--    どれにも当てはまらなければ「流入元不明」（unknown）。不明を AI 経由として数えない。
--  * 年収は金額を持たず帯だけ（docs/13 E12 と同じ方針）。AI で推測した値は保存しない。
--  * テスト用キーで届いた問い合わせは is_test=true で記録し、顧客は作らず通知もしない（KPI からも除外）。
-- =====================================================================

-- ---------- 集客経路マスタ ----------
create table inquiry_channels (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check (char_length(label) between 1 and 40),
  -- existing=既存住宅反響リスト系 / organic_search / generative_ai / social / referral / direct / other / unknown
  category text not null check (category in ('existing', 'organic_search', 'generative_ai', 'social', 'referral', 'direct', 'other', 'unknown')),
  match_hosts text[] not null default '{}',        -- 参照元 URL のドメイン（サブドメインも一致）
  match_utm_sources text[] not null default '{}',  -- utm_source（小文字で完全一致）
  sort_order integer not null default 100,
  active boolean not null default true,
  is_system boolean not null default false,        -- 分類の決まりで使う経路（direct/other/unknown 等）は無効化・分類変更不可
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger inquiry_channels_updated before update on inquiry_channels for each row execute function set_updated_at();
comment on table inquiry_channels is '集客経路マスタ。分類はドメイン・UTM の一致だけで行う（推測しない）';

insert into inquiry_channels(code, label, category, match_hosts, match_utm_sources, sort_order, is_system) values
  ('housing_list',   '既存住宅反響リスト', 'existing',       '{}', '{}', 10, true),
  ('sms',            'SMS',               'existing',       '{}', '{sms}', 20, false),
  ('call',           '架電',              'existing',       '{}', '{}', 30, false),
  ('google_organic', 'Google自然検索',     'organic_search', '{google.com,google.co.jp}', '{google}', 40, false),
  ('bing_organic',   'Bing自然検索',       'organic_search', '{bing.com}', '{bing}', 50, false),
  ('chatgpt',        'ChatGPT',           'generative_ai',  '{chatgpt.com,chat.openai.com}', '{chatgpt.com,chatgpt,openai}', 60, false),
  ('gemini',         'Gemini',            'generative_ai',  '{gemini.google.com,bard.google.com}', '{gemini,gemini.google.com}', 70, false),
  ('perplexity',     'Perplexity',        'generative_ai',  '{perplexity.ai}', '{perplexity,perplexity.ai}', 80, false),
  ('other_ai',       'その他生成AI',       'generative_ai',  '{copilot.microsoft.com,claude.ai,chat.deepseek.com,grok.com,you.com,phind.com,poe.com}', '{copilot,claude,claude.ai,deepseek,grok}', 90, false),
  ('instagram',      'Instagram',         'social',         '{instagram.com}', '{instagram,ig}', 100, false),
  ('tiktok',         'TikTok',            'social',         '{tiktok.com}', '{tiktok}', 110, false),
  ('x_twitter',      'X',                 'social',         '{x.com,twitter.com,t.co}', '{x,twitter}', 120, false),
  ('youtube',        'YouTube',           'social',         '{youtube.com,youtu.be}', '{youtube}', 130, false),
  ('note',           'note',              'social',         '{note.com}', '{note}', 140, false),
  ('referral',       '友人紹介',           'referral',       '{}', '{referral,friend}', 150, false),
  ('partner',        '業務提携',           'referral',       '{}', '{partner}', 160, false),
  ('direct',         '直接アクセス',       'direct',         '{}', '{}', 170, true),
  ('other',          'その他',             'other',          '{}', '{}', 180, true),
  ('unknown',        '流入元不明',         'unknown',        '{}', '{}', 190, true);

-- ---------- 集客費用（経路 × 月、整数円） ----------
create table inquiry_channel_costs (
  channel_code text not null references inquiry_channels(code) on update cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount integer not null check (amount >= 0),
  note text check (char_length(note) <= 200),
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  primary key (channel_code, month)
);
comment on table inquiry_channel_costs is '集客費用（月ごと・円）。未入力の月は「未計測」として扱い 0 円とみなさない';

-- ---------- 受信用 API キー（ハッシュのみ保存） ----------
create table inquiry_api_keys (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(label) between 1 and 40),
  environment text not null check (environment in ('test', 'live')),
  key_prefix text not null,                       -- 画面での見分け用（先頭 12 文字）
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  last_used_at timestamptz
);

-- ---------- 受付箱（届いたものを先に保存。処理後は本文を消す） ----------
create table web_inquiry_inbox (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique check (char_length(event_id) between 8 and 100),
  api_key_id uuid references inquiry_api_keys(id) on delete set null,
  is_test boolean not null default false,
  status text not null check (status in ('accepted', 'processed', 'failed', 'invalid')),
  payload jsonb,                                  -- 処理済みになったら null にする（個人情報を二重に持たない）
  payload_hash text not null,                     -- 同じ eventId で中身が違う再送を見分ける
  error_code text,
  errors jsonb,
  attempts integer not null default 0,
  inquiry_id uuid,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index web_inquiry_inbox_open_idx on web_inquiry_inbox(received_at desc) where status in ('accepted', 'failed', 'invalid');

-- ---------- 問い合わせ（活動の記録。顧客の基本情報は contacts に入れる） ----------
create table web_inquiries (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  contact_id uuid references contacts(id) on delete set null,
  is_test boolean not null default false,
  source_site text not null check (char_length(source_site) between 1 and 60),
  external_customer_id text check (char_length(external_customer_id) <= 100),
  form_type text not null default 'inquiry' check (form_type in ('inquiry', 'diagnosis', 'meeting_request', 'other')),
  submitted_at timestamptz not null,
  received_at timestamptz not null default now(),
  -- 本人が入力した情報（取得できないものは null＝未取得）
  age smallint check (age between 15 and 99),
  current_job text check (char_length(current_job) <= 100),
  employment_type text,
  current_income_band text check (current_income_band in ('u100','100','200','300','400','500','600','700','800','900','1000plus')),
  desired_income_band text check (desired_income_band in ('u100','100','200','300','400','500','600','700','800','900','1000plus')),
  consultation text check (char_length(consultation) <= 2000),
  preferred_contact_method text check (preferred_contact_method in ('phone', 'sms', 'email', 'line', 'any')),
  preferred_contact_time text check (char_length(preferred_contact_time) <= 200),
  preferred_meeting_slots jsonb not null default '[]',   -- [{start,end}] 最大 5 件
  preferred_meeting_note text check (char_length(preferred_meeting_note) <= 200),
  -- 同意（本人の操作の記録）
  privacy_agreed boolean not null,
  contact_agreed boolean,
  privacy_policy_version text,
  consent_text_version text,
  agreed_at timestamptz,
  -- 流入（初回・最終）。channel はマスタのコード、basis は分類の根拠
  first_channel text not null references inquiry_channels(code) on update cascade,
  first_channel_basis text not null check (first_channel_basis in ('utm', 'referrer', 'self_reported', 'direct', 'unknown', 'manual')),
  first_touch_at timestamptz,
  first_landing_url text,
  first_referrer_url text,
  first_utm jsonb,
  last_channel text not null references inquiry_channels(code) on update cascade,
  last_channel_basis text not null check (last_channel_basis in ('utm', 'referrer', 'self_reported', 'direct', 'unknown', 'manual')),
  last_touch_at timestamptz,
  last_landing_url text,
  last_referrer_url text,
  last_utm jsonb,
  self_reported_channel text,                    -- 本人がフォームで選んだ「何で知ったか」
  inquiry_page_url text,
  article_id text check (char_length(article_id) <= 100),
  article_title text check (char_length(article_title) <= 200),
  diagnosis jsonb,                               -- 診断結果（サイトが本人に表示した結果そのもの）
  -- 対応
  status text not null default 'new' check (status in ('new', 'in_progress', 'contacted', 'closed', 'invalid')),
  assignee_user_id uuid references users(id),
  first_response_at timestamptz,
  first_response_by uuid references users(id),
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index web_inquiries_received_idx on web_inquiries(received_at desc, id desc);
create index web_inquiries_contact_idx on web_inquiries(contact_id, submitted_at);
create index web_inquiries_assignee_idx on web_inquiries(assignee_user_id, status);
create index web_inquiries_open_idx on web_inquiries(received_at) where status = 'new' and not is_test;
create index web_inquiries_ext_idx on web_inquiries(source_site, external_customer_id) where external_customer_id is not null;
create trigger web_inquiries_updated before update on web_inquiries for each row execute function set_updated_at();
alter table web_inquiry_inbox add constraint web_inquiry_inbox_inquiry_fk foreign key (inquiry_id) references web_inquiries(id) on delete set null;

-- 割り当て・通知の設定（担当候補を順番に割り当てる。空なら担当なしで管理者・PM に通知）
insert into call_rules(key, value, description) values
  ('web_inquiry_routing', '{"assignee_user_ids": [], "next_index": 0, "sla_minutes": 30}',
   'Web 問い合わせの担当の割り当て（順番）と、初回対応の目安（分）')
on conflict (key) do nothing;

-- =====================================================================
-- RLS
-- =====================================================================
alter table inquiry_channels enable row level security;
alter table inquiry_channel_costs enable row level security;
alter table inquiry_api_keys enable row level security;
alter table web_inquiry_inbox enable row level security;
alter table web_inquiries enable row level security;

-- 経路マスタ：ログインユーザーは参照可、変更は管理者・PM（RPC 経由）
create policy inquiry_channels_select on inquiry_channels for select to authenticated using (true);
-- 費用：管理者・PM・経営陣が参照（変更は RPC）
create policy inquiry_channel_costs_select on inquiry_channel_costs for select to authenticated
  using ((select is_manager()) or (select has_role('executive')));
-- API キー：管理者だけ参照（ハッシュ列は見せない。画面は RPC の一覧を使う）
create policy inquiry_api_keys_select on inquiry_api_keys for select to authenticated using ((select has_role('admin')));
-- 受付箱：管理者だけ
create policy web_inquiry_inbox_select on web_inquiry_inbox for select to authenticated using ((select has_role('admin')));
-- 問い合わせ：管理者・PM は全件、それ以外は自分が担当か、その顧客を見られる人
create policy web_inquiries_select on web_inquiries for select to authenticated using (
  (select is_manager())
  or assignee_user_id = (select app_user_id())
  or (contact_id is not null and can_view_contact(contact_id))
);
revoke insert, update, delete on inquiry_channels, inquiry_channel_costs, inquiry_api_keys, web_inquiry_inbox, web_inquiries from anon, authenticated;
revoke select on inquiry_api_keys, web_inquiry_inbox from anon;
revoke select on inquiry_api_keys from authenticated;
grant select (id, label, environment, key_prefix, created_by, created_at, revoked_at, revoked_by, last_used_at) on inquiry_api_keys to authenticated;

-- =====================================================================
-- 経路の分類（決まった規則だけ。推測しない）
-- =====================================================================
create or replace function inquiry_url_host(p_url text) returns text
language sql immutable as $$
  select nullif(lower(regexp_replace(substring(coalesce(p_url, '') from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/?#:@]+)'), '^www\.', '')), '')
$$;

/**
 * 1 回分の流入（touch）を経路に分ける。戻り値 {channel, basis}
 *  1. utm_source がマスタの match_utm_sources に一致 → その経路（basis=utm）
 *  2. 参照元 URL のドメインが match_hosts に一致（長い一致を優先。gemini.google.com > google.com）→ basis=referrer
 *  3. 参照元が自社サイト以外で、どれにも一致しない → その他（other, basis=referrer）
 *  4. 流入の記録はあるが参照元も UTM も無い → 直接アクセス（direct）
 *  5. 流入の記録が無い → 流入元不明（unknown）
 *  本人の自己申告は 4・5 のときだけ使う（basis=self_reported）。
 */
create or replace function inquiry_classify_touch(p_touch jsonb, p_self text, p_own_hosts text[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  src text := lower(nullif(trim(p_touch->'utm'->>'source'), ''));
  ref text := nullif(trim(p_touch->>'referrerUrl'), '');
  host text := inquiry_url_host(ref);
  ch text;
  self_ok boolean := p_self is not null and exists(select 1 from inquiry_channels where code = p_self and active and category not in ('unknown', 'direct'));
begin
  if src is not null then
    select code into ch from inquiry_channels where active and src = any(match_utm_sources) order by sort_order limit 1;
    if ch is not null then return jsonb_build_object('channel', ch, 'basis', 'utm'); end if;
  end if;
  if host is not null and not (host = any(p_own_hosts) or exists(select 1 from unnest(p_own_hosts) o where host like '%.' || o)) then
    select c.code into ch from inquiry_channels c, unnest(c.match_hosts) h
    where c.active and (host = h or host like '%.' || h)
    order by length(h) desc, c.sort_order limit 1;
    if ch is not null then return jsonb_build_object('channel', ch, 'basis', 'referrer'); end if;
    return jsonb_build_object('channel', 'other', 'basis', 'referrer');
  end if;
  if src is not null then
    -- UTM はあるがマスタに無い source（新しい媒体）。勝手に既存の経路へ寄せない
    return jsonb_build_object('channel', 'other', 'basis', 'utm');
  end if;
  if self_ok then return jsonb_build_object('channel', p_self, 'basis', 'self_reported'); end if;
  if p_touch is not null and jsonb_typeof(p_touch) = 'object' and (p_touch ? 'landingUrl' or p_touch ? 'at') then
    return jsonb_build_object('channel', 'direct', 'basis', 'direct');
  end if;
  return jsonb_build_object('channel', 'unknown', 'basis', 'unknown');
end $$;

-- =====================================================================
-- 受信（未ログインの送信元サーバーから。API キーで認証）
-- =====================================================================
create or replace function inquiry_api_key_lookup(p_key text) returns inquiry_api_keys
language sql stable security definer set search_path = public, extensions as $$
  select * from inquiry_api_keys
  where p_key is not null and key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex') and revoked_at is null
$$;

-- 受付箱 1 件を処理する（内部用。web_inquiry_receive と再処理から呼ぶ）
create or replace function web_inquiry_process(p_inbox uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  b web_inquiry_inbox;
  p jsonb;
  per jsonb; mk jsonb; cs jsonb;
  own text[];
  ft jsonb; lt jsonb; self_ch text;
  fc jsonb; lc jsonb;
  cid uuid; iid uuid;
  sub timestamptz;
  nm text; kn text; ln text; fn text; lk text; fk text;
  ph text; em text; age_v int;
  routing jsonb := rule('web_inquiry_routing');
  assignees uuid[]; idx int; assignee uuid;
  inc text; ch_label text;
  consent_st consent_status;
begin
  select * into b from web_inquiry_inbox where id = p_inbox for update;
  if b.id is null or b.status = 'processed' then return b.inquiry_id; end if;
  p := b.payload;
  per := coalesce(p->'customer', '{}'); mk := coalesce(p->'marketing', '{}'); cs := coalesce(p->'consent', '{}');
  sub := coalesce((p->>'submittedAt')::timestamptz, b.received_at);
  own := array(select inquiry_url_host(x) from jsonb_array_elements_text(coalesce(p->'ownOrigins', '[]')) x where inquiry_url_host(x) is not null);
  self_ch := nullif(mk->>'selfReportedChannel', '');
  ft := mk->'firstTouch'; lt := coalesce(mk->'lastTouch', mk->'firstTouch');
  fc := inquiry_classify_touch(ft, self_ch, own);
  lc := inquiry_classify_touch(lt, self_ch, own);

  -- 顧客：同じサイトの同じ顧客 ID で以前に作った顧客がいればその人に付ける。
  -- 電話番号・メールが同じだけでは統合しない（重複候補として出すだけ。CLAUDE.md）
  if not b.is_test then
    if nullif(per->>'externalCustomerId', '') is not null then
      select contact_id into cid from web_inquiries
      where source_site = p->>'sourceSite' and external_customer_id = per->>'externalCustomerId' and contact_id is not null and not is_test
      order by submitted_at limit 1;
    end if;
    if cid is null then
      nm := regexp_replace(trim(per->>'name'), '\s+', ' ', 'g');
      ln := split_part(nm, ' ', 1); fn := nullif(trim(substr(nm, length(ln) + 1)), '');
      kn := nullif(regexp_replace(trim(coalesce(per->>'nameKana', '')), '\s+', ' ', 'g'), '');
      lk := case when kn is not null then split_part(kn, ' ', 1) end;
      fk := case when kn is not null then nullif(trim(substr(kn, length(lk) + 1)), '') end;
      em := lower(nullif(trim(per->>'email'), ''));
      age_v := nullif(per->>'age', '')::int;
      inc := per->>'currentIncomeBand';
      insert into contacts(last_name, first_name, last_name_kana, first_name_kana, email, area_pref, area_city,
                           first_inquiry_at, primary_source, source_detail, job_change_intent, employment_type,
                           birth_year, income_band, next_call_at)
      values (left(ln, 50), left(coalesce(fn, ''), 50), left(lk, 50), left(fk, 50), em,
              nullif(per->>'prefecture', ''), left(nullif(per->>'city', ''), 100),
              sub, 'lp', left(coalesce(nullif(p->>'sourceSite', ''), 'web'), 100), 'consult_wanted', nullif(per->>'employmentType', ''),
              case when age_v is not null then extract(year from sub at time zone 'Asia/Tokyo')::int - age_v end,
              case when inc in ('u100', '100', '200', '300', '400') then inc when inc is not null then '500plus' end,
              now())
      returning id into cid;
      ph := nullif(per->>'phoneE164', '');
      if ph is not null then
        insert into contact_phones(contact_id, phone_raw, phone_e164, type, is_valid, is_primary)
        values (cid, ph, ph, case when ph ~ '^\+81[789]0' then 'mobile' else 'landline' end, true, true);
      end if;
      -- 重複候補（同じ番号・メールが 6 人以上いる「共通の番号」は除く。docs/13 E11）
      with hits as (
        select x.contact_id other, 'phone' k from contact_phones x
        where ph is not null and x.phone_hash = phone_hash(ph) and x.contact_id <> cid
          and (select count(*) from (select 1 from contact_phones y where y.phone_hash = phone_hash(ph) limit 7) s) <= 6
        union all
        select c.id, 'email' from contacts c
        where em is not null and c.email_normalized = em and c.id <> cid and c.deleted_at is null
          and (select count(*) from (select 1 from contacts z where z.email_normalized = em and z.deleted_at is null limit 7) s) <= 6
      ), agg as (select other, array_agg(distinct k) keys from hits group by other)
      insert into duplicate_candidates(contact_id_a, contact_id_b, match_keys, score)
      select least(cid, other), greatest(cid, other), keys, cardinality(keys) * 0.5 from agg
      on conflict (contact_id_a, contact_id_b) do nothing;
    end if;

    insert into contact_sources(contact_id, source_system, source_app_id, source_record_id, utm, lp_id, ad_media)
    values (cid, 'web', left(coalesce(p->>'sourceSite', ''), 60), b.event_id, coalesce(lt->'utm', ft->'utm'),
            left(coalesce(lt->>'landingUrl', ft->>'landingUrl'), 300), lc->>'channel')
    on conflict (source_system, source_app_id, source_record_id) do nothing;

    -- 利用許諾：個人情報の取扱いに同意し、かつ連絡に同意した人だけ「許諾」。連絡を断った人は「拒否」。
    -- 未回答は記録しない（初期値の「未確認」＝架電不可のまま）
    consent_st := case when (cs->>'privacyPolicyAgreed')::boolean and (cs->>'contactAgreed')::boolean then 'granted'
                       when (cs->>'contactAgreed')::boolean = false then 'denied' end;
    if consent_st is not null then
      insert into consents(contact_id, purpose, status, basis, terms_version, obtained_at, note)
      values (cid, 'jinzai_sales', consent_st, 'web_form', left(coalesce(cs->>'consentTextVersion', cs->>'privacyPolicyVersion'), 50),
              coalesce((cs->>'agreedAt')::timestamptz, sub), 'Web 問い合わせフォーム（' || left(coalesce(p->>'sourceSite', ''), 60) || '）');
    end if;

    -- 担当：設定の担当候補から順番に割り当てる（空なら担当なし）
    assignees := array(select x::uuid from jsonb_array_elements_text(coalesce(routing->'assignee_user_ids', '[]')) x
                       where exists(select 1 from users u where u.id = x::uuid and u.status = 'active'));
    if cardinality(assignees) > 0 then
      idx := coalesce((routing->>'next_index')::int, 0) % cardinality(assignees);
      assignee := assignees[idx + 1];
      update call_rules set value = jsonb_set(value, '{next_index}', to_jsonb((idx + 1) % cardinality(assignees)))
      where key = 'web_inquiry_routing';
      if not exists(select 1 from assignments where contact_id = cid and released_at is null) then
        insert into assignments(contact_id, user_id, reason) values (cid, assignee, 'web_inquiry');
      end if;
      update contacts set owner_user_id = coalesce(owner_user_id, assignee) where id = cid;
    end if;
  end if;

  insert into web_inquiries(event_id, contact_id, is_test, source_site, external_customer_id, form_type, submitted_at, received_at,
    age, current_job, employment_type, current_income_band, desired_income_band, consultation,
    preferred_contact_method, preferred_contact_time, preferred_meeting_slots, preferred_meeting_note,
    privacy_agreed, contact_agreed, privacy_policy_version, consent_text_version, agreed_at,
    first_channel, first_channel_basis, first_touch_at, first_landing_url, first_referrer_url, first_utm,
    last_channel, last_channel_basis, last_touch_at, last_landing_url, last_referrer_url, last_utm,
    self_reported_channel, inquiry_page_url, article_id, article_title, diagnosis, assignee_user_id)
  values (b.event_id, cid, b.is_test, left(p->>'sourceSite', 60), nullif(per->>'externalCustomerId', ''), coalesce(p->>'formType', 'inquiry'), sub, b.received_at,
    nullif(per->>'age', '')::int, nullif(per->>'currentJob', ''), nullif(per->>'employmentType', ''),
    nullif(per->>'currentIncomeBand', ''), nullif(per->>'desiredIncomeBand', ''), nullif(per->>'consultation', ''),
    nullif(per->>'preferredContactMethod', ''), nullif(per->>'preferredContactTime', ''),
    coalesce(per->'preferredMeetingSlots', '[]'), nullif(per->>'preferredMeetingNote', ''),
    coalesce((cs->>'privacyPolicyAgreed')::boolean, false), (cs->>'contactAgreed')::boolean,
    nullif(cs->>'privacyPolicyVersion', ''), nullif(cs->>'consentTextVersion', ''), (cs->>'agreedAt')::timestamptz,
    fc->>'channel', fc->>'basis', (ft->>'at')::timestamptz, ft->>'landingUrl', ft->>'referrerUrl', ft->'utm',
    lc->>'channel', lc->>'basis', (lt->>'at')::timestamptz, lt->>'landingUrl', lt->>'referrerUrl', lt->'utm',
    case when exists(select 1 from inquiry_channels where code = self_ch) then self_ch end,
    nullif(mk->>'inquiryPageUrl', ''), nullif(mk->>'articleId', ''), nullif(mk->>'articleTitle', ''), mk->'diagnosis', assignee)
  returning id into iid;

  -- 通知：担当者と管理者・PM（テストは通知しない）。本文に氏名・連絡先は入れない
  if not b.is_test then
    select label into ch_label from inquiry_channels where code = lc->>'channel';
    insert into notifications(user_id, kind, title, body, link)
    select u, 'web_inquiry', '新しい問い合わせ（' || coalesce(ch_label, '流入元不明') || '）',
           '希望の連絡：' || case per->>'preferredContactMethod' when 'phone' then '電話' when 'sms' then 'SMS' when 'email' then 'メール'
                                 when 'line' then 'LINE' when 'any' then 'どれでも' else '未取得' end
             || coalesce('（' || left(per->>'preferredContactTime', 60) || '）', ''),
           '/inquiries/' || iid
    from (select assignee u where assignee is not null
          union select ur.user_id from user_roles ur join users us on us.id = ur.user_id
                where ur.role in ('admin', 'pm') and us.status = 'active') t;
  end if;

  update web_inquiry_inbox set status = 'processed', payload = null, error_code = null, errors = null,
    inquiry_id = iid, processed_at = now(), attempts = attempts + 1 where id = b.id;
  return iid;
end $$;

/**
 * 受信の入口（anon から呼ぶ）。戻り値：
 *  {ok:false, error:'UNAUTHENTICATED'} / {ok:false, error:'IDEMPOTENCY_CONFLICT'}
 *  {ok:true, status:'created'|'duplicate'|'queued', inquiryId, contactId, test}
 * queued＝受付箱には保存したが処理に失敗（管理画面で再処理）。送信側は再送しなくてよい。
 */
create or replace function web_inquiry_receive(p_key text, p_event_id text, p_payload jsonb, p_payload_hash text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  k inquiry_api_keys := inquiry_api_key_lookup(p_key);
  b web_inquiry_inbox;
  iid uuid;
  st text := 'created';
begin
  if k.id is null then return jsonb_build_object('ok', false, 'error', 'UNAUTHENTICATED'); end if;
  if p_event_id is null or char_length(p_event_id) not between 8 and 100 or p_payload_hash !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_payload) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'VALIDATION_ERROR');
  end if;
  update inquiry_api_keys set last_used_at = now() where id = k.id;

  select * into b from web_inquiry_inbox where event_id = p_event_id for update;
  if b.id is not null then
    if b.payload_hash <> p_payload_hash then return jsonb_build_object('ok', false, 'error', 'IDEMPOTENCY_CONFLICT'); end if;
    if b.status = 'processed' then
      return jsonb_build_object('ok', true, 'status', 'duplicate', 'inquiryId', b.inquiry_id, 'test', b.is_test,
        'contactId', (select contact_id from web_inquiries where id = b.inquiry_id));
    end if;
    if b.status = 'invalid' then
      update web_inquiry_inbox set status = 'accepted', payload = p_payload, errors = null, error_code = null where id = b.id;
    end if;
    st := 'created';
  else
    insert into web_inquiry_inbox(event_id, api_key_id, is_test, status, payload, payload_hash)
    values (p_event_id, k.id, k.environment = 'test', 'accepted', p_payload, p_payload_hash)
    returning * into b;
  end if;

  begin
    iid := web_inquiry_process(b.id);
  exception when others then
    -- 処理だけ取り消し、受付箱の記録は残す（データを消さない）。原因はコードだけ残す（本文・個人情報はログに出さない）
    update web_inquiry_inbox set status = 'failed', error_code = sqlstate, attempts = attempts + 1 where id = b.id;
    return jsonb_build_object('ok', true, 'status', 'queued', 'inquiryId', null, 'contactId', null, 'test', b.is_test);
  end;
  return jsonb_build_object('ok', true, 'status', st, 'inquiryId', iid, 'test', b.is_test,
    'contactId', (select contact_id from web_inquiries where id = iid));
end $$;

/** 形式エラーの記録（キーが正しいときだけ）。管理者が受付箱で中身を確認できるようにする */
create or replace function web_inquiry_reject(p_key text, p_event_id text, p_payload jsonb, p_payload_hash text, p_errors jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare k inquiry_api_keys := inquiry_api_key_lookup(p_key);
begin
  if k.id is null then return jsonb_build_object('ok', false, 'error', 'UNAUTHENTICATED'); end if;
  update inquiry_api_keys set last_used_at = now() where id = k.id;
  -- 形式エラーの本文（個人情報を含みうる）は 30 日で消す
  delete from web_inquiry_inbox where status = 'invalid' and received_at < now() - interval '30 days';
  if p_event_id is null or char_length(p_event_id) not between 8 and 100 or p_payload_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', true, 'stored', false);
  end if;
  insert into web_inquiry_inbox(event_id, api_key_id, is_test, status, payload, payload_hash, error_code, errors)
  values (p_event_id, k.id, k.environment = 'test', 'invalid', p_payload, p_payload_hash, 'VALIDATION_ERROR', p_errors)
  on conflict (event_id) do update set payload = excluded.payload, payload_hash = excluded.payload_hash, errors = excluded.errors,
    attempts = web_inquiry_inbox.attempts + 1
  where web_inquiry_inbox.status = 'invalid';
  return jsonb_build_object('ok', true, 'stored', true);
end $$;

-- =====================================================================
-- 管理（管理者）：API キー・受付箱・割り当て設定・経路マスタ・費用
-- =====================================================================
create or replace function inquiry_api_key_create(p_label text, p_env text, p_prefix text, p_hash text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not has_role('admin') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_env not in ('test', 'live') or p_hash !~ '^[0-9a-f]{64}$' or char_length(coalesce(trim(p_label), '')) not between 1 and 40 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  insert into inquiry_api_keys(label, environment, key_prefix, key_hash, created_by)
  values (trim(p_label), p_env, left(p_prefix, 16), p_hash, app_user_id()) returning id into v;
  perform write_audit('inquiry.api_key_create', 'inquiry_api_keys', v::text, jsonb_build_object('label', trim(p_label), 'environment', p_env));
  return v;
end $$;

create or replace function inquiry_api_key_revoke(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  update inquiry_api_keys set revoked_at = now(), revoked_by = app_user_id() where id = p_id and revoked_at is null;
  perform write_audit('inquiry.api_key_revoke', 'inquiry_api_keys', p_id::text, null);
end $$;

-- 失敗・形式エラーの再処理（管理者）。形式エラーは送信側で直して再送してもらうのが基本
create or replace function web_inquiry_retry(p_inbox uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare iid uuid; b web_inquiry_inbox;
begin
  if not has_role('admin') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into b from web_inquiry_inbox where id = p_inbox;
  if b.id is null or b.status <> 'failed' then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  begin
    iid := web_inquiry_process(p_inbox);
  exception when others then
    update web_inquiry_inbox set error_code = sqlstate, attempts = attempts + 1 where id = p_inbox;
    perform write_audit('inquiry.retry_failed', 'web_inquiry_inbox', p_inbox::text, jsonb_build_object('code', sqlstate));
    return jsonb_build_object('ok', false, 'code', sqlstate);
  end;
  perform write_audit('inquiry.retry', 'web_inquiry_inbox', p_inbox::text, null);
  return jsonb_build_object('ok', true, 'inquiryId', iid);
end $$;

-- 形式エラーで残った受付箱を消す（送信側で直して再送した後など）
create or replace function web_inquiry_inbox_discard(p_inbox uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  delete from web_inquiry_inbox where id = p_inbox and status in ('invalid', 'failed');
  perform write_audit('inquiry.inbox_discard', 'web_inquiry_inbox', p_inbox::text, null);
end $$;

create or replace function web_inquiry_routing_set(p_assignees uuid[], p_sla_minutes int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_sla_minutes is null or p_sla_minutes not between 5 and 1440 or cardinality(coalesce(p_assignees, '{}')) > 20 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  update call_rules set value = jsonb_build_object('assignee_user_ids', to_jsonb(coalesce(p_assignees, '{}')), 'next_index', 0, 'sla_minutes', p_sla_minutes),
    updated_by = app_user_id(), updated_at = now()
  where key = 'web_inquiry_routing';
  perform write_audit('inquiry.routing', 'call_rules', 'web_inquiry_routing', jsonb_build_object('assignees', cardinality(coalesce(p_assignees, '{}')), 'sla', p_sla_minutes));
end $$;

-- 経路マスタの追加・変更（管理者・PM）。コードは追加後に変えない（集計の連続性のため）
create or replace function inquiry_channel_upsert(p_code text, p_label text, p_category text, p_hosts text[], p_utm text[], p_sort int, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare cur inquiry_channels;
  hosts text[] := array(select distinct lower(trim(h)) from unnest(coalesce(p_hosts, '{}')) h where trim(h) ~ '^[a-z0-9.-]+\.[a-z]{2,}$');
  utms text[] := array(select distinct lower(trim(u)) from unnest(coalesce(p_utm, '{}')) u where trim(u) ~ '^[a-z0-9._-]{1,60}$');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into cur from inquiry_channels where code = p_code;
  if cur.is_system and (p_category <> cur.category or not p_active) then
    raise exception 'SYSTEM_CHANNEL' using errcode = '22023';
  end if;
  if p_category in ('direct', 'unknown') and (cur.code is null or not cur.is_system) then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  insert into inquiry_channels(code, label, category, match_hosts, match_utm_sources, sort_order, active)
  values (p_code, trim(p_label), p_category, hosts, utms, coalesce(p_sort, 100), coalesce(p_active, true))
  on conflict (code) do update set label = excluded.label, category = excluded.category, match_hosts = excluded.match_hosts,
    match_utm_sources = excluded.match_utm_sources, sort_order = excluded.sort_order, active = excluded.active;
  perform write_audit('inquiry.channel', 'inquiry_channels', p_code, jsonb_build_object('label', trim(p_label), 'category', p_category, 'active', p_active));
end $$;

create or replace function inquiry_channel_cost_set(p_code text, p_month text, p_amount int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_amount is null then
    delete from inquiry_channel_costs where channel_code = p_code and month = p_month;
  else
    insert into inquiry_channel_costs(channel_code, month, amount, note, updated_by)
    values (p_code, p_month, p_amount, nullif(trim(p_note), ''), app_user_id())
    on conflict (channel_code, month) do update set amount = excluded.amount, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform write_audit('inquiry.cost', 'inquiry_channel_costs', p_code || ':' || p_month, jsonb_build_object('amount', p_amount));
end $$;

-- =====================================================================
-- 対応（担当者・管理者・PM）
-- =====================================================================
create or replace function web_inquiry_update(p_id uuid, p_action text, p_value text default null) returns void
language plpgsql security definer set search_path = public as $$
declare w web_inquiries; uid uuid := app_user_id();
begin
  select * into w from web_inquiries where id = p_id for update;
  if w.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if not (is_manager() or w.assignee_user_id = uid or (w.assignee_user_id is null and (has_role('team_leader') or has_role('caller') or has_role('career_advisor')))) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  case p_action
    when 'take' then  -- 自分が担当する（未担当のときだけ。管理者・PM は付け替え可）
      if w.assignee_user_id is not null and w.assignee_user_id <> uid and not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
      update web_inquiries set assignee_user_id = uid, status = case when status = 'new' then 'in_progress' else status end where id = p_id;
      if w.contact_id is not null and not exists(select 1 from assignments where contact_id = w.contact_id and released_at is null) then
        insert into assignments(contact_id, user_id, assigned_by, reason) values (w.contact_id, uid, uid, 'web_inquiry');
      end if;
    when 'assign' then -- 管理者・PM が担当を決める
      if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
      update web_inquiries set assignee_user_id = nullif(p_value, '')::uuid where id = p_id;
      if w.contact_id is not null and nullif(p_value, '') is not null then
        update assignments set released_at = now(), reason = 'reassigned' where contact_id = w.contact_id and released_at is null and user_id <> p_value::uuid;
        if not exists(select 1 from assignments where contact_id = w.contact_id and released_at is null) then
          insert into assignments(contact_id, user_id, assigned_by, reason) values (w.contact_id, p_value::uuid, uid, 'web_inquiry');
        end if;
        insert into notifications(user_id, kind, title, body, link)
        values (p_value::uuid, 'web_inquiry', '問い合わせの担当になりました', null, '/inquiries/' || p_id);
      end if;
    when 'responded' then -- 初回対応（連絡した）を記録
      update web_inquiries set first_response_at = coalesce(first_response_at, now()), first_response_by = coalesce(first_response_by, uid),
        assignee_user_id = coalesce(assignee_user_id, uid),
        status = case when status in ('new', 'in_progress') then 'contacted' else status end where id = p_id;
    when 'status' then
      if p_value not in ('new', 'in_progress', 'contacted', 'closed', 'invalid') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
      update web_inquiries set status = p_value where id = p_id;
    when 'note' then
      update web_inquiries set note = left(p_value, 1000) where id = p_id;
    else raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end case;
  perform write_audit('inquiry.' || p_action, 'web_inquiries', p_id::text, case when p_action in ('status', 'assign') then jsonb_build_object('value', p_value) end);
end $$;

-- 一覧（新しい順・キーセット）。面談・成約の状況は活動テーブルから引く
create or replace function web_inquiry_list(p_status text default null, p_group text default null, p_test boolean default false,
  p_before timestamptz default null, p_before_id uuid default null, p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := app_user_id(); mgr boolean := is_manager(); res jsonb;
begin
  if uid is null then raise exception 'UNAUTHENTICATED' using errcode = '42501'; end if;
  with base as (
    select w.* from web_inquiries w
    where w.is_test = coalesce(p_test, false)
      and (p_status is null or (p_status = 'open' and w.status in ('new', 'in_progress')) or w.status = p_status)
      and (p_group is null
           or (p_group = 'ai' and exists(select 1 from inquiry_channels c where c.code = w.first_channel and c.category = 'generative_ai'))
           or (p_group = 'organic' and exists(select 1 from inquiry_channels c where c.code = w.first_channel and c.category in ('organic_search', 'generative_ai', 'social')))
           or (p_group = 'unknown' and w.first_channel in ('unknown', 'direct')))
      and (p_before is null or (w.received_at, w.id) < (p_before, p_before_id))
      and (mgr or w.assignee_user_id = uid
           or (w.assignee_user_id is null and (has_role('team_leader') or has_role('caller') or has_role('career_advisor')))
           or (w.contact_id is not null and can_view_contact(w.contact_id)))
    order by w.received_at desc, w.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'receivedAt', b.received_at, 'submittedAt', b.submitted_at, 'contactId', b.contact_id,
      'name', case when b.contact_id is null then null else (select full_name from contacts where id = b.contact_id) end,
      'firstChannel', b.first_channel, 'firstBasis', b.first_channel_basis, 'lastChannel', b.last_channel,
      'landingUrl', coalesce(b.first_landing_url, b.last_landing_url), 'articleTitle', b.article_title, 'articleId', b.article_id,
      'consultation', left(b.consultation, 120),
      'contactMethod', b.preferred_contact_method, 'contactTime', b.preferred_contact_time,
      'status', b.status, 'assigneeId', b.assignee_user_id, 'assignee', (select name from users where id = b.assignee_user_id),
      'firstResponseAt', b.first_response_at,
      'apptScheduled', (select count(*) from appointments a where a.contact_id = b.contact_id and a.status in ('scheduled', 'rescheduled')),
      'apptNext', (select min(scheduled_at) from appointments a where a.contact_id = b.contact_id and a.status in ('scheduled', 'rescheduled') and a.scheduled_at >= now()),
      'apptDone', (select count(*) from appointments a where a.contact_id = b.contact_id and a.status = 'done'),
      'placed', (select count(*) from placements pl join applications ap on ap.id = pl.application_id join candidates cd on cd.id = ap.candidate_id
                 where cd.contact_id = b.contact_id and pl.offer_accepted_at is not null),
      'consent', b.privacy_agreed and coalesce(b.contact_agreed, false)
    ) order by b.received_at desc, b.id desc), '[]') into res from base b;
  return res;
end $$;

-- 未対応の件数（ベルの横・PC 通知用。ブラウザから直接呼ぶ＝サーバーの負荷なし）
create or replace function web_inquiry_open_summary() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'open', count(*) filter (where w.status = 'new'),
    'latestAt', max(w.received_at),
    'latestId', (array_agg(w.id order by w.received_at desc))[1],
    'overdue', count(*) filter (where w.status = 'new' and w.received_at < now() - make_interval(mins => coalesce((rule('web_inquiry_routing')->>'sla_minutes')::int, 30))))
  from web_inquiries w
  where app_user_id() is not null and not w.is_test and w.received_at > now() - interval '30 days'
    and (is_manager() or w.assignee_user_id = app_user_id() or (w.assignee_user_id is null and (has_role('team_leader') or has_role('caller') or has_role('career_advisor'))))
$$;

-- =====================================================================
-- 集客経路別 KPI（管理者・PM・経営陣。件数・金額だけで個人情報は返さない）
--  顧客ごとの経路：その顧客の最初の Web 問い合わせ（テスト除く）の初回 or 最終流入。
--  Web 問い合わせが無い顧客：kintone から来た人は「既存住宅反響リスト」、それ以外は「流入元不明」。
--  期間内に起きた出来事を、その顧客の経路で数える（JST の日付境界）。
-- =====================================================================
create or replace function inquiry_channel_kpi(p_from date, p_to date, p_basis text default 'first', p_group text default 'channel')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t0 timestamptz; t1 timestamptz; m0 text; m1 text; res jsonb;
begin
  if not (is_manager() or has_role('executive')) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 400 or p_basis not in ('first', 'last') or p_group not in ('channel', 'page') then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  t0 := p_from::timestamp at time zone 'Asia/Tokyo';
  t1 := (p_to + 1)::timestamp at time zone 'Asia/Tokyo';
  m0 := to_char(p_from, 'YYYY-MM'); m1 := to_char(p_to, 'YYYY-MM');

  with
  wi as (  -- 顧客ごとの最初の Web 問い合わせ
    select distinct on (contact_id) contact_id,
      case when p_basis = 'first' then first_channel else last_channel end ch,
      coalesce(nullif(article_id, ''), case when p_basis = 'first' then first_landing_url else last_landing_url end, inquiry_page_url) page_key,
      coalesce(article_title, regexp_replace(coalesce(case when p_basis = 'first' then first_landing_url else last_landing_url end, inquiry_page_url, ''), '^https?://[^/]+', '')) page_label
    from web_inquiries where not is_test and contact_id is not null
    order by contact_id, submitted_at, id
  ),
  ev as (
    -- 問い合わせ（期間内に届いた Web 問い合わせ。経路は問い合わせごと）
    select case when p_basis = 'first' then w.first_channel else w.last_channel end ch,
           coalesce(nullif(w.article_id, ''), case when p_basis = 'first' then w.first_landing_url else w.last_landing_url end, w.inquiry_page_url) page_key,
           coalesce(w.article_title, regexp_replace(coalesce(case when p_basis = 'first' then w.first_landing_url else w.last_landing_url end, w.inquiry_page_url, ''), '^https?://[^/]+', '')) page_label,
           'inquiries' m, 1::bigint v, w.contact_id
    from web_inquiries w where not w.is_test and w.received_at >= t0 and w.received_at < t1
    union all
    select null, null, null, 'appointments', 1, a.contact_id from appointments a where a.created_at >= t0 and a.created_at < t1 and a.status <> 'canceled'
    union all
    select null, null, null, 'meetingsScheduled', 1, a.contact_id from appointments a where a.scheduled_at >= t0 and a.scheduled_at < t1 and a.status <> 'canceled'
    union all
    select null, null, null, 'meetingsDone', 1, a.contact_id from appointments a where a.scheduled_at >= t0 and a.scheduled_at < t1 and a.status = 'done'
    union all
    select null, null, null, 'jobIntroductions', 1, cd.contact_id from applications ap join candidates cd on cd.id = ap.candidate_id
    where ap.created_at >= t0 and ap.created_at < t1
    union all
    select null, null, null, 'screenings', 1, cd.contact_id from (
        select distinct h.application_id from application_status_history h
        where h.to_status in ('document_screening', 'first_interview', 'final_interview') and h.changed_at >= t0 and h.changed_at < t1) s
      join applications ap on ap.id = s.application_id join candidates cd on cd.id = ap.candidate_id
    union all
    select null, null, null, 'offers', 1, cd.contact_id from (
        select distinct h.application_id from application_status_history h where h.to_status = 'offer' and h.changed_at >= t0 and h.changed_at < t1) s
      join applications ap on ap.id = s.application_id join candidates cd on cd.id = ap.candidate_id
    union all
    select null, null, null, 'joined', 1, cd.contact_id from placements pl join applications ap on ap.id = pl.application_id join candidates cd on cd.id = ap.candidate_id
    where pl.join_date between p_from and p_to
    union all
    select null, null, null, 'placements', 1, cd.contact_id from placements pl join applications ap on ap.id = pl.application_id join candidates cd on cd.id = ap.candidate_id
    where pl.offer_accepted_at >= t0 and pl.offer_accepted_at < t1
    union all
    select null, null, null, 'revenue', rv.amount::bigint, cd.contact_id from revenues rv join placements pl on pl.id = rv.placement_id
      join applications ap on ap.id = pl.application_id join candidates cd on cd.id = ap.candidate_id
    where rv.confirmed_at >= t0 and rv.confirmed_at < t1 and rv.status <> 'refunded'
  ),
  attributed as (
    select coalesce(ev.ch, wi.ch, case when c.primary_source = 'kintone' then 'housing_list' else 'unknown' end) ch,
           coalesce(ev.page_key, wi.page_key) page_key, coalesce(ev.page_label, wi.page_label) page_label, ev.m, ev.v
    from ev left join wi on wi.contact_id = ev.contact_id left join contacts c on c.id = ev.contact_id
  ),
  agg as (
    select case when p_group = 'channel' then ch else coalesce(page_key, '') end k,
           max(ch) any_ch, max(page_label) label,
           sum(v) filter (where m = 'inquiries') inquiries,
           sum(v) filter (where m = 'appointments') appointments,
           sum(v) filter (where m = 'meetingsScheduled') meetings_scheduled,
           sum(v) filter (where m = 'meetingsDone') meetings_done,
           sum(v) filter (where m = 'jobIntroductions') job_introductions,
           sum(v) filter (where m = 'screenings') screenings,
           sum(v) filter (where m = 'offers') offers,
           sum(v) filter (where m = 'joined') joined,
           sum(v) filter (where m = 'placements') placements,
           sum(v) filter (where m = 'revenue') revenue
    from attributed
    where p_group = 'channel' or page_key is not null
    group by 1
  ),
  costs as (select channel_code, sum(amount)::bigint amount, count(*) months from inquiry_channel_costs where month between m0 and m1 group by 1)
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'basis', p_basis, 'group', p_group,
    'monthsInRange', (extract(year from age(date_trunc('month', p_to), date_trunc('month', p_from))) * 12 + extract(month from age(date_trunc('month', p_to), date_trunc('month', p_from))) + 1)::int,
    'rows', case when p_group = 'channel' then (
      select coalesce(jsonb_agg(jsonb_build_object(
        'channel', ic.code, 'label', ic.label, 'category', ic.category, 'active', ic.active,
        'inquiries', coalesce(a.inquiries, 0), 'appointments', coalesce(a.appointments, 0),
        'meetingsScheduled', coalesce(a.meetings_scheduled, 0), 'meetingsDone', coalesce(a.meetings_done, 0),
        'jobIntroductions', coalesce(a.job_introductions, 0), 'screenings', coalesce(a.screenings, 0),
        'offers', coalesce(a.offers, 0), 'joined', coalesce(a.joined, 0), 'placements', coalesce(a.placements, 0),
        'revenue', coalesce(a.revenue, 0),
        'cost', co.amount, 'costMonths', coalesce(co.months, 0)
      ) order by ic.sort_order, ic.code), '[]')
      from inquiry_channels ic left join agg a on a.k = ic.code left join costs co on co.channel_code = ic.code
      where ic.active or a.k is not null)
    else (
      select coalesce(jsonb_agg(jsonb_build_object(
        'page', a.k, 'label', a.label, 'channel', a.any_ch,
        'inquiries', coalesce(a.inquiries, 0), 'appointments', coalesce(a.appointments, 0),
        'meetingsScheduled', coalesce(a.meetings_scheduled, 0), 'meetingsDone', coalesce(a.meetings_done, 0),
        'jobIntroductions', coalesce(a.job_introductions, 0), 'screenings', coalesce(a.screenings, 0),
        'offers', coalesce(a.offers, 0), 'joined', coalesce(a.joined, 0), 'placements', coalesce(a.placements, 0),
        'revenue', coalesce(a.revenue, 0)
      ) order by coalesce(a.inquiries, 0) desc, a.k), '[]') from (select * from agg where k <> '' order by coalesce(inquiries, 0) desc limit 200) a)
    end) into res;
  return res;
end $$;

-- =====================================================================
-- 権限
-- =====================================================================
revoke all on function inquiry_url_host(text), inquiry_classify_touch(jsonb, text, text[]), inquiry_api_key_lookup(text),
  web_inquiry_process(uuid), web_inquiry_receive(text, text, jsonb, text), web_inquiry_reject(text, text, jsonb, text, jsonb),
  inquiry_api_key_create(text, text, text, text), inquiry_api_key_revoke(uuid), web_inquiry_retry(uuid), web_inquiry_inbox_discard(uuid),
  web_inquiry_routing_set(uuid[], int), inquiry_channel_upsert(text, text, text, text[], text[], int, boolean),
  inquiry_channel_cost_set(text, text, int, text), web_inquiry_update(uuid, text, text),
  web_inquiry_list(text, text, boolean, timestamptz, uuid, int), web_inquiry_open_summary(), inquiry_channel_kpi(date, date, text, text)
  from public, anon;
grant execute on function web_inquiry_receive(text, text, jsonb, text), web_inquiry_reject(text, text, jsonb, text, jsonb) to anon, authenticated;
grant execute on function inquiry_url_host(text), inquiry_classify_touch(jsonb, text, text[]),
  inquiry_api_key_create(text, text, text, text), inquiry_api_key_revoke(uuid), web_inquiry_retry(uuid), web_inquiry_inbox_discard(uuid),
  web_inquiry_routing_set(uuid[], int), inquiry_channel_upsert(text, text, text, text[], text[], int, boolean),
  inquiry_channel_cost_set(text, text, int, text), web_inquiry_update(uuid, text, text),
  web_inquiry_list(text, text, boolean, timestamptz, uuid, int), web_inquiry_open_summary(), inquiry_channel_kpi(date, date, text, text)
  to authenticated;
