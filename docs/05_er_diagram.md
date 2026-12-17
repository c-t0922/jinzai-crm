# 05. データベースER図・テーブル定義

指示書17の23テーブルを基本に、設計上必要な補助テーブル（★）を追加。全テーブル共通列：
`id uuid PK default gen_random_uuid()`, `created_at timestamptz`, `updated_at timestamptz`, `created_by uuid`（必要なもの）。

## 1. ER図

```mermaid
erDiagram
  teams ||--o{ team_members : has
  users ||--o{ team_members : belongs
  users ||--o{ user_roles : has

  contacts ||--o{ contact_sources : "取得元"
  contacts ||--o{ consents : "利用許諾履歴"
  contacts ||--o{ contact_phones : "電話番号"
  contacts ||--o{ duplicate_candidates : "重複候補"
  suppression_list }o--o| contacts : "架電禁止"

  call_lists ||--o{ call_list_members : includes
  contacts ||--o{ call_list_members : member
  contacts ||--o{ assignments : "担当"
  users ||--o{ assignments : owner
  call_lists ||--o{ assignments : via
  contacts ||--o| contact_locks : "架電ロック"

  contacts ||--o{ call_logs : calls
  users ||--o{ call_logs : caller
  call_lists ||--o{ call_logs : from
  scripts ||--o{ call_logs : used
  call_logs ||--o| call_recordings : has
  call_logs ||--o| call_results : result

  contacts ||--o{ appointments : has
  call_logs ||--o| appointments : origin
  appointments ||--o| handoffs : "引き継ぎ"
  contacts ||--o{ tasks : has
  users ||--o{ tasks : assignee

  contacts ||--o| candidates : becomes
  candidates ||--o{ interviews : "キャリア面談"
  companies ||--o{ jobs : posts
  candidates ||--o{ applications : applies
  jobs ||--o{ applications : for
  applications ||--o{ application_status_history : history
  applications ||--o| placements : results
  placements ||--o{ revenues : generates

  users ||--o{ goals : target
  teams ||--o{ goals : target
  sync_jobs ||--o{ sync_errors : has
  users ||--o{ audit_logs : actor
  users ||--o{ export_logs : actor

  contacts ||--o{ web_inquiries : "Web問い合わせ"
  inquiry_channels ||--o{ web_inquiries : "初回・最終流入"
  inquiry_channels ||--o{ inquiry_channel_costs : "月の費用"
  inquiry_api_keys ||--o{ web_inquiry_inbox : "受信"
  web_inquiry_inbox ||--o| web_inquiries : "取り込み"
```

## 2. テーブル定義（主要列）

### 組織・ユーザー
| テーブル | 主要列 | 制約・インデックス |
|---|---|---|
| users | auth_user_id(FK auth.users), name, email, status(active/suspended), last_login_at | UNIQUE(auth_user_id), UNIQUE(email) |
| user_roles★ | user_id, role(enum: admin/pm/team_leader/caller/career_advisor/executive) | UNIQUE(user_id, role) |
| teams | name, base_location(拠点), parent_team_id | 拠点・階層に対応 |
| team_members★ | team_id, user_id, is_leader | UNIQUE(team_id, user_id) |

### 顧客
| テーブル | 主要列 | 制約・インデックス |
|---|---|---|
| contacts | last_name, first_name, kana, email_normalized, area_pref, area_city, first_inquiry_at, primary_source, consent_status(enum), callable(bool 生成/更新トリガー), job_change_intent, tags text[], owner_user_id, last_called_at, call_count, last_call_result, next_call_at, data_quality_flags, deleted_at | GIN(kana gin_trgm_ops), (email_normalized), (consent_status, callable, next_call_at), (owner_user_id, next_call_at), (first_inquiry_at), (primary_source) |
| contact_phones★ | contact_id, phone_e164, phone_hash, type(mobile/home), is_valid, is_primary | INDEX(phone_e164), INDEX(phone_hash) |
| contact_sources | contact_id, source_system(kintone/lp/manual), source_app_id, source_record_id, source_updated_at, raw_snapshot jsonb(許可項目のみ), utm jsonb, lp_id, ad_media | **UNIQUE(source_system, source_app_id, source_record_id)** ← 同期の冪等キー |
| consents | contact_id, purpose(jinzai_sales等), status(granted/denied/withdrawn/unknown), basis(同意取得手段), terms_version, obtained_at, recorded_by, evidence_ref | INDEX(contact_id, obtained_at desc)。履歴は追記のみ |
| suppression_list | phone_hash, email_hash, contact_id(null可), reason(refusal/complaint/legal/request), registered_by, registered_at, expires_at(null=無期限) | UNIQUE(phone_hash) WHERE active。発信前チェックで参照 |
| duplicate_candidates★ | contact_id_a, contact_id_b, match_keys(phone/email/name), score, status(pending/merged/not_duplicate), reviewed_by | UNIQUE(least(a,b), greatest(a,b)) |

### 架電
| テーブル | 主要列 | 制約・インデックス |
|---|---|---|
| call_lists | name, type(static/dynamic), filter_definition jsonb(AND/OR木), team_id, priority, status(active/paused/archived), refreshed_at | |
| call_list_members | call_list_id, contact_id, added_at, removed_at, priority_score | UNIQUE(call_list_id, contact_id) |
| assignments | contact_id, user_id, call_list_id, assigned_at, released_at, reason | 部分UNIQUE(contact_id) WHERE released_at IS NULL（現担当は1人） |
| contact_locks★ | contact_id PK, user_id, acquired_at, expires_at | 同時架電防止。PKで一意 |
| call_logs | contact_id, user_id, call_list_id, script_id, direction(out/in), provider(mock/twilio), provider_call_id, phone_e164, status(initiating/ringing/in_progress/completed/failed/no_answer/busy), started_at, answered_at, ended_at, duration_sec, is_demo, idempotency_key | **月次パーティション(started_at)**, UNIQUE(idempotency_key, started_at), UNIQUE(provider, provider_call_id, started_at), INDEX(user_id, started_at), INDEX(contact_id, started_at) |
| call_results★ | call_log_id, contact_id, result_code(FK call_result_masters), is_connected, hearing jsonb, memo, next_action_at, saved_by, saved_at | UNIQUE(call_log_id) ←結果の二重登録防止 |
| call_result_masters★ | code, label, category, is_connected, required_fields jsonb, auto_action jsonb, sort_order, shortcut_key, active | 架電ルール設定で編集 |
| call_recordings | call_log_id, storage_path, duration_sec, consent_announced(bool), retention_until, transcript_status | UNIQUE(call_log_id) |
| call_drafts★ | user_id, contact_id, payload jsonb, updated_at | 入力途中の自動保存 |

### アポイント・タスク
| テーブル | 主要列 | 制約・インデックス |
|---|---|---|
| appointments | contact_id, origin_call_log_id, booked_by, advisor_user_id, scheduled_at, method(online/phone/visit), meeting_url, status(scheduled/rescheduled/canceled/done/no_show), done_at | INDEX(advisor_user_id, scheduled_at), INDEX(scheduled_at) |
| handoffs★ | appointment_id, snapshot jsonb(顧客要約・ヒアリング), from_user_id, to_user_id, acknowledged_at | |
| tasks | contact_id, assignee_id, type, title, due_at, status, related_type/id | INDEX(assignee_id, status, due_at) |

### 人材事業（Phase 3。テーブルは Phase 1 で作成）
| テーブル | 主要列 |
|---|---|
| candidates | contact_id(UNIQUE), intent_confirmed_at, confirmed_by, desired_job, desired_timing, current_status, advisor_user_id |
| interviews★ | candidate_id, appointment_id, advisor_user_id, held_at, summary, next_step |
| companies | name, industry, contact_person, contract_terms(fee_rate, refund_policy jsonb) |
| jobs | company_id, title, location, salary_min/max, fee_rate, status |
| applications | candidate_id, job_id, status(FK application_status_masters), status_changed_at | UNIQUE(candidate_id, job_id) |
| application_status_history★ | application_id, from_status, to_status, changed_by, changed_at | 滞留・歩留まり分析 |
| placements | application_id(UNIQUE), offer_accepted_at, join_date, fee_amount, refund_deadline |
| revenues | placement_id, amount, status(forecast/confirmed/invoiced/paid/refunded), confirmed_at, due_date, paid_at |

### 設定・目標・ログ
| テーブル | 主要列 | 備考 |
|---|---|---|
| goals | scope(user/team/org), user_id, team_id, period(YYYY-MM), metric, target_value | UNIQUE(scope, user_id, team_id, period, metric) |
| scripts | title, body(markdown), version, active, list_ids | 変更時に version を上げる |
| call_rules★ | key, value jsonb | 架電時間帯、再架電間隔、最大回数、ロックTTL、優先順位 |
| integration_settings★ | service, mode(mock/live), config jsonb(秘密情報は Vault 参照のみ) | |
| sync_jobs | type(full/delta/manual), status, cursor_id, last_source_updated_at, total, processed, inserted, updated, skipped, error_count, started_at, finished_at | |
| sync_errors★ | sync_job_id, source_record_id, error_code, message, retry_count, resolved | |
| field_mappings★ | source_app_id, source_field, target_field, transform, allowed(bool) | 禁止項目は allowed=false 固定 |
| webhook_events★ | provider, event_id, received_at, processed_at | UNIQUE(provider, event_id) で重複排除 |
| audit_logs | actor_id, action, target_type, target_id, diff jsonb(個人情報はマスク), ip, user_agent, occurred_at | **月次パーティション**, INDEX(actor_id, occurred_at), INDEX(target_type, target_id) |
| dm_campaigns | name, channel(email/sms), subject, body, filter_definition jsonb, status(ready/paused/done), target_count, created_by | P2-DM-01。DM（メール）配信 |
| dm_recipients | campaign_id, contact_id, token(UNIQUE), status(queued/sending/sent/failed/skipped), sent_at, response(call_wanted/replied/not_interested/opt_out), preferred_time, reply_text, device_key(SMS の送信端末), responded_at | UNIQUE(campaign_id, contact_id)。活動履歴として contacts と分離 |
| dm_optouts | email_hash(UNIQUE), phone_hash(UNIQUE), contact_id, source | 配信停止。メールアドレスのハッシュで管理 |
| dm_optout_releases | contact_id, email_hash, phone_hash, source, opted_out_at, reason, released_by, released_at | 配信停止の解除の履歴（P2-DM-24）。解除時に dm_optouts の行を消し、元の内容と理由をここに残す |
| sms_messages | contact_id(登録のない番号は null), phone_hash, phone_tail(登録のない番号の末尾4桁のみ), direction(in/out), body, device_key, status(received/sending/sent/failed), external_id(受信は UNIQUE), idempotency_key(UNIQUE), sent_by, read_at | SMS の個別のやり取り（P2-DM-18）。RLS：管理者・PM は全件、架電担当・TL は担当の顧客のみ読める。書き込みは関数経由のみ |
| sms_templates | label, body({姓} 可・300字まで), sort_order, lp_variant(このパターンで送った人の専用ページ), created_by | SMS の定型文（P2-DM-19）。DM 配信の作成・個別のやり取りで選んで入れる。RLS：ログイン中は全員読める、追加・変更・削除は管理者・PM のみ |
| dm_recipients（P2-DM-20 追加列） | pattern_template_id(→sms_templates, 削除時 null), pattern_label・pattern_body（送った時点の写し）, lp_variant | 1 つの配信の中で A・B パターンに分けて送った記録。パターン別の反応の集計に使う |
| export_logs★ | actor_id, resource, filter jsonb, row_count, reason, exported_at | |
| login_history★ | user_id, event(login/logout/failed/mfa), ip, user_agent, occurred_at | |
| inquiry_channels★ | code(PK), label, category(existing/organic_search/generative_ai/social/referral/direct/other/unknown), match_hosts[], match_utm_sources[], sort_order, active, is_system | 集客経路マスタ（P4-07）。管理者・PM が追加。分類はドメイン・UTM の一致だけ |
| inquiry_channel_costs★ | channel_code, month(YYYY-MM), amount(円), note | PK(channel_code, month)。未入力は未計測 |
| inquiry_api_keys★ | label, environment(test/live), key_prefix, key_hash(UNIQUE, sha256), revoked_at, last_used_at | 受信用 API キー（P4-01）。画面からハッシュ列は読めない |
| web_inquiry_inbox★ | event_id(UNIQUE), api_key_id, is_test, status(accepted/processed/failed/invalid), payload jsonb, payload_hash, error_code, errors, attempts, inquiry_id | 受付箱。処理後は payload を null に。invalid は 30 日で削除 |
| web_inquiries★ | event_id(UNIQUE), contact_id, is_test, source_site, external_customer_id, form_type, submitted_at, age, current_job, employment_type, current/desired_income_band, consultation, preferred_contact_method/time, preferred_meeting_slots, 同意（privacy_agreed, contact_agreed, 版, agreed_at）, first_/last_ channel・channel_basis・touch_at・landing_url・referrer_url・utm, self_reported_channel, inquiry_page_url, article_id/title, diagnosis, status(new/in_progress/contacted/closed/invalid), assignee_user_id, first_response_at, note | Web 問い合わせ（P4-01・02）。顧客の属性は contacts、問い合わせ 1 件ごとの記録はここ。RLS：管理者・PM 全件、他は担当・閲覧可能な顧客分 |
| kpi_daily★ | date(JST), user_id, team_id, call_list_id, source, hour, calls, unique_contacts, connects, appointments, talk_sec | 集計キャッシュ。UNIQUE(全次元) |

## 3. 設計メモ
- **callable（架電可能）判定**：`consent_status='granted' AND NOT suppressed AND phone有効 AND deleted_at IS NULL`。トリガーで `contacts.callable` を更新し、発信時は関数 `can_call(contact_id)` で再確認。
- **キュー取得**：`SELECT ... FOR UPDATE SKIP LOCKED` ＋ `contact_locks` INSERT で同時割当を防止。
- **金融情報**：kintone の住宅ローン審査・借入・資産系フィールドは `field_mappings.allowed=false` で取り込まない（DB に列自体を作らない）。
- **パーティション**：`call_logs` と `audit_logs` は `pg_partman` で月次作成。古いパーティションは保管期限に従いアーカイブ。
- **100万件想定**：contacts 100万・call_logs 年間 500万件程度を想定しインデックス設計。負荷試験で確認。
