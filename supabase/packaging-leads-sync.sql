-- 📦 Đưa bảng packaging_leads lên panel bên trái CRM (Trợ lý ERP).
-- Chạy trong Supabase → SQL Editor → Run. Chạy lại bao nhiêu lần cũng được.
-- Trigger chép mỗi dòng packaging_leads (khoá lead_no) sang dg_items (tenant 'tuantu', ns 'packagingLeads');
-- extension đã đồng bộ dg_items bằng mật khẩu nhóm → tự kéo về máy, panel đọc từ đó. Không mở quyền đọc packaging_leads cho anon.

create or replace function public.dg_leads_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.lead_no is distinct from new.lead_no) then
    insert into public.dg_items (tenant, ns, id, data)
    values ('tuantu', 'packagingLeads', old.lead_no::text, jsonb_build_object('_deleted', true))
    on conflict (tenant, ns, id) do update set data = excluded.data;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into public.dg_items (tenant, ns, id, data)
    values ('tuantu', 'packagingLeads', new.lead_no::text, to_jsonb(new))
    on conflict (tenant, ns, id) do update set data = excluded.data;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.dg_leads_mirror() from public, anon, authenticated;

drop trigger if exists dg_leads_mirror on public.packaging_leads;
create trigger dg_leads_mirror after insert or update or delete on public.packaging_leads
  for each row execute function public.dg_leads_mirror();

-- Chép toàn bộ dữ liệu hiện có
insert into public.dg_items (tenant, ns, id, data)
select 'tuantu', 'packagingLeads', l.lead_no::text, to_jsonb(l) from public.packaging_leads l
on conflict (tenant, ns, id) do update set data = excluded.data;

select count(*) as "SO_LEAD_DA_CHEP" from public.dg_items where ns = 'packagingLeads';
