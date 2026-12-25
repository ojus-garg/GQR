"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ownImageUrl } from "@/lib/image-url";
import { requireMember } from "@/lib/owner";
import { istDayEnd, istDayStart, menuCategorySchema, menuItemSchema, offerSchema } from "@/lib/validation";

/**
 * All catalogue writes. Every action re-verifies membership server-side
 * (requireMember) and RLS re-checks in Postgres; a crafted business_id
 * for someone else's shop fails both layers.
 */

function back(businessId: string, msg: { error?: string; notice?: string }): never {
  const q = new URLSearchParams({ b: businessId, ...msg });
  redirect(`/owner/menu?${q}`);
}

function obj(formData: FormData) {
  return Object.fromEntries(formData.entries());
}

/** Next sort_order at the end of a list. */
async function nextSort(
  supabase: Awaited<ReturnType<typeof requireMember>>["supabase"],
  table: "menu_categories" | "menu_items",
  businessId: string,
) {
  const { data } = await supabase
    .from(table)
    .select("sort_order")
    .eq("business_id", businessId)
    .is("deleted_at", null)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.sort_order ?? -1) + 1;
}

/** Swap sort_order with the neighbour in the given direction. */
async function move(
  table: "menu_categories" | "menu_items",
  businessId: string,
  id: string,
  direction: "up" | "down",
) {
  const { supabase } = await requireMember(businessId);
  const { data: rows } = await supabase
    .from(table)
    .select("id, sort_order")
    .eq("business_id", businessId)
    .is("deleted_at", null)
    .order("sort_order")
    .order("created_at");
  const list = rows ?? [];
  const i = list.findIndex((r) => r.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) back(businessId, {});
  // Renumber sequentially so equal sort_orders can never block a move.
  const reordered = [...list];
  [reordered[i], reordered[j]] = [reordered[j], reordered[i]];
  for (let k = 0; k < reordered.length; k++) {
    if (reordered[k].sort_order !== k) {
      const { data: moved, error } = await supabase
        .from(table)
        .update({ sort_order: k })
        .eq("id", reordered[k].id)
        .eq("business_id", businessId)
        .select("id");
      if (error) back(businessId, { error: error.message });
      if (!moved?.length) back(businessId, { error: "That entry no longer exists." });
    }
  }
  revalidatePath("/owner/menu");
  back(businessId, {});
}

// ------------------------------------------------------------- categories
export async function createCategory(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const parsed = menuCategorySchema.safeParse(obj(formData));
  if (!parsed.success) back(businessId, { error: parsed.error.issues[0].message });
  const { error } = await supabase.from("menu_categories").insert({
    business_id: businessId,
    name: parsed.data.name,
    sort_order: await nextSort(supabase, "menu_categories", businessId),
  });
  if (error) back(businessId, { error: error.message });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Category added." });
}

export async function updateCategory(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const parsed = menuCategorySchema.safeParse(obj(formData));
  if (!parsed.success) back(businessId, { error: parsed.error.issues[0].message });
  const { data: rows, error } = await supabase
    .from("menu_categories")
    .update({ name: parsed.data.name })
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That category no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Category saved." });
}

export async function deleteCategory(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  // Soft delete; items keep existing with category cleared by the FK rule
  // only on hard delete, so clear them explicitly first.
  const id = String(formData.get("id"));
  await supabase.from("menu_items").update({ category_id: null })
    .eq("category_id", id).eq("business_id", businessId);
  const { data: rows, error } = await supabase
    .from("menu_categories")
    .update({ deleted_at: new Date().toISOString(), is_active: false })
    .eq("id", id)
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That category no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Category deleted. Its items are now uncategorised." });
}

export async function moveCategory(formData: FormData) {
  await move("menu_categories", String(formData.get("business_id")),
    String(formData.get("id")), formData.get("direction") === "up" ? "up" : "down");
}

// ------------------------------------------------------------------ items
function itemValues(formData: FormData, category: string, businessId: string) {
  const parsed = menuItemSchema.safeParse(obj(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;
  if (!ownImageUrl(businessId, d.image_url))
    return { error: "Photo must be uploaded through GQR" };
  return {
    values: {
      name: d.name,
      description: d.description ?? null,
      price_paise: d.price,
      category_id: d.category_id || null,
      image_url: d.image_url ?? null,
      // Veg tags are food-only; the DB trigger also nulls them for salons.
      is_veg: category === "food_drink" && d.is_veg ? d.is_veg === "veg" : null,
      is_bestseller: Boolean(d.is_bestseller),
      is_sold_out: Boolean(d.is_sold_out),
    },
  };
}

export async function createItem(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase, business } = await requireMember(businessId);
  const { values, error: parseError } = itemValues(formData, business.category, businessId);
  if (!values) back(businessId, { error: parseError });
  const { error } = await supabase.from("menu_items").insert({
    ...values,
    business_id: businessId,
    sort_order: await nextSort(supabase, "menu_items", businessId),
  });
  if (error) back(businessId, { error: error.message });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Item added." });
}

export async function updateItem(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase, business } = await requireMember(businessId);
  const { values, error: parseError } = itemValues(formData, business.category, businessId);
  if (!values) back(businessId, { error: parseError });
  const { data: rows, error } = await supabase
    .from("menu_items")
    .update(values)
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That item no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Item saved." });
}

export async function deleteItem(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { data: rows, error } = await supabase
    .from("menu_items")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That item no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Item deleted." });
}

export async function toggleSoldOut(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { data: rows, error } = await supabase
    .from("menu_items")
    .update({ is_sold_out: formData.get("is_sold_out") === "true" })
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That item no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, {});
}

export async function moveItem(formData: FormData) {
  await move("menu_items", String(formData.get("business_id")),
    String(formData.get("id")), formData.get("direction") === "up" ? "up" : "down");
}

// --------------------------------------------------------------- featured
export async function setFeatured(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const itemId = String(formData.get("menu_item_id") ?? "");
  const startsRaw = String(formData.get("starts_at") ?? "").trim();
  const endsRaw = String(formData.get("ends_at") ?? "").trim();
  if (itemId && (startsRaw || endsRaw)) {
    // Optional IST date window (same-day allowed). The RPC has no date
    // params, so end the previous live row and insert with the window;
    // RLS + the same-business trigger re-check ownership in Postgres.
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if ((startsRaw && !dateRe.test(startsRaw)) || (endsRaw && !dateRe.test(endsRaw)))
      back(businessId, { error: "Enter valid featured dates" });
    if (startsRaw && endsRaw && endsRaw < startsRaw)
      back(businessId, { error: "End date must be on or after start date" });
    const startsAt = startsRaw ? istDayStart(startsRaw) : new Date().toISOString();
    const endsAt = endsRaw ? istDayEnd(endsRaw) : null;
    const { data: item } = await supabase.from("menu_items")
      .select("id").eq("id", itemId).eq("business_id", businessId)
      .is("deleted_at", null).maybeSingle();
    if (!item) back(businessId, { error: "That item no longer exists." });
    const prevEnds = Date.parse(startsAt) > Date.now() ? startsAt : new Date().toISOString();
    const { error: endError } = await supabase.from("featured_items")
      .update({ ends_at: prevEnds })
      .eq("business_id", businessId).is("ends_at", null);
    if (endError) back(businessId, { error: endError.message });
    const { error } = await supabase.from("featured_items").insert({
      business_id: businessId, menu_item_id: itemId,
      starts_at: startsAt, ends_at: endsAt,
    });
    if (error) back(businessId, { error: error.message });
    revalidatePath("/owner/menu");
    back(businessId, { notice: "Featured item updated." });
  }
  const { error } = itemId
    ? await supabase.rpc("set_featured_item", {
        p_business_id: businessId, p_menu_item_id: itemId,
      })
    : await supabase.rpc("clear_featured_item", { p_business_id: businessId });
  if (error) back(businessId, { error: error.message });
  revalidatePath("/owner/menu");
  back(businessId, { notice: itemId ? "Featured item updated." : "Featured item cleared." });
}

// ----------------------------------------------------------------- offers
function offerValues(formData: FormData, businessId: string) {
  const parsed = offerSchema.safeParse(obj(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;
  if (!ownImageUrl(businessId, d.image_url))
    return { error: "Photo must be uploaded through GQR" };
  return {
    values: {
      title: d.title,
      description: d.description ?? null,
      image_url: d.image_url ?? null,
      // Date inputs are IST calendar days: start 00:00:00+05:30,
      // end 23:59:59+05:30, so same-day offers run the full day.
      starts_at: d.starts_at ? istDayStart(d.starts_at) : new Date().toISOString(),
      ends_at: d.ends_at ? istDayEnd(d.ends_at) : null,
      is_active: Boolean(d.is_active),
    },
  };
}

export async function createOffer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { values, error: parseError } = offerValues(formData, businessId);
  if (!values) back(businessId, { error: parseError });
  const { error } = await supabase
    .from("business_offers")
    .insert({ ...values, business_id: businessId });
  if (error) back(businessId, { error: error.message });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Offer added." });
}

export async function updateOffer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { values, error: parseError } = offerValues(formData, businessId);
  if (!values) back(businessId, { error: parseError });
  const { data: rows, error } = await supabase
    .from("business_offers")
    .update(values)
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That offer no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Offer saved." });
}

export async function deleteOffer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { data: rows, error } = await supabase
    .from("business_offers")
    .delete()
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That offer no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, { notice: "Offer deleted." });
}

export async function toggleOffer(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const { data: rows, error } = await supabase
    .from("business_offers")
    .update({ is_active: formData.get("is_active") === "true" })
    .eq("id", String(formData.get("id")))
    .eq("business_id", businessId)
    .select("id");
  if (error) back(businessId, { error: error.message });
  if (!rows?.length) back(businessId, { error: "That offer no longer exists." });
  revalidatePath("/owner/menu");
  back(businessId, {});
}

// ------------------------------------------------------------ logo / cover
/** Save an uploaded logo/cover URL. The URL must point into this business's
 *  own storage folder — an owner cannot hotlink another shop's assets. */
export async function updateBusinessImages(formData: FormData) {
  const businessId = String(formData.get("business_id") ?? "");
  const { supabase } = await requireMember(businessId);
  const updates: Record<string, string | null> = {};
  for (const field of ["logo_url", "cover_url"] as const) {
    const value = String(formData.get(field) ?? "").trim();
    if (value && !ownImageUrl(businessId, value))
      redirect(`/owner?b=${businessId}&error=${encodeURIComponent("Image must be uploaded through GQR")}`);
    updates[field] = value || null;
  }
  const { data: rows, error } = await supabase
    .from("businesses")
    .update(updates)
    .eq("id", businessId)
    .select("id");
  if (error)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent(error.message)}`);
  if (!rows?.length)
    redirect(`/owner?b=${businessId}&error=${encodeURIComponent("Business not found")}`);
  revalidatePath("/owner");
  redirect(`/owner?b=${businessId}&notice=saved`);
}
