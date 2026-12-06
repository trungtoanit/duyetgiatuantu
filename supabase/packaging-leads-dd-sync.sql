-- ⚠️ KHÔNG CÒN DÙNG: lead Đại Dương thật nằm ở project daiduong-crm (bảng carton_leads) → dùng supabase/carton-leads-dd-read.sql

-- 📦 Packaging leads của ĐẠI DƯƠNG → panel bên trái CRM quanly.baobidaiduong.com (Trợ lý ERP).
-- Chạy trong Supabase → SQL Editor → Run. Chạy lại bao nhiêu lần cũng được.
-- Bảng riêng: public.packaging_leads_dd (cùng cột với packaging_leads, khoá lead_no). Chưa có thì tạo theo mẫu packaging_leads.
-- Trigger chép mỗi dòng sang dg_items (tenant 'tuantu', ns 'dd.packagingLeads'); extension tự kéo về máy, panel trên Đại Dương đọc từ đó.
-- Tuấn Tú vẫn đọc packaging_leads như cũ. Không mở quyền đọc bảng cho anon.
-- Bảng của anh/chị tên khác → thay mọi chữ packaging_leads_dd bên dưới bằng tên đó.

-- Kiểm tra đúng project: phải là project mà extension đang đồng bộ (có bảng dg_items và packaging_leads của Tuấn Tú)
do $$
begin
  if to_regclass('public.dg_items') is null or to_regclass('public.packaging_leads') is null then
    raise exception 'SAI PROJECT: project này không có bảng dg_items / packaging_leads. Đổi sang project Supabase mà extension đang dùng (project có bảng packaging_leads của Tuấn Tú) rồi chạy lại.';
  end if;
end $$;

create table if not exists public.packaging_leads_dd (like public.packaging_leads including all);

create or replace function public.dg_leads_dd_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.lead_no is distinct from new.lead_no) then
    insert into public.dg_items (tenant, ns, id, data)
    values ('tuantu', 'dd.packagingLeads', old.lead_no::text, jsonb_build_object('_deleted', true))
    on conflict (tenant, ns, id) do update set data = excluded.data;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into public.dg_items (tenant, ns, id, data)
    values ('tuantu', 'dd.packagingLeads', new.lead_no::text, to_jsonb(new))
    on conflict (tenant, ns, id) do update set data = excluded.data;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.dg_leads_dd_mirror() from public, anon, authenticated;

drop trigger if exists dg_leads_dd_mirror on public.packaging_leads_dd;
create trigger dg_leads_dd_mirror after insert or update or delete on public.packaging_leads_dd
  for each row execute function public.dg_leads_dd_mirror();

-- Chép toàn bộ dữ liệu hiện có
insert into public.dg_items (tenant, ns, id, data)
select 'tuantu', 'dd.packagingLeads', l.lead_no::text, to_jsonb(l) from public.packaging_leads_dd l
on conflict (tenant, ns, id) do update set data = excluded.data;

select count(*) as "SO_LEAD_DAI_DUONG_DA_CHEP" from public.dg_items where ns = 'dd.packagingLeads';
