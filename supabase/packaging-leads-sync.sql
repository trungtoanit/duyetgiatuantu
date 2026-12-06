-- 📦 Đưa bảng packaging_leads lên panel bên trái CRM (Trợ lý ERP).
-- Chạy 1 lần trong Supabase → SQL Editor → Run (sau supabase/setup.sql).
--
-- Cách làm: mỗi dòng packaging_leads được chép sang dg_items (ns = 'packagingLeads') bằng trigger.
-- Extension đã đồng bộ dg_items (có mật khẩu nhóm) → tự kéo về máy, panel đọc từ đó.
-- Không cần mở quyền đọc packaging_leads cho anon, không cần đưa key / mật khẩu nhóm vào script.
-- Giả định packaging_leads có cột khoá "id".

create or replace function public.dg_leads_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    insert into public.dg_items (ns, id, data)
    values ('packagingLeads', old.id::text, jsonb_build_object('_deleted', true))
    on conflict (ns, id) do update set data = excluded.data;
    return old;
  end if;
  insert into public.dg_items (ns, id, data)
  values ('packagingLeads', new.id::text, to_jsonb(new))
  on conflict (ns, id) do update set data = excluded.data;
  return new;
end $$;
revoke all on function public.dg_leads_mirror() from public, anon, authenticated;

drop trigger if exists dg_leads_mirror on public.packaging_leads;
create trigger dg_leads_mirror after insert or update or delete on public.packaging_leads
  for each row execute function public.dg_leads_mirror();

-- Chép toàn bộ dữ liệu hiện có (chạy lại bất cứ lúc nào để đồng bộ lại)
insert into public.dg_items (ns, id, data)
select 'packagingLeads', l.id::text, to_jsonb(l) from public.packaging_leads l
on conflict (ns, id) do update set data = excluded.data;

select count(*) as "SO_LEAD_DA_CHEP" from public.dg_items where ns = 'packagingLeads';
