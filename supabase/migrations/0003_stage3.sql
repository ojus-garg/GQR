-- GQR Stage 3: menu/services, offers, featured item, image storage.
-- Apply after 0001 + 0002.
--
-- Already in 0001 (not duplicated here): member full-CRUD policies on
-- menu_categories/menu_items/featured_items/business_offers, public reads
-- limited to active businesses (offers/featured also date-windowed), offer
-- and featured ends_at > starts_at checks, one-live-featured unique index.
-- This migration adds: storage bucket + path-scoped policies, same-business
-- integrity triggers, a public read for business_settings (menu_visible),
-- and transactional featured-item RPCs.

-- ---------------------------------------------------------- storage bucket
-- Public-read bucket for logo/cover/menu/offer photos. Object path MUST be
-- {business_id}/{kind}/{file}. Writes are limited to members of that
-- business by the policies below; the folder prefix is the tenant boundary.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'business-assets', 'business-assets', true,
  2097152, -- 2 MB hard cap; client compresses to ~100 KB WebP before upload
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- First path segment as uuid, or null when malformed (never raises, so a
-- junk path simply matches no policy instead of erroring the request).
create or replace function public.storage_business_id(p_name text)
returns uuid language plpgsql stable set search_path = public as $$
begin
  return (storage.foldername(p_name))[1]::uuid;
exception when others then
  return null;
end $$;
-- Used only inside authenticated storage policies (RLS evaluates as the
-- querying role, hence the authenticated grant); never anon/public.
revoke all on function public.storage_business_id(text) from public, anon;
grant execute on function public.storage_business_id(text)
  to authenticated, service_role;

-- NO select policy on storage.objects: the bucket is public, so files are
-- served via the public URL without RLS; a select policy would additionally
-- let anon LIST/enumerate every shop's objects through the API.
drop policy if exists business_assets_public_read on storage.objects;

-- Platform admin: full access to the bucket (support/cleanup).
drop policy if exists business_assets_admin_all on storage.objects;
create policy business_assets_admin_all on storage.objects
  for all to authenticated
  using (bucket_id = 'business-assets' and public.is_platform_admin())
  with check (bucket_id = 'business-assets' and public.is_platform_admin());

drop policy if exists business_assets_member_insert on storage.objects;
create policy business_assets_member_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  );

drop policy if exists business_assets_member_update on storage.objects;
create policy business_assets_member_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  )
  with check (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  );

drop policy if exists business_assets_member_delete on storage.objects;
create policy business_assets_member_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'business-assets'
    and public.is_business_member(public.storage_business_id(name))
  );

-- ------------------------------------------- public read of menu visibility
-- business_settings had member/admin policies only; the public shop page
-- needs menu_visible for active businesses. Settings hold no secrets
-- (stamp limits/thresholds are shown to customers implicitly anyway).
drop policy if exists business_settings_public_read on public.business_settings;
create policy business_settings_public_read on public.business_settings
  for select to anon, authenticated
  using (public.is_active_business(business_id));

-- ---------------------------------------------- same-business integrity
-- FKs alone allow pointing at another tenant's rows. These triggers make
-- cross-business references impossible at the DB level, not just in app code.
create or replace function public.guard_menu_item_refs()
returns trigger language plpgsql set search_path = public as $$
declare v_category public.business_category;
begin
  if new.category_id is not null and not exists (
    select 1 from public.menu_categories
    where id = new.category_id and business_id = new.business_id
  ) then
    raise exception 'category does not belong to this business';
  end if;
  select category into v_category from public.businesses where id = new.business_id;
  if v_category = 'salon_beauty' then
    new.is_veg := null; -- veg/non-veg is food-only, enforced not just hidden
  end if;
  return new;
end $$;

drop trigger if exists menu_items_guard_refs on public.menu_items;
create trigger menu_items_guard_refs
  before insert or update on public.menu_items
  for each row execute function public.guard_menu_item_refs();

create or replace function public.guard_featured_item_refs()
returns trigger language plpgsql set search_path = public as $$
begin
  -- Only validate when the reference is set/changed. Validating on every
  -- update made a featured row un-clearable once its item was soft-deleted
  -- (clear_featured_item only sets ends_at and must always succeed).
  if tg_op = 'UPDATE'
     and new.menu_item_id is not distinct from old.menu_item_id
     and new.business_id is not distinct from old.business_id then
    return new;
  end if;
  if not exists (
    select 1 from public.menu_items
    where id = new.menu_item_id and business_id = new.business_id
      and deleted_at is null
  ) then
    raise exception 'featured item does not belong to this business';
  end if;
  return new;
end $$;

drop trigger if exists featured_items_guard_refs on public.featured_items;
create trigger featured_items_guard_refs
  before insert or update on public.featured_items
  for each row execute function public.guard_featured_item_refs();

-- ------------------------------------------------------- featured item RPCs
-- Setting a featured item ends the previous live row and inserts the new
-- one atomically (the partial unique index allows only one ends_at null).
create or replace function public.set_featured_item(
  p_business_id uuid, p_menu_item_id uuid
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_business_id is null or p_menu_item_id is null then
    raise exception 'business id and menu item id are required';
  end if;
  if public.is_business_member(p_business_id) is not true
     and public.is_platform_admin() is not true then
    raise exception 'not a member of this business';
  end if;
  if not exists (
    select 1 from public.menu_items
    where id = p_menu_item_id and business_id = p_business_id
      and deleted_at is null
  ) then
    raise exception 'item does not belong to this business';
  end if;
  update public.featured_items set ends_at = now()
   where business_id = p_business_id and ends_at is null;
  insert into public.featured_items (business_id, menu_item_id)
  values (p_business_id, p_menu_item_id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.clear_featured_item(p_business_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_business_id is null then raise exception 'business id is required'; end if;
  if public.is_business_member(p_business_id) is not true
     and public.is_platform_admin() is not true then
    raise exception 'not a member of this business';
  end if;
  update public.featured_items set ends_at = now()
   where business_id = p_business_id and ends_at is null;
end $$;

revoke execute on function public.set_featured_item(uuid, uuid) from public, anon;
revoke execute on function public.clear_featured_item(uuid) from public, anon;
grant execute on function public.set_featured_item(uuid, uuid) to authenticated;
grant execute on function public.clear_featured_item(uuid) to authenticated;

-- --------------------------------------------------------------- indexes
create index if not exists menu_items_live_idx
  on public.menu_items (business_id, category_id, sort_order)
  where deleted_at is null;
create index if not exists menu_categories_live_idx
  on public.menu_categories (business_id, sort_order)
  where deleted_at is null and is_active;
