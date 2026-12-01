-- P2-DM-09 DM 配信画面の「対象者数」が、全国（47 都道府県）を選ぶと本番で時間切れになる（2026-12-01）。
-- 携帯番号の有無を、携帯番号だけの小さい部分索引（顧客 ID のみ）で数えるようにして、電話番号の表本体を読まずに済ませる。
-- 配信の作成（dm_eligible_sql の exists）もこの索引を使える。結果の数は同じ。

create index if not exists contact_phones_dm_mobile_idx on contact_phones(contact_id)
  where is_valid and phone_e164 ~ '^\+81[789]0[0-9]{8}$';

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
    -- 携帯番号のある顧客は小さい部分索引だけで数え（表本体を読まない）、
    -- 「携帯番号がすべて配信停止」の顧客は配信停止の表（少数）から求める
    dest_cte := $c$, dm_dest as (
        select distinct p.contact_id from contact_phones p
        where p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'),
      dm_all_out as (
        select p.contact_id from dm_optouts o join contact_phones p on p.phone_hash = o.phone_hash
        where p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
        group by p.contact_id
        having count(distinct p.id) = (select count(*) from contact_phones q
          where q.contact_id = p.contact_id and q.is_valid and q.phone_e164 ~ '^\+81[789]0[0-9]{8}$'))$c$;
    dest_join := 'left join dm_dest d on d.contact_id = c.id left join dm_all_out x on x.contact_id = c.id';
    has_dest := '(d.contact_id is not null)';
    dest_ok := '(d.contact_id is not null and x.contact_id is null)';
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
