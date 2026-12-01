-- =====================================================================
-- P2-DM-06 DM の専用ページを開いた人・予約した人を、配信ごとに決めた架電担当へ自動で割り当てる（2026-12-01 社長指示）
--  流れ：リストから選んで配信 → 専用ページを開いた（または予約・返信した）人 → 架電担当の架電センターに並ぶ。
--  * 配信ごとに「架電担当」（架電できる人）を 1 人決める。未設定なら今までどおり何もしない。
--  * 開いた・予約した・電話希望/返信した時点で、その顧客を担当に割り当てる（すでに他の人の担当なら担当に付け替える）。
--    予約した人は予約時刻（next_call_at）から架電センターに出る（P2-DM-03 のまま）。
--  * 担当を後から設定・変更したときは、その配信で既に開いた人などもまとめて割り当てる。
-- =====================================================================

alter table dm_campaigns add column caller_id uuid references users(id);

-- 架電担当になれる人（有効なユーザーで、架電担当またはチームリーダーの役割を持つ）
create or replace function dm_is_caller(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from users u join user_roles r on r.user_id = u.id
                where u.id = p_user and u.status = 'active' and r.role in ('caller', 'team_leader'))
$$;
revoke execute on function dm_is_caller(uuid) from public, anon;

-- 1 人の宛先を配信の架電担当に割り当てる
create or replace function dm_route_to_caller(p_recipient uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rec record; cur uuid;
begin
  select r.contact_id, c.caller_id into rec
  from dm_recipients r join dm_campaigns c on c.id = r.campaign_id
  where r.id = p_recipient;
  if rec.caller_id is null or rec.contact_id is null or not dm_is_caller(rec.caller_id) then return; end if;
  if not exists(select 1 from contacts where id = rec.contact_id and deleted_at is null) then return; end if;
  select user_id into cur from assignments where contact_id = rec.contact_id and released_at is null for update;
  if cur = rec.caller_id then return; end if;
  if cur is not null then
    update assignments set released_at = now(), reason = 'dm_reassign'
    where contact_id = rec.contact_id and released_at is null;
  end if;
  insert into assignments(contact_id, user_id, assigned_by, reason)
  values (rec.contact_id, rec.caller_id, null, 'dm_response');
end $$;
revoke execute on function dm_route_to_caller(uuid) from public, anon, authenticated;

-- 開いた・予約/電話希望/返信になったときに割り当てる
create or replace function dm_recipients_route_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.opened_at is not null and old.opened_at is null)
     or (new.response in ('call_wanted', 'replied') and new.response is distinct from old.response) then
    perform dm_route_to_caller(new.id);
  end if;
  return new;
end $$;
create trigger dm_recipients_route after update of opened_at, response on dm_recipients
  for each row execute function dm_recipients_route_trg();

-- 架電担当を設定・変更する（管理者・PM）。既に開いた人などもまとめて割り当て、割り当てた人数を返す
create or replace function dm_campaign_set_caller(p_campaign uuid, p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare n int := 0; rid uuid;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_user is not null and not dm_is_caller(p_user) then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_campaigns set caller_id = p_user where id = p_campaign;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if p_user is not null then
    for rid in
      select id from dm_recipients
      where campaign_id = p_campaign and (opened_at is not null or response in ('call_wanted', 'replied'))
    loop
      perform dm_route_to_caller(rid);
      n := n + 1;
    end loop;
  end if;
  perform write_audit('dm.set_caller', 'dm_campaigns', p_campaign::text, jsonb_build_object('caller', p_user));
  return n;
end $$;
revoke execute on function dm_campaign_set_caller(uuid, uuid) from public, anon;

-- 架電担当の候補（DM 画面の選択肢）
create or replace function dm_callers() returns table(id uuid, name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return query select u.id, u.name from users u
    where u.status = 'active' and exists(select 1 from user_roles r where r.user_id = u.id and r.role in ('caller', 'team_leader'))
    order by u.name;
end $$;
revoke execute on function dm_callers() from public, anon;
