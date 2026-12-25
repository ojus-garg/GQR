"use client";

import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Photo picker that compresses in the browser (max 1200px, WebP, quality
 * stepped down toward ~100 KB) and uploads straight to Supabase Storage
 * under {business_id}/{kind}/… — storage RLS only allows members of that
 * business to write there. The resulting public URL lands in a hidden
 * input so the surrounding server-action form saves it with everything else.
 */
async function compress(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const toBlob = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  for (const quality of [0.82, 0.7, 0.58, 0.45]) {
    const blob = await toBlob("image/webp", quality);
    if (blob && (blob.size <= 110_000 || quality === 0.45)) return blob;
  }
  // WebP unsupported (older Safari): fall back to JPEG.
  const jpeg = await toBlob("image/jpeg", 0.75);
  if (!jpeg) throw new Error("Could not process that image");
  return jpeg;
}

export function ImageUpload({
  businessId,
  kind,
  name = "image_url",
  initial = "",
  label = "Photo",
}: {
  businessId: string;
  kind: "logo" | "cover" | "menu" | "offer" | "reward";
  name?: string;
  initial?: string;
  label?: string;
}) {
  const [url, setUrl] = useState(initial);
  const [status, setStatus] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setStatus("Compressing…");
    try {
      const blob = await compress(file);
      const ext = blob.type === "image/webp" ? "webp" : "jpg";
      const path = `${businessId}/${kind}/${crypto.randomUUID()}.${ext}`;
      setStatus("Uploading…");
      const supabase = createClient();
      const { error } = await supabase.storage
        .from("business-assets")
        .upload(path, blob, { contentType: blob.type, upsert: false });
      if (error) throw error;
      const { data } = supabase.storage.from("business-assets").getPublicUrl(path);
      setUrl(data.publicUrl);
      setStatus(`Uploaded (${Math.round(blob.size / 1024)} KB). Save the form to keep it.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Upload failed");
    }
  }

  return (
    <div>
      <span className="block text-[13px] font-semibold tracking-wide text-ink-soft">{label}</span>
      <div className="mt-1.5 flex items-center gap-3">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="size-14 shrink-0 rounded-xl object-cover ring-1 ring-line-soft" loading="lazy" />
        ) : (
          <div className="flex size-14 shrink-0 items-center justify-center rounded-xl border border-dashed border-line bg-cream/60 px-1 text-center text-[11px] font-medium text-muted">
            No photo
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="inline-flex items-center justify-center rounded-xl border border-line bg-card px-3.5 py-2 text-sm font-semibold text-ink-soft transition hover:border-brand/40 hover:text-brand"
            onClick={() => inputRef.current?.click()}
          >
            {url ? "Replace" : "Upload"}
          </button>
          {url && (
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-xl border border-line bg-card px-3.5 py-2 text-sm font-semibold text-ink-soft transition hover:border-brand/40 hover:text-brand"
              onClick={() => { setUrl(""); setStatus("Removed. Save the form to keep it."); }}
            >
              Remove
            </button>
          )}
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => onPick(e.target.files?.[0])}
      />
      <input type="hidden" name={name} value={url} />
      {status && <p className="mt-1.5 text-xs leading-relaxed text-muted">{status}</p>}
    </div>
  );
}
