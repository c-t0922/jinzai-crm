-- =====================================================================
-- P2-DM-21 SMS に入る専用ページの URL を短くする（2026-12-04 社長指示「URLを短くしたい」）
--  * 専用ページの鍵（/r/ のあとの文字）を 24 文字 → 10 文字（英数字のみ・約 60 ビット。推測は事実上できない）にする。
--    英数字だけにして、SMS アプリがリンクの末尾を切ってしまう記号（- _）を使わない。
--  * 既に送った長いリンク（24 文字）はそのまま使える（受け付ける長さを 10〜40 文字に広げるだけ）。
--  * まだ一度も送っていない人（未送信・取り出し 0 回）のリンクは短いものに作り直す（外に出ていないので影響なし）。
-- =====================================================================
create or replace function dm_short_token() returns text
language plpgsql volatile set search_path = public, extensions as $$
declare t text;
begin
  loop
    t := left(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', ''), 10);
    exit when char_length(t) = 10
      and not exists(select 1 from dm_recipients where token = t)
      and not exists(select 1 from dm_test_links where token = t);
  end loop;
  return t;
end $$;
revoke execute on function dm_short_token() from public, anon, authenticated;

-- 鍵を作る式・受け付ける長さを、使っている関数すべてで置き換える（関数の中身はそのまま）
do $$
declare f record; def text;
begin
  for f in select p.oid from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and (p.prosrc like '%{20,40}%' or p.prosrc like '%gen_random_bytes(18), ''base64''), ''+/'', ''-_'')%')
  loop
    def := pg_get_functiondef(f.oid);
    def := replace(def, 'translate(encode(extensions.gen_random_bytes(18), ''base64''), ''+/'', ''-_'')', 'dm_short_token()');
    def := replace(def, '{20,40}', '{10,40}');
    execute def;
  end loop;
end $$;

-- まだ一度も送っていない人のリンクを短くする
update dm_recipients set token = dm_short_token()
where status = 'queued' and attempt_count = 0 and sent_at is null and char_length(token) > 10;

notify pgrst, 'reload schema';
