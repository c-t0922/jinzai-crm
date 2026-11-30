-- 顧客一覧：絞り込み条件に一致する件数（全件をページ送りで見るときの「全 N 件」表示用）
-- 条件の組み立ては contacts_search と同じ。security invoker のため RLS で見える顧客だけを数える。
create or replace function contacts_search_count(p jsonb) returns bigint
language plpgsql stable security invoker set search_path = public, extensions as $$
declare
  q text := nullif(trim(p->>'q'), '');
  ph text := nullif(regexp_replace(coalesce(p->>'phone',''), '\D', '', 'g'), '');
  em text := nullif(lower(trim(p->>'email')), '');
  where_sql text := 'c.deleted_at is null and ' || compile_filter(p->'filter');
  n bigint;
begin
  if q is not null then
    where_sql := where_sql || format(' and (c.full_name ilike %L or (coalesce(c.last_name_kana,'''') || coalesce(c.first_name_kana,'''')) ilike %L)',
                                     '%' || q || '%', '%' || replace(q, ' ', '') || '%');
  end if;
  if ph is not null then
    where_sql := where_sql || format(' and exists(select 1 from contact_phones p where p.contact_id = c.id and p.phone_e164 like %L)',
                                     '%' || case when left(ph,1) = '0' then substr(ph, 2) else ph end || '%');
  end if;
  if em is not null then
    where_sql := where_sql || format(' and c.email_normalized like %L', em || '%');
  end if;
  execute format('select count(*) from contacts c where %s', where_sql) into n;
  return n;
end $$;

revoke all on function contacts_search_count(jsonb) from public, anon;
grant execute on function contacts_search_count(jsonb) to authenticated;
