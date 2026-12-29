import { createClient } from "@supabase/supabase-js";
import { MAX_PHOTO_BYTES } from "@shared/schema";

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
const BUCKET = "roommate-images";
const LIMIT = 8_000; // like a push, so a server that is told to stop is done in time

// Profile photos need Supabase. Everything else works without it.
const supabase =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
        // It has no time limit of its own, and the timer waits for it.
        global: { fetch: (address, init) => fetch(address, { ...init, signal: AbortSignal.timeout(LIMIT) }) },
      })
    : null;

export const storesPhotos = supabase !== null;

export async function initializeStorage() {
  if (!supabase) {
    console.log("Profile photos are off: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set");
    return;
  }
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) {
    console.error("Could not reach photo storage:", error.message);
    return;
  }
  if (buckets.some((bucket) => bucket.name === BUCKET)) return;
  const created = await supabase.storage.createBucket(BUCKET, { public: true, allowedMimeTypes: ["image/jpeg"], fileSizeLimit: MAX_PHOTO_BYTES });
  if (created.error) console.error("Could not create photo storage:", created.error.message);
}

const files = () => {
  if (!supabase) throw new Error("Photo storage is off");
  return supabase.storage.from(BUCKET);
};

/** The public address a photo has, or will have once it is uploaded. */
export const photoAddress = (name: string): string => files().getPublicUrl(name).data.publicUrl;

export async function uploadPhoto(name: string, photo: Buffer): Promise<void> {
  const { error } = await files().upload(name, photo, { contentType: "image/jpeg" });
  if (error) throw error;
}

/** Removes a photo, given its public address. One that is gone already is fine, and one that is not ours is left alone. */
export async function removePhoto(url: string): Promise<void> {
  const [before, name] = url.split(photoAddress(""));
  if (before || !name) return;
  const { error } = await files().remove([name]);
  if (error) throw error;
}
