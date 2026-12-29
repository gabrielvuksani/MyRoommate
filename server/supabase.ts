import { createClient } from "@supabase/supabase-js";

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
const BUCKET = "roommate-images";

// Photo uploads need Supabase. Everything else works without it.
const supabase =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
    : null;

export async function initializeStorage() {
  if (!supabase) {
    console.log("Photo uploads are off: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set");
    return;
  }
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) {
    console.error("Could not reach photo storage:", error.message);
    return;
  }
  if (buckets.some((bucket) => bucket.name === BUCKET)) return;
  const created = await supabase.storage.createBucket(BUCKET, {
    public: true,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"],
    fileSizeLimit: 5 * 1024 * 1024,
  });
  if (created.error) console.error("Could not create photo storage:", created.error.message);
}

export async function uploadImage(file: Buffer, fileName: string, contentType: string): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.storage.from(BUCKET).upload(fileName, file, { contentType });
  if (error) {
    console.error("Could not upload photo:", error.message);
    return null;
  }
  return supabase.storage.from(BUCKET).getPublicUrl(data.path).data.publicUrl;
}

/** Removes a photo we stored, given its public address. Photos hosted elsewhere are left alone. */
export async function deleteImageByUrl(url: string): Promise<void> {
  const marker = `/storage/v1/object/public/${BUCKET}/`;
  const at = url.indexOf(marker);
  if (!supabase || !url.startsWith(SUPABASE_URL!) || at === -1) return;
  const { error } = await supabase.storage.from(BUCKET).remove([decodeURIComponent(url.slice(at + marker.length))]);
  if (error) console.error("Could not remove photo:", error.message);
}
