-- P2-DM-05 DM 配信画面の「対象者数」を速くする。
-- 本番（約24万件・無料プラン）で、顧客1件ごとに電話番号・配信停止・送信履歴を調べる形だと
-- API の時間上限（8秒）を超えて「処理に失敗しました」になるため、
-- 先に電話番号・送信履歴をまとめて集計してから結合する形に変える（結果の数は同じ）。

create or replace function dm_preview(p_filter jsonb, p_channel text default 'email') returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  res jsonb;
  s jsonb := rule('dm_settings');
  interval_days int := greatest(coalesce((s->>'resend_interval_days')::int, 30), 0);
  dest_cte text;
  dest_join text;
  has_dest text;
  dest_ok text;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_channel not in ('email', 'sms') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;

  if p_channel = 'sms' then
    -- 携帯番号（070/080/090）を持つ顧客と、そのうち配信停止されていない番号があるか
    dest_cte := $c$, dm_dest as (
        select p.contact_id,
               bool_or(not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash)) as ok
        from contact_phones p
        where p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
        group by p.contact_id)$c$;
    dest_join := 'left join dm_dest d on d.contact_id = c.id';
    has_dest := '(d.contact_id is not null)';
    dest_ok := 'coalesce(d.ok, false)';
  else
    dest_cte := '';
    dest_join := '';
    has_dest := $c$coalesce(c.email_normalized like '%%_@_%%', false)$c$;
    dest_ok := $c$(coalesce(c.email_normalized like '%%_@_%%', false)
                  and not exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized)))$c$;
  end if;

  execute format($q$
    with dm_blocked as (
      select distinct r.contact_id from dm_recipients r
      where r.response is not null
         or (r.status in ('queued', 'sending', 'sent') and r.created_at > now() - make_interval(days => %s))
    ) %s
    select jsonb_build_object(
      'matched', count(*),
      'eligible', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and dm_name_ok(c.last_name)
                                     and %s and b.contact_id is null),
      'excludedConsent', count(*) filter (where c.consent_status <> 'granted'),
      'excludedSuppressed', count(*) filter (where c.consent_status = 'granted' and c.is_suppressed),
      'excludedNoEmail', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and not %s),
      'excludedNoName', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and %s and not dm_name_ok(c.last_name)))
    from contacts c
    left join dm_blocked b on b.contact_id = c.id
    %s
    where c.deleted_at is null and %s $q$,
    interval_days, dest_cte, dest_ok, has_dest, has_dest, dest_join, compile_filter(p_filter)) into res;

  return res || jsonb_build_object('excludedOther', (res->>'matched')::int - (res->>'eligible')::int
    - (res->>'excludedConsent')::int - (res->>'excludedSuppressed')::int - (res->>'excludedNoEmail')::int - (res->>'excludedNoName')::int);
end $$;
