-- 📋 Trang web Danh sách công ty: cho tài khoản web ĐỌC thêm loại docCompanies
-- (danh sách công ty extension đọc từ tài liệu Scribd, vd. "Beverage" → tab 🥤 Beverage trên web).
-- Chạy 1 lần ở SQL Editor của project Supabase chính (nơi có bảng public.dg_items + dg_web_users).
-- Chỉ đổi policy ĐỌC dg_web_read; quyền ghi giữ nguyên (web chỉ sửa được mapsPlaces).
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'dg_items' and column_name = 'tenant') then
    execute 'drop policy if exists dg_web_read on public.dg_items';
    execute $p$create policy dg_web_read on public.dg_items for select to authenticated
      using (ns in ('mapsPlaces', 'customersAll', 'docCompanies') and public.dg_web_role() is not null and tenant = public.dg_web_tenant())$p$;
  else
    execute 'drop policy if exists dg_web_read on public.dg_items';
    execute $p$create policy dg_web_read on public.dg_items for select to authenticated
      using (ns in ('mapsPlaces', 'customersAll', 'docCompanies') and public.dg_web_role() is not null)$p$;
  end if;
end $$;
