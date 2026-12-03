#!/bin/bash
# P2-DM-14 同じ DM 配信を 8 つの処理で同時に送っても、同じ人に 2 回送らないことを確かめる（ローカル DB 専用・架空データ）。
#   前提：pnpm db:reset 済み。終わったらテスト用の配信を削除する。
#   使い方：bash scripts/dm-concurrency-check.sh
set -u
cd "$(mktemp -d)"
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
AID=$(psql $DB -Atc "select id from auth.users where email='admin@example.test'")
LOGIN="select set_config('request.jwt.claims', json_build_object('sub','$AID','role','authenticated','aal','aal2')::text, true); set local role authenticated;"
CID=$(psql $DB -Atq -c "begin; $LOGIN select dm_settings_update('{\"sender_name\":\"テスト社\",\"sender_email\":\"dm@example.test\",\"sender_address\":\"東京都千代田区1-1\",\"sender_contact\":\"03-0000-0000\",\"daily_limit\":5000,\"resend_interval_days\":30}'::jsonb); select dm_campaign_create('同時実行テスト','{姓}様','{姓}様 本文','{\"op\":\"and\",\"rules\":[{\"field\":\"area_pref\",\"operator\":\"in\",\"value\":[\"東京都\"]},{\"field\":\"age\",\"operator\":\"gte\",\"value\":\"30\"},{\"field\":\"age\",\"operator\":\"lte\",\"value\":\"39\"}]}'::jsonb, 30000, 'email'); commit;" | grep -E '^[0-9a-f-]{36}$')
echo "campaign $CID target $(psql $DB -Atc "select target_count from dm_campaigns where id='$CID'")"
worker() {
  for i in $(seq 1 400); do
    IDS=$(psql $DB -Atq -c "begin; $LOGIN select coalesce(jsonb_agg(e->'id'),'[]') from jsonb_array_elements(dm_claim_batch('$CID', 25)->'items') e; commit;" | grep -E '^\[')
    [ "$IDS" = "[]" ] && break
    psql $DB -Atq -c "begin; $LOGIN select dm_record_results((select jsonb_agg(jsonb_build_object('id', x, 'ok', true, 'provider', 'mock')) from jsonb_array_elements_text('$IDS'::jsonb) x)); commit;" >/dev/null
    echo "$IDS" | python3 -c "import json,sys; print('\n'.join(json.load(sys.stdin)))" >> claims_$1.txt
  done
}
rm -f claims_*.txt
for w in 1 2 3 4 5 6 7 8; do worker $w & done; wait
echo "claimed total: $(cat claims_*.txt | wc -l)  unique: $(cat claims_*.txt | sort -u | wc -l)"
psql $DB -Atc "select status, count(*) from dm_recipients where campaign_id='$CID' group by 1; select 'campaign status', status from dm_campaigns where id='$CID'; select 'dup contacts', count(*) from (select contact_id from dm_recipients where campaign_id='$CID' and status='sent' group by 1 having count(*)>1) d; select 'max attempts', max(attempt_count) from dm_recipients where campaign_id='$CID';"
psql $DB -Atc "delete from dm_campaigns where id='$CID'" >/dev/null
