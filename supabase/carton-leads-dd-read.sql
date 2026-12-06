-- 📦 Packaging leads Đại Dương – cho extension Duyệt giá ĐỌC bảng carton_leads
-- Chạy 1 lần ở SQL Editor của project Supabase **daiduong-crm** (nơi có bảng public.carton_leads).
--
-- Làm gì:
--   • Tạo "mật khẩu nhóm" ngẫu nhiên (bảng dg_secret, anon không đọc được).
--   • Thêm 1 policy CHỈ ĐỌC (SELECT) cho vai trò anon trên carton_leads, chỉ khi request gửi đúng
--     mật khẩu qua header x-team-secret. Không sửa / xoá policy sẵn có của app daiduong-crm,
--     không cho ghi.
-- Sau khi chạy: copy cột mat_khau_nhom ở kết quả → panel 📦 Packaging leads trên quanly.baobidaiduong.com → ⚙
-- (kèm Project URL + anon key ở Project Settings → API).

do $$
begin
  if to_regclass('public.carton_leads') is null then
    raise exception 'SAI PROJECT: không có bảng public.carton_leads – mở project daiduong-crm rồi chạy lại';
  end if;
  -- an toàn: chỉ cấp quyền SELECT khi bảng đang bật RLS (nếu tắt RLS, anon sẽ đọc được toàn bộ không cần mật khẩu)
  if not (select relrowsecurity from pg_class where oid = 'public.carton_leads'::regclass) then
    raise exception 'carton_leads đang TẮT Row Level Security – bật RLS trước rồi chạy lại';
  end if;
end $$;

-- Mật khẩu nhóm: sinh ngẫu nhiên, lưu ở bảng riêng mà anon không đọc được
create table if not exists public.dg_secret (
  k int primary key default 1 check (k = 1),
  v text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.dg_secret default values on conflict do nothing;
alter table public.dg_secret enable row level security;
revoke all on public.dg_secret from anon, authenticated;

-- So header x-team-secret của request với mật khẩu nhóm (chạy với quyền chủ sở hữu)
create or replace function public.dg_team_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(current_setting('request.headers', true)::json ->> 'x-team-secret', '') = (select v from public.dg_secret where k = 1)
$$;
revoke all on function public.dg_team_ok() from public;
grant execute on function public.dg_team_ok() to anon, authenticated;

-- Chỉ đọc, chỉ khi đúng mật khẩu
grant usage on schema public to anon;
grant select on public.carton_leads to anon;
drop policy if exists dg_ext_read on public.carton_leads;
create policy dg_ext_read on public.carton_leads for select to anon
  using (public.dg_team_ok());

-- Kết quả: mật khẩu nhóm để dán vào ⚙ của panel + số lead hiện có
select v as mat_khau_nhom, (select count(*) from public.carton_leads) as so_lead
from public.dg_secret where k = 1;

-- Gỡ (nếu muốn thu hồi quyền đọc của extension):
--   drop policy if exists dg_ext_read on public.carton_leads;
--   revoke select on public.carton_leads from anon;   -- chỉ chạy nếu app daiduong-crm không cần anon đọc bảng này
