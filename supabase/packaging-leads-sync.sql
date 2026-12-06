-- 📦 Đưa bảng packaging_leads lên panel bên trái CRM (Trợ lý ERP).
-- Chạy trong Supabase → SQL Editor → Run (sau supabase/setup.sql). Chạy lại bao nhiêu lần cũng được.
--
-- Cách làm: mỗi dòng packaging_leads được chép sang dg_items (ns = 'packagingLeads') bằng trigger.
-- Extension đã đồng bộ dg_items (có mật khẩu nhóm) → tự kéo về máy, panel đọc từ đó.
-- Không cần mở quyền đọc packaging_leads cho anon, không cần đưa key / mật khẩu nhóm vào script.
-- Khoá mỗi dòng: tự lấy theo khoá chính (primary key) của bảng; bảng không có khoá chính → dùng mã băm cả dòng.

create or replace function public.dg_leads_key(r jsonb) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select string_agg(r ->> a.attname, '|' order by a.attnum)
       from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = 'public.packaging_leads'::regclass and i.indisprimary),
    md5(r::text)
  )
$$;
revoke all on function public.dg_leads_key(jsonb) from public, anon, authenticated;

create or replace function public.dg_leads_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ko text;
  kn text;
begin
  if tg_op in ('DELETE', 'UPDATE') then
    ko := public.dg_leads_key(to_jsonb(old));
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    kn := public.dg_leads_key(to_jsonb(new));
  end if;
  -- xoá, hoặc sửa làm đổi khoá → đánh dấu dòng cũ đã xoá
  if ko is not null and ko is distinct from kn then
    insert into public.dg_items (ns, id, data)
    values ('packagingLeads', ko, jsonb_build_object('_deleted', true))
    on conflict (ns, id) do update set data = excluded.data;
  end if;
  if kn is not null then
    insert into public.dg_items (ns, id, data)
    values ('packagingLeads', kn, to_jsonb(new))
    on conflict (ns, id) do update set data = excluded.data;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.dg_leads_mirror() from public, anon, authenticated;

drop trigger if exists dg_leads_mirror on public.packaging_leads;
create trigger dg_leads_mirror after insert or update or delete on public.packaging_leads
  for each row execute function public.dg_leads_mirror();

-- Chép toàn bộ dữ liệu hiện có
insert into public.dg_items (ns, id, data)
select distinct on (k) 'packagingLeads', k, j
from (select public.dg_leads_key(to_jsonb(l)) as k, to_jsonb(l) as j from public.packaging_leads l) s
on conflict (ns, id) do update set data = excluded.data;

select count(*) as "SO_LEAD_DA_CHEP" from public.dg_items where ns = 'packagingLeads' and not (data ? '_deleted');
